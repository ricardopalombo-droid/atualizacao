-- NFS-e national: homologation only, private A1 credentials and durable attempts.
begin;
create table if not exists public.finance_nfse_settings (
 workspace_id uuid primary key references public.finance_workspaces(id), tenant_key text not null,
 config jsonb not null default '{}', next_number bigint not null default 1 check(next_number between 1 and 999999999999999),
 certificate_cipher text, certificate_metadata jsonb, updated_by text not null, updated_at timestamptz not null default now()
);
create table if not exists public.finance_nfse_attempts (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.finance_workspaces(id), tenant_key text not null,
 request_id uuid not null unique, source_kind text not null check(source_kind in ('sale','draft')), source_id text not null, source_hash text not null,
 dps_id text not null, dps_number bigint not null, series text not null, status text not null check(status in ('preparing','prepared','submitting','authorized','rejected','unknown','invalid','superseded')),
 request_xml text, response_xml text, access_key text, errors jsonb not null default '[]', summary jsonb not null default '{}', operation_token uuid,
 actor_id text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(workspace_id,dps_id)
);
create index if not exists finance_nfse_workspace on finance_nfse_attempts(workspace_id,created_at desc);
alter table finance_nfse_settings enable row level security;
alter table finance_nfse_attempts enable row level security;
revoke all on finance_nfse_settings,finance_nfse_attempts from public,anon,authenticated;
grant all on finance_nfse_settings,finance_nfse_attempts to service_role;

create or replace function public.finance_nfse_save(p_workspace uuid,p_tenant text,p_actor text,p_config jsonb,p_next bigint,p_cipher text,p_metadata jsonb,p_remove boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare previous finance_nfse_settings%rowtype; maximum bigint;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if coalesce(p_config->>'environment','')<>'homologacao' or p_next not between 1 and 999999999999999 or octet_length(p_config::text)>12000 then raise exception 'Invalid homologation configuration'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 select * into previous from finance_nfse_settings where workspace_id=p_workspace for update;
 select coalesce(max(dps_number),0) into maximum from finance_nfse_attempts where workspace_id=p_workspace and series=p_config->>'series';
 if p_next<=maximum then raise exception 'O próximo número deve ser maior que as DPS de teste já reservadas.'; end if;
 insert into finance_nfse_settings(workspace_id,tenant_key,config,next_number,certificate_cipher,certificate_metadata,updated_by)
 values(p_workspace,p_tenant,p_config,p_next,case when p_remove then null else coalesce(p_cipher,previous.certificate_cipher) end,case when p_remove then null else coalesce(p_metadata,previous.certificate_metadata) end,p_actor)
 on conflict(workspace_id) do update set config=excluded.config,next_number=excluded.next_number,certificate_cipher=excluded.certificate_cipher,certificate_metadata=excluded.certificate_metadata,updated_by=p_actor,updated_at=now();
end; $$;

create or replace function public.finance_nfse_reserve(p_workspace uuid,p_tenant text,p_actor text,p_request uuid,p_source_kind text,p_source_id text,p_hash text,p_summary jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare settings finance_nfse_settings%rowtype; attempt finance_nfse_attempts%rowtype; document text; identifier text;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if p_source_kind not in ('sale','draft') or p_hash !~ '^[a-f0-9]{64}$' or length(p_source_id)>100 then raise exception 'Invalid source'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 select * into settings from finance_nfse_settings where workspace_id=p_workspace and tenant_key=p_tenant for update;
 if not found or settings.certificate_cipher is null or settings.config->>'environment'<>'homologacao' then raise exception 'Configure o certificado e a homologação antes de preparar a DPS.'; end if;
 select * into attempt from finance_nfse_attempts where request_id=p_request and workspace_id=p_workspace and tenant_key=p_tenant;
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='invalid',errors='["Preparação interrompida; prepare novamente."]',updated_at=now() where workspace_id=p_workspace and status='preparing' and created_at<now()-interval '2 minutes';
 select * into attempt from finance_nfse_attempts where workspace_id=p_workspace and source_kind=p_source_kind and source_id=p_source_id
 and (status in ('submitting','unknown','authorized','preparing') or (source_hash=p_hash and status in ('prepared','rejected'))) order by created_at desc limit 1;
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='superseded',updated_at=now() where workspace_id=p_workspace and source_kind=p_source_kind and source_id=p_source_id and status='prepared';
 select regexp_replace(w.document,'[^0-9]','','g') into document from finance_workspaces w where w.id=p_workspace and w.tenant_key=p_tenant;
 identifier:='DPS'||(settings.config->>'municipalCode')||'2'||document||lpad(settings.config->>'series',5,'0')||lpad(settings.next_number::text,15,'0');
 if identifier !~ '^DPS[0-9]{42}$' then raise exception 'Confira CNPJ, município e série DPS.'; end if;
 if settings.next_number>=999999999999999 then raise exception 'Limite de numeração DPS.'; end if;
 insert into finance_nfse_attempts(workspace_id,tenant_key,request_id,source_kind,source_id,source_hash,dps_id,dps_number,series,status,actor_id,summary)
 values(p_workspace,p_tenant,p_request,p_source_kind,p_source_id,p_hash,identifier,settings.next_number,settings.config->>'series','preparing',p_actor,p_summary) returning * into attempt;
 update finance_nfse_settings set next_number=next_number+1,updated_at=now() where workspace_id=p_workspace;
 return to_jsonb(attempt);
end; $$;

create or replace function public.finance_nfse_start(p_workspace uuid,p_tenant text,p_actor text,p_attempt uuid,p_action text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare token uuid:=gen_random_uuid(); changed integer;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 update finance_nfse_attempts set operation_token=token,status='submitting',updated_at=now()
 where id=p_attempt and workspace_id=p_workspace and tenant_key=p_tenant
 and ((p_action='transmit' and status='prepared' and request_xml is not null) or (p_action='consult' and (status='unknown' or (status='submitting' and updated_at<now()-interval '1 minute'))));
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Operação já iniciada, confirmada ou não disponível para este estado.' using errcode='40001'; end if;
 return token;
end; $$;

create or replace function public.finance_nfse_finish(p_workspace uuid,p_tenant text,p_actor text,p_attempt uuid,p_token uuid,p_status text,p_xml text,p_key text,p_errors jsonb)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
declare changed integer;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if p_status not in ('authorized','rejected','unknown') or (p_status='authorized' and (coalesce(p_key,'') !~ '^[0-9]{50}$' or p_xml is null)) then raise exception 'Invalid fiscal result'; end if;
 update finance_nfse_attempts set status=p_status,response_xml=p_xml,access_key=p_key,errors=p_errors,operation_token=null,updated_at=now()
 where id=p_attempt and workspace_id=p_workspace and tenant_key=p_tenant and operation_token=p_token and status='submitting';
 get diagnostics changed=row_count; return changed=1;
end; $$;
revoke all on function public.finance_nfse_save(uuid,text,text,jsonb,bigint,text,jsonb,boolean),public.finance_nfse_reserve(uuid,text,text,uuid,text,text,text,jsonb),public.finance_nfse_start(uuid,text,text,uuid,text),public.finance_nfse_finish(uuid,text,text,uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.finance_nfse_save(uuid,text,text,jsonb,bigint,text,jsonb,boolean),public.finance_nfse_reserve(uuid,text,text,uuid,text,text,text,jsonb),public.finance_nfse_start(uuid,text,text,uuid,text),public.finance_nfse_finish(uuid,text,text,uuid,uuid,text,text,text,jsonb) to service_role;
commit;
