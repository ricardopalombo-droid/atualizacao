-- Explicit opt-in, durable order transcripts and immediate human handoff.
begin;
create table if not exists public.finance_wa_orders (
 id uuid primary key default gen_random_uuid(), binding_id uuid not null references public.finance_wa_bindings(id),
 workspace_id uuid not null references public.finance_workspaces(id), tenant_key text not null,
 status text not null check(status in ('collecting','awaiting','confirmed','cancelled','human','expired','legacy')),
 state jsonb not null default '{}', draft_id text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists finance_wa_order_history on finance_wa_orders(workspace_id,created_at desc,id);
alter table finance_wa_orders enable row level security;
revoke all on finance_wa_orders from public,anon,authenticated;
grant all on finance_wa_orders to service_role;
alter table finance_wa_requests add column if not exists order_id uuid references finance_wa_orders(id);
alter table finance_wa_requests add column if not exists assistant_reply text;
alter table finance_wa_ai_jobs add column if not exists order_id uuid references finance_wa_orders(id);
create index if not exists finance_wa_request_order on finance_wa_requests(order_id,created_at desc,id desc);
-- Old messages are preserved as legacy history; do not invent historical order boundaries.
insert into finance_wa_orders(binding_id,workspace_id,tenant_key,status,created_at,state)
 select r.binding_id,r.workspace_id,r.tenant_key,'legacy',min(r.created_at),coalesce((select state from finance_wa_ai_conversations c where c.binding_id=r.binding_id),'{}') from finance_wa_requests r
 where r.order_id is null group by r.binding_id,r.workspace_id,r.tenant_key;
update finance_wa_requests r set order_id=o.id from finance_wa_orders o where r.binding_id=o.binding_id and o.status='legacy' and r.order_id is null;
update finance_wa_requests r set assistant_reply=i.reply from finance_wa_inbound i where r.message_id=i.message_id and r.assistant_reply is null;
update finance_wa_inbound i set reply=null from finance_wa_requests r join finance_wa_ai_jobs j on j.id=r.id where r.message_id=i.message_id and i.sent_at is null;
update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where status<>'done';
update finance_wa_ai_conversations set state='{"status":"idle"}',updated_at=now();

create or replace function public.finance_wa_receive_orders(p_message text,p_identity text,p_phone text,p_name text,p_text text,p_hash text,p_document text,p_supported boolean,p_ai_enabled boolean)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare r finance_wa_requests%rowtype; c finance_wa_ai_conversations%rowtype; o finance_wa_orders%rowtype; b finance_wa_bindings%rowtype; command text:=upper(regexp_replace(trim(p_text),'[[:space:]]+',' ','g')); doc text:=p_document; n integer; fresh jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_identity,1));
 if exists(select 1 from finance_wa_inbound where message_id=p_message) then return; end if;
 -- A single active company stays selected until the order ends.
 if doc is null and p_hash is null then
  select count(*),min(w.document) into n,doc from finance_wa_orders active join finance_wa_bindings binding on binding.id=active.binding_id join finance_workspaces w on w.id=active.workspace_id
  where binding.identity=p_identity and finance_wa_ai_authorized(binding.id) and active.status in ('collecting','awaiting') and active.updated_at>now()-interval '24 hours';
  if n<>1 then doc:=null; end if;
 end if;
 perform finance_wa_receive(p_message,p_identity,p_phone,p_name,p_text,p_hash,doc,p_supported);
 if p_hash is not null then return; end if;
 -- Ordinary conversations have no automated reply, including when AI is disabled.
 update finance_wa_inbound set reply=null where message_id=p_message and sent_at is null;
 if command='FALAR COM ATENDENTE' then
  for b in select * from finance_wa_bindings where identity=p_identity and revoked_at is null and finance_wa_ai_authorized(id) order by id loop
   perform pg_advisory_xact_lock(hashtextextended(b.id::text,28));
   update finance_wa_orders set status='human',state=state||'{"status":"human","token":null}',updated_at=now() where binding_id=b.id and status in ('collecting','awaiting');
   update finance_wa_ai_conversations set state=state||'{"status":"human","token":null}',updated_at=now() where binding_id=b.id;
   update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where binding_id=b.id and status<>'done';
   update finance_wa_inbound i set reply=null from finance_wa_requests req where req.binding_id=b.id and req.message_id=i.message_id and i.sent_at is null;
  end loop;
  if found then update finance_wa_inbound set reply='A IA foi pausada. Sua mensagem ficou disponível para a equipe PalSys. Para iniciar outro pedido de nota, envie PEDIR NOTA.' where message_id=p_message; end if;
 end if;
 select * into r from finance_wa_requests where message_id=p_message;
 if not found or not finance_wa_ai_authorized(r.binding_id) then
  if command='PEDIR NOTA' then update finance_wa_inbound set reply='Para pedir uma nota, vincule seu WhatsApp no PalSys. Se já representa várias empresas, envie EMPRESA, CNPJ do emitente e PEDIR NOTA na mesma mensagem.' where message_id=p_message; end if;
  return;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(r.binding_id::text,28));
 insert into finance_wa_ai_conversations(binding_id,workspace_id,tenant_key) values(r.binding_id,r.workspace_id,r.tenant_key) on conflict do nothing;
 select * into c from finance_wa_ai_conversations where binding_id=r.binding_id for update;
 if c.state->>'orderId' ~ '^[a-f0-9-]{36}$' then select * into o from finance_wa_orders where id=(c.state->>'orderId')::uuid and binding_id=r.binding_id; end if;
 if o.status in ('collecting','awaiting') and o.updated_at<now()-interval '24 hours' then
  update finance_wa_orders set status='expired',updated_at=now() where id=o.id;
  update finance_wa_ai_conversations set state='{"status":"idle"}',updated_at=now() where binding_id=r.binding_id;
  o:=null;
 end if;
 if command='PEDIR NOTA' and (o.id is null or o.status not in ('collecting','awaiting')) then
  insert into finance_wa_orders(id,binding_id,workspace_id,tenant_key,status) values(r.id,r.binding_id,r.workspace_id,r.tenant_key,'collecting') returning * into o;
  fresh:=jsonb_build_object('status','collecting','orderId',o.id,'token',null,'question','','turns',0,'data',jsonb_build_object('recipientName',null,'recipientDocument',null,'recipientEmail',null,'recipientAddress',null,'description',null,'amountCents',null,'competence',null,'dueAt',null));
  update finance_wa_orders set state=fresh where id=o.id;
  update finance_wa_ai_conversations set state=fresh,updated_at=now() where binding_id=r.binding_id;
 end if;
 if o.id is not null and o.status in ('collecting','awaiting','human') then update finance_wa_requests set order_id=o.id where id=r.id; end if;
 if command='FALAR COM ATENDENTE' then
  update finance_wa_requests set assistant_reply=(select reply from finance_wa_inbound where message_id=p_message) where id=r.id;
  return;
 end if;
 if o.id is null or o.status not in ('collecting','awaiting') then return; end if;
 if not p_ai_enabled then
  if command='PEDIR NOTA' then update finance_wa_inbound set reply='Pedido aberto para conferência da equipe. O assistente está indisponível no momento.' where message_id=p_message; end if;
  return;
 end if;
 select count(*) into n from finance_wa_ai_jobs where binding_id=r.binding_id and created_at>now()-interval '1 hour';
 if n>=30 then update finance_wa_inbound set reply='Limite de 30 mensagens por hora para o assistente. Aguarde ou envie FALAR COM ATENDENTE.' where message_id=p_message; return; end if;
 insert into finance_wa_ai_jobs(id,binding_id,order_id) values(r.id,r.binding_id,o.id) on conflict do nothing;
