-- Durable AI jobs: only newly received, company-authorized text messages.
begin;
create table if not exists public.finance_wa_ai_conversations (
  binding_id uuid primary key references public.finance_wa_bindings(id),
  workspace_id uuid not null references public.finance_workspaces(id), tenant_key text not null,
  state jsonb not null default '{}', updated_at timestamptz not null default now()
);
create table if not exists public.finance_wa_ai_jobs (
  id uuid primary key references public.finance_wa_requests(id), binding_id uuid not null references public.finance_wa_bindings(id),
  created_at timestamptz not null default now(), status text not null default 'pending' check(status in ('pending','processing','done')),
  attempts integer not null default 0, lease uuid, lease_until timestamptz
);
create index if not exists finance_wa_ai_queue on public.finance_wa_ai_jobs(status,created_at);
alter table public.finance_wa_ai_conversations enable row level security;
alter table public.finance_wa_ai_jobs enable row level security;
revoke all on public.finance_wa_ai_conversations,public.finance_wa_ai_jobs from public,anon,authenticated;
grant all on public.finance_wa_ai_conversations,public.finance_wa_ai_jobs to service_role;

create or replace function public.finance_wa_ai_authorized(p_binding uuid)
returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select exists(select 1 from finance_wa_bindings b join finance_workspaces w on w.id=b.workspace_id and w.tenant_key=b.tenant_key
 join app_users u on u.id::text=b.authorized_by and u.is_active and b.tenant_key='subscriber:'||u.subscriber_id::text
 where b.id=p_binding and b.revoked_at is null and (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id)));
$$;

create or replace function public.finance_wa_receive_ai(p_message text,p_identity text,p_phone text,p_name text,p_text text,p_hash text,p_document text,p_supported boolean)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare r finance_wa_requests%rowtype; n integer;
begin
 perform finance_wa_receive(p_message,p_identity,p_phone,p_name,p_text,p_hash,p_document,p_supported);
 select * into r from finance_wa_requests where message_id=p_message;
 if not found or not finance_wa_ai_authorized(r.binding_id) then return; end if;
 -- Never retroactively process old requests on retries or rollout.
 if r.created_at < now()-interval '10 minutes' then return; end if;
 if exists(select 1 from finance_wa_ai_jobs where id=r.id) then return; end if;
 perform pg_advisory_xact_lock(hashtextextended(r.binding_id::text,28));
 select count(*) into n from finance_wa_ai_jobs where binding_id=r.binding_id and created_at>now()-interval '1 hour';
 if n>=30 then
   update finance_wa_inbound set reply='Limite de 30 mensagens por hora para o assistente. Aguarde ou confira o pedido no PalSys.' where message_id=p_message;
   return;
 end if;
 insert into finance_wa_ai_jobs(id,binding_id) values(r.id,r.binding_id) on conflict do nothing;
 update finance_wa_inbound set reply=null where message_id=p_message and sent_at is null;
end; $$;

create or replace function public.finance_wa_ai_claim()
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare j finance_wa_ai_jobs%rowtype; r finance_wa_requests%rowtype; b finance_wa_bindings%rowtype; c finance_wa_ai_conversations%rowtype; w finance_workspaces%rowtype; token uuid;
begin
 -- Serialize only the short reservation, never an external API call.
 perform pg_advisory_xact_lock(hashtextextended('finance_wa_ai_claim',28));
 update finance_wa_ai_jobs set status='done',lease=null,lease_until=null
 where status<>'done' and not finance_wa_ai_authorized(binding_id);
 with exhausted as (update finance_wa_ai_jobs set status='done',lease=null,lease_until=null
   where status<>'done' and ((attempts>=3 and coalesce(lease_until,now())<=now()) or created_at<now()-interval '23 hours') returning id)
 update finance_wa_inbound i set reply='Não foi possível concluir o assistente. Seu pedido continua no PalSys para conferência. Envie NOVA NOTA se quiser recomeçar.'
 from finance_wa_requests req join exhausted e on e.id=req.id where i.message_id=req.message_id and i.sent_at is null;
 select q.* into j from finance_wa_ai_jobs q
 where q.status<>'done' and q.attempts<3 and (q.lease_until is null or q.lease_until<=now())
 and not exists(select 1 from finance_wa_ai_jobs older where older.binding_id=q.binding_id and older.status<>'done' and (older.created_at,older.id)<(q.created_at,q.id))
 order by q.created_at,q.id limit 1 for update;
 if not found then return null; end if;
 select * into r from finance_wa_requests where id=j.id;
 select * into b from finance_wa_bindings where id=j.binding_id;
 select * into w from finance_workspaces where id=b.workspace_id and tenant_key=b.tenant_key;
 insert into finance_wa_ai_conversations(binding_id,workspace_id,tenant_key) values(b.id,b.workspace_id,b.tenant_key) on conflict do nothing;
 select * into c from finance_wa_ai_conversations where binding_id=b.id for update;
 token:=gen_random_uuid();
 update finance_wa_ai_jobs set status='processing',lease=token,lease_until=now()+interval '90 seconds',attempts=attempts+1 where id=j.id;
 return jsonb_build_object('id',j.id,'lease',token,'workspaceId',b.workspace_id,'bindingId',b.id,'tenantKey',b.tenant_key,'message',r.message,'senderName',r.sender_name,'companyName',w.name,
   'conversation',case when c.updated_at<now()-interval '24 hours' then '{}'::jsonb else c.state end);