end; $$;
create or replace function public.finance_wa_ai_claim_orders()
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare j finance_wa_ai_jobs%rowtype; r finance_wa_requests%rowtype; b finance_wa_bindings%rowtype; c finance_wa_ai_conversations%rowtype; w finance_workspaces%rowtype; token uuid;
begin
 -- Serialize only the short reservation, never an external API call.
 perform pg_advisory_xact_lock(hashtextextended('finance_wa_ai_claim',28));
 update finance_wa_ai_jobs set status='done',lease=null,lease_until=null
 where status<>'done' and (not finance_wa_ai_authorized(binding_id) or not exists(select 1 from finance_wa_orders o where o.id=finance_wa_ai_jobs.order_id and o.status in ('collecting','awaiting') and o.updated_at>now()-interval '24 hours'));
 with exhausted as (update finance_wa_ai_jobs set status='done',lease=null,lease_until=null
   where status<>'done' and ((attempts>=3 and coalesce(lease_until,now())<=now()) or created_at<now()-interval '23 hours') returning id)
 update finance_wa_inbound i set reply='Não foi possível concluir o assistente. Seu pedido continua no PalSys para conferência. Envie FALAR COM ATENDENTE para conferir com a equipe.'
 from finance_wa_requests req join exhausted e on e.id=req.id where i.message_id=req.message_id and i.sent_at is null;
 select q.* into j from finance_wa_ai_jobs q
 where q.status<>'done' and q.attempts<3 and (q.lease_until is null or q.lease_until<=now())
 and not exists(select 1 from finance_wa_ai_jobs older where older.binding_id=q.binding_id and older.status<>'done' and (older.created_at,older.id)<(q.created_at,q.id))
 order by q.created_at,q.id limit 1;
 if not found then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended(j.binding_id::text,28));
 select * into j from finance_wa_ai_jobs where id=j.id and status<>'done' and (lease_until is null or lease_until<=now()) for update;
 if not found then return null; end if;
 select * into r from finance_wa_requests where id=j.id;
 select * into b from finance_wa_bindings where id=j.binding_id;
 select * into w from finance_workspaces where id=b.workspace_id and tenant_key=b.tenant_key;
 insert into finance_wa_ai_conversations(binding_id,workspace_id,tenant_key) values(b.id,b.workspace_id,b.tenant_key) on conflict do nothing;
 select * into c from finance_wa_ai_conversations where binding_id=b.id for update;
 token:=gen_random_uuid();
 update finance_wa_ai_jobs set status='processing',lease=token,lease_until=now()+interval '90 seconds',attempts=attempts+1 where id=j.id;
 return jsonb_build_object('id',j.id,'lease',token,'workspaceId',b.workspace_id,'bindingId',b.id,'orderId',j.order_id,'tenantKey',b.tenant_key,'message',r.message,'senderName',r.sender_name,'companyName',w.name,
   'conversation',c.state);
end; $$;

create or replace function public.finance_wa_ai_finish_orders(p_job uuid,p_lease uuid,p_state jsonb,p_reply text,p_draft jsonb)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare j finance_wa_ai_jobs%rowtype; b finance_wa_bindings%rowtype; r finance_wa_requests%rowtype; w finance_workspaces%rowtype; drafts jsonb; o finance_wa_orders%rowtype;
begin
 select * into j from finance_wa_ai_jobs where id=p_job;
 if not found then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended(j.binding_id::text,28));
 select * into j from finance_wa_ai_jobs where id=p_job for update;
 if not found or j.status<>'processing' or j.lease<>p_lease or j.lease_until<=now() then return false; end if;
 select * into b from finance_wa_bindings where id=j.binding_id for update;
 if not finance_wa_ai_authorized(b.id) then
   update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where id=j.id;
   return false;
 end if;
 select * into o from finance_wa_orders where id=j.order_id and binding_id=b.id for update;
 if not found or o.status not in ('collecting','awaiting') or o.updated_at<now()-interval '24 hours' then
  update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where id=j.id; return false;
 end if;
 if p_state->>'orderId' is distinct from o.id::text then raise exception 'Order mismatch'; end if;
 if p_state->>'status' not in ('collecting','awaiting','confirmed','cancelled') or jsonb_typeof(p_state)<>'object' or octet_length(p_state::text)>15000 or length(p_reply) not between 1 and 4000 then raise exception 'Invalid conversation'; end if;
 select * into r from finance_wa_requests where id=j.id;
 if p_draft is not null then
   if p_state->>'status'<>'confirmed' or p_draft->>'id'<>j.id::text or p_draft->>'source'<>'whatsapp' or p_draft->>'conversationId'<>o.id::text or length(p_draft->>'recipientName')<2 or length(p_draft->>'description')<3 or (p_draft->>'amountCents')::bigint<=0 or p_draft->>'saleId'<>'' then raise exception 'Invalid draft'; end if;
   select * into w from finance_workspaces where id=b.workspace_id and tenant_key=b.tenant_key for update;
   drafts:=coalesce(w.state->'invoiceDrafts','[]'::jsonb);
   if jsonb_array_length(drafts)>=5000 then raise exception 'Draft limit'; end if;
   if not exists(select 1 from jsonb_array_elements(drafts) d where d->>'id'=j.id::text) then
     update finance_workspaces set state=jsonb_set(state,'{invoiceDrafts}',drafts||jsonb_build_array(p_draft)),version=version+1,updated_at=now() where id=w.id;
     insert into finance_audit(request_id,workspace_id,actor_id,action,previous_version) values(j.id,w.id,b.authorized_by,'whatsapp-nfse-draft',w.version);
   end if;
 end if;
 update finance_wa_orders set state=p_state,status=p_state->>'status',draft_id=case when p_draft is not null then p_draft->>'id' else draft_id end,updated_at=now() where id=o.id;
 update finance_wa_requests set assistant_reply=p_reply where id=r.id;
 update finance_wa_ai_conversations set state=p_state,updated_at=now() where binding_id=b.id and workspace_id=b.workspace_id and tenant_key=b.tenant_key;
 update finance_wa_inbound set reply=p_reply where message_id=r.message_id and sent_at is null;
 update finance_wa_ai_jobs set status='done',lease=null,lease_until=null where id=j.id;
 return true;