end; $$;

create or replace function public.finance_wa_ai_finish(p_job uuid,p_lease uuid,p_state jsonb,p_reply text,p_draft jsonb)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare j finance_wa_ai_jobs%rowtype; b finance_wa_bindings%rowtype; r finance_wa_requests%rowtype; w finance_workspaces%rowtype; drafts jsonb;
begin
 select * into j from finance_wa_ai_jobs where id=p_job for update;
 if not found or j.status<>'processing' or j.lease<>p_lease or j.lease_until<=now() then return false; end if;
 select * into b from finance_wa_bindings where id=j.binding_id for update;
 if not finance_wa_ai_authorized(b.id) then
   update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where id=j.id;
   return false;
 end if;
 if p_state->>'status' not in ('collecting','awaiting','confirmed','cancelled') or jsonb_typeof(p_state)<>'object' or octet_length(p_state::text)>15000 or length(p_reply) not between 1 and 4000 then raise exception 'Invalid conversation'; end if;
 select * into r from finance_wa_requests where id=j.id;
 if p_draft is not null then
   if p_state->>'status'<>'confirmed' or p_draft->>'id'<>j.id::text or p_draft->>'source'<>'whatsapp' or p_draft->>'conversationId'<>b.id::text or length(p_draft->>'recipientName')<2 or length(p_draft->>'description')<3 or (p_draft->>'amountCents')::bigint<=0 or p_draft->>'saleId'<>'' then raise exception 'Invalid draft'; end if;
   select * into w from finance_workspaces where id=b.workspace_id and tenant_key=b.tenant_key for update;
   drafts:=coalesce(w.state->'invoiceDrafts','[]'::jsonb);
   if jsonb_array_length(drafts)>=5000 then raise exception 'Draft limit'; end if;
   if not exists(select 1 from jsonb_array_elements(drafts) d where d->>'id'=j.id::text) then
     update finance_workspaces set state=jsonb_set(state,'{invoiceDrafts}',drafts||jsonb_build_array(p_draft)),version=version+1,updated_at=now() where id=w.id;
     insert into finance_audit(request_id,workspace_id,actor_id,action,previous_version) values(j.id,w.id,b.authorized_by,'whatsapp-nfse-draft',w.version);
   end if;
 end if;
 update finance_wa_ai_conversations set state=p_state,updated_at=now() where binding_id=b.id and workspace_id=b.workspace_id and tenant_key=b.tenant_key;
 update finance_wa_inbound set reply=p_reply where message_id=r.message_id and sent_at is null;
 update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where id=j.id;
 return true;
end; $$;

revoke all on function public.finance_wa_ai_authorized(uuid),public.finance_wa_receive_ai(text,text,text,text,text,text,text,boolean),public.finance_wa_ai_claim(),public.finance_wa_ai_finish(uuid,uuid,jsonb,text,jsonb) from public,anon,authenticated;
grant execute on function public.finance_wa_ai_authorized(uuid),public.finance_wa_receive_ai(text,text,text,text,text,text,text,boolean),public.finance_wa_ai_claim(),public.finance_wa_ai_finish(uuid,uuid,jsonb,text,jsonb) to service_role;

create or replace function public.finance_wa_ai_pending()
returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select exists(select 1 from finance_wa_ai_jobs where status='pending');
$$;

-- Do not send a queued AI summary after the company revokes its sender.
create or replace function public.finance_wa_claim_replies()
returns table(message_id text,identity text,reply text) language sql security invoker set search_path=public,pg_temp as $$
 with candidates as (select i.message_id from finance_wa_inbound i where i.sent_at is null and i.reply is not null
 and i.created_at>now()-interval '23 hours' and i.attempts<5 and (i.lease_until is null or i.lease_until<now())
 and not exists(select 1 from finance_wa_requests r join finance_wa_ai_jobs j on j.id=r.id where r.message_id=i.message_id and not finance_wa_ai_authorized(r.binding_id))
 order by i.created_at for update skip locked limit 5)
 update finance_wa_inbound i set lease_until=now()+interval '2 minutes',attempts=i.attempts+1
 from candidates c where i.message_id=c.message_id returning i.message_id,i.identity,i.reply;
$$;
revoke all on function public.finance_wa_ai_pending() from public,anon,authenticated;
grant execute on function public.finance_wa_ai_pending() to service_role;

commit;