end; $$;


-- During rollout the previous worker cannot consume orders without opt-in support.
create or replace function public.finance_wa_ai_claim() returns jsonb language sql security invoker set search_path=public,pg_temp as $$ select null::jsonb $$;
create or replace function public.finance_wa_receive_ai(p_message text,p_identity text,p_phone text,p_name text,p_text text,p_hash text,p_document text,p_supported boolean)
returns void language sql security invoker set search_path=public,pg_temp as $$ select finance_wa_receive_orders(p_message,p_identity,p_phone,p_name,p_text,p_hash,p_document,p_supported,true) $$;

create or replace function public.finance_wa_reply_current(p_message text,p_reply text)
returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select exists(select 1 from finance_wa_inbound i where i.message_id=p_message and i.sent_at is null and i.reply=p_reply
 and not exists(select 1 from finance_wa_requests r left join finance_wa_orders o on o.id=r.order_id where r.message_id=i.message_id
 and (not finance_wa_ai_authorized(r.binding_id) or (o.status='human' and upper(trim(r.message))<>'FALAR COM ATENDENTE') or o.status in ('legacy','expired')
 or (o.status='confirmed' and r.id::text is distinct from o.draft_id) or (o.status='cancelled' and upper(trim(r.message))<>'CANCELAR'))));
$$;
create or replace function public.finance_wa_claim_replies()
returns table(message_id text,identity text,reply text) language sql security invoker set search_path=public,pg_temp as $$
 with candidates as (select i.message_id from finance_wa_inbound i where i.sent_at is null and i.reply is not null
 and i.created_at>now()-interval '23 hours' and i.attempts<5 and (i.lease_until is null or i.lease_until<now()) and finance_wa_reply_current(i.message_id,i.reply)
 and not exists(select 1 from finance_wa_inbound older where older.identity=i.identity and older.sent_at is null and older.reply is not null and finance_wa_reply_current(older.message_id,older.reply) and (older.created_at,older.message_id)<(i.created_at,i.message_id))
 order by i.created_at for update skip locked limit 5)
 update finance_wa_inbound i set lease_until=now()+interval '2 minutes',attempts=i.attempts+1
 from candidates c where i.message_id=c.message_id returning i.message_id,i.identity,i.reply;
$$;
create or replace function public.finance_wa_ai_pending()
returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select exists(select 1 from finance_wa_ai_jobs where status='pending') or exists(select 1 from finance_wa_inbound i where sent_at is null and reply is not null and attempts<5 and created_at>now()-interval '23 hours' and (lease_until is null or lease_until<now()) and finance_wa_reply_current(i.message_id,i.reply));
$$;
revoke all on function finance_wa_receive_orders(text,text,text,text,text,text,text,boolean,boolean),finance_wa_ai_claim_orders(),finance_wa_ai_finish_orders(uuid,uuid,jsonb,text,jsonb),finance_wa_reply_current(text,text) from public,anon,authenticated;
grant execute on function finance_wa_receive_orders(text,text,text,text,text,text,text,boolean,boolean),finance_wa_ai_claim_orders(),finance_wa_ai_finish_orders(uuid,uuid,jsonb,text,jsonb),finance_wa_reply_current(text,text) to service_role;
notify pgrst,'reload schema';
commit;
