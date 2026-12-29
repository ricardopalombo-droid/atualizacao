-- Separate fiscal environments; keep the existing encrypted certificate per company.
begin;
create table if not exists public.finance_nfse_profiles (
 workspace_id uuid not null references public.finance_workspaces(id), tenant_key text not null,
 environment text not null check(environment in ('homologacao','producao')),
 config jsonb not null, next_number bigint not null check(next_number between 1 and 999999999999999),
 updated_by text not null, updated_at timestamptz not null default now(), primary key(workspace_id,environment)
);
alter table finance_nfse_profiles enable row level security;
revoke all on finance_nfse_profiles from public,anon,authenticated;
grant all on finance_nfse_profiles to service_role;
insert into finance_nfse_profiles(workspace_id,tenant_key,environment,config,next_number,updated_by)
 select workspace_id,tenant_key,'homologacao',config,next_number,updated_by from finance_nfse_settings on conflict do nothing;
alter table finance_nfse_attempts add column if not exists environment text not null default 'homologacao' check(environment in ('homologacao','producao'));
alter table finance_nfse_attempts drop constraint if exists finance_nfse_attempts_workspace_id_dps_id_key;
create unique index if not exists finance_nfse_attempt_environment_id on finance_nfse_attempts(workspace_id,environment,dps_id);

-- Read under the workspace lock to serialize imports with reservations/transmissions.
create or replace function public.finance_nfse_production_reference(p_workspace uuid,p_tenant text,p_actor text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare data jsonb; own_document text; latest jsonb; series_number text; maximum bigint;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 select w.state,regexp_replace(w.document,'[^0-9]','','g') into data,own_document from finance_workspaces w where w.id=p_workspace and w.tenant_key=p_tenant for update;
 select d into latest from jsonb_array_elements(coalesce(data->'importedInvoices','[]')) d
 where d->>'kind'='nfse' and d->>'environment'='producao' and regexp_replace(d->'issuer'->>'document','[^0-9]','','g')=own_document

 order by coalesce(nullif(d->>'issuedTime',''),(d->>'issuedAt')||'T00:00:00-03:00')::timestamptz desc,case when d->>'dpsNumber' ~ '^[1-9][0-9]{0,14}$' then (d->>'dpsNumber')::bigint else 0 end desc limit 1;
 if latest is null then raise exception 'Importe uma NFS-e própria de produção com série e número DPS.'; end if;
 if coalesce(latest->>'dpsNumber','') !~ '^[1-9][0-9]{0,14}$' or coalesce(latest->>'dpsSeries','') !~ '^[0-9]{1,5}$' then raise exception 'A nota própria mais recente não informa série e número DPS válidos.'; end if;
 if (latest->>'dpsSeries')::int>=90000 then raise exception 'Série DPS inválida na nota mais recente.'; end if;
 series_number:=((latest->>'dpsSeries')::int)::text;
 if exists(select 1 from jsonb_array_elements(coalesce(data->'importedInvoices','[]')) d where d->>'kind'='nfse' and d->>'environment'='producao' and regexp_replace(d->'issuer'->>'document','[^0-9]','','g')=own_document and d->>'dpsSeries' ~ '^[0-9]{1,5}$' and (d->>'dpsSeries')::int<>series_number::int and coalesce(nullif(d->>'issuedTime',''),(d->>'issuedAt')||'T00:00:00-03:00')::timestamptz=coalesce(nullif(latest->>'issuedTime',''),(latest->>'issuedAt')||'T00:00:00-03:00')::timestamptz) then raise exception 'Referência de produção ambígua: confira horário e série das notas importadas.'; end if;
 select coalesce(max((d->>'dpsNumber')::bigint),0) into maximum from jsonb_array_elements(coalesce(data->'importedInvoices','[]')) d where d->>'kind'='nfse' and d->>'environment'='producao' and regexp_replace(d->'issuer'->>'document','[^0-9]','','g')=own_document and d->>'dpsNumber' ~ '^[1-9][0-9]{0,14}$' and d->>'dpsSeries' ~ '^[0-9]{1,5}$' and (d->>'dpsSeries')::int=series_number::int;
 return jsonb_build_object('key',latest->>'externalKey','series',series_number,'nextNumber',maximum+1);
end; $$;

create or replace function public.finance_nfse_save_v2(p_workspace uuid,p_tenant text,p_actor text,p_config jsonb,p_next bigint,p_cipher text,p_metadata jsonb,p_remove boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare previous finance_nfse_settings%rowtype; profile finance_nfse_profiles%rowtype; maximum bigint; ref jsonb; env text:=p_config->>'environment';
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if env not in ('homologacao','producao') or env is null or p_next not between 1 and 999999999999999 or octet_length(p_config::text)>12000 or coalesce(p_config->>'series','') !~ '^(0|[1-8]?[0-9]{1,4})$' then raise exception 'Invalid fiscal configuration'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 select * into previous from finance_nfse_settings where workspace_id=p_workspace for update;
 select * into profile from finance_nfse_profiles where workspace_id=p_workspace and environment=env for update;
 select coalesce(max(dps_number),0) into maximum from finance_nfse_attempts where workspace_id=p_workspace and environment=env and series=p_config->>'series';
 if env='producao' then
  ref:=finance_nfse_production_reference(p_workspace,p_tenant,p_actor);
  if p_config->>'productionReferenceKey' is distinct from ref->>'key' or p_config->>'series' is distinct from ref->>'series' then raise exception 'A referência de produção mudou. Atualize e confira os dados.' using errcode='40001'; end if;
  p_next:=greatest((ref->>'nextNumber')::bigint,maximum+1,case when profile.config->>'series'=ref->>'series' then profile.next_number else 1 end);
 else
  if p_next<=maximum then raise exception 'O próximo número deve ser maior que as DPS de teste já reservadas.'; end if;
 end if;
 if p_next>=999999999999999 then raise exception 'Limite de numeração DPS.'; end if;
 insert into finance_nfse_settings(workspace_id,tenant_key,config,next_number,certificate_cipher,certificate_metadata,updated_by)
 values(p_workspace,p_tenant,coalesce(previous.config,'{}'),coalesce(previous.next_number,1),case when p_remove then null else coalesce(p_cipher,previous.certificate_cipher) end,case when p_remove then null else coalesce(p_metadata,previous.certificate_metadata) end,p_actor)
 on conflict(workspace_id) do update set certificate_cipher=excluded.certificate_cipher,certificate_metadata=excluded.certificate_metadata,updated_by=p_actor,updated_at=now();
 insert into finance_nfse_profiles(workspace_id,tenant_key,environment,config,next_number,updated_by) values(p_workspace,p_tenant,env,p_config,p_next,p_actor)
 on conflict(workspace_id,environment) do update set config=excluded.config,next_number=excluded.next_number,updated_by=p_actor,updated_at=now();
 if env='homologacao' then update finance_nfse_settings set config=p_config,next_number=p_next where workspace_id=p_workspace; end if;
end; $$;
create or replace function public.finance_nfse_reserve_v2(p_workspace uuid,p_tenant text,p_actor text,p_request uuid,p_source_kind text,p_source_id text,p_hash text,p_summary jsonb,p_environment text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare settings finance_nfse_profiles%rowtype; ref jsonb; maximum bigint; attempt finance_nfse_attempts%rowtype; document text; identifier text;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if p_source_kind not in ('sale','draft') or p_hash !~ '^[a-f0-9]{64}$' or length(p_source_id)>100 then raise exception 'Invalid source'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 if p_environment not in ('homologacao','producao') or p_environment is null then raise exception 'Invalid fiscal environment'; end if;
 insert into finance_nfse_profiles(workspace_id,tenant_key,environment,config,next_number,updated_by) select workspace_id,tenant_key,'homologacao',config,next_number,updated_by from finance_nfse_settings where workspace_id=p_workspace and config->>'environment'='homologacao' on conflict do nothing;
 select * into settings from finance_nfse_profiles where workspace_id=p_workspace and tenant_key=p_tenant and environment=p_environment for update;
 if not found or not exists(select 1 from finance_nfse_settings where workspace_id=p_workspace and certificate_cipher is not null) or settings.config->>'environment'<>p_environment then raise exception 'Configure o certificado e a homologação antes de preparar a DPS.'; end if;
 select coalesce(max(dps_number),0) into maximum from finance_nfse_attempts where workspace_id=p_workspace and environment=p_environment and series=settings.config->>'series';
 settings.next_number:=greatest(settings.next_number,maximum+1);
 if p_environment='producao' then
  ref:=finance_nfse_production_reference(p_workspace,p_tenant,p_actor);
  if settings.config->>'productionReferenceKey' is distinct from ref->>'key' or settings.config->>'series' is distinct from ref->>'series' then raise exception 'A referência de produção mudou. Salve novamente.' using errcode='40001'; end if;
  select coalesce(max(dps_number),0) into maximum from finance_nfse_attempts where workspace_id=p_workspace and environment=p_environment and series=settings.config->>'series';
  settings.next_number:=greatest(settings.next_number,(ref->>'nextNumber')::bigint,maximum+1);
 end if;
 select * into attempt from finance_nfse_attempts where request_id=p_request and workspace_id=p_workspace and tenant_key=p_tenant and environment=p_environment;
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='invalid',errors='["Preparação interrompida; prepare novamente."]',updated_at=now() where workspace_id=p_workspace and environment=p_environment and status='preparing' and created_at<now()-interval '2 minutes';
 select * into attempt from finance_nfse_attempts where workspace_id=p_workspace and environment=p_environment and source_kind=p_source_kind and source_id=p_source_id
 and (status in ('submitting','unknown','authorized','preparing') or (source_hash=p_hash and status in ('prepared','rejected'))) order by created_at desc limit 1;
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='superseded',updated_at=now() where workspace_id=p_workspace and environment=p_environment and source_kind=p_source_kind and source_id=p_source_id and status='prepared';
 select regexp_replace(w.document,'[^0-9]','','g') into document from finance_workspaces w where w.id=p_workspace and w.tenant_key=p_tenant;
 identifier:='DPS'||(settings.config->>'municipalCode')||'2'||document||lpad(settings.config->>'series',5,'0')||lpad(settings.next_number::text,15,'0');
 if identifier !~ '^DPS[0-9]{42}$' then raise exception 'Confira CNPJ, município e série DPS.'; end if;
 if settings.next_number>=999999999999999 then raise exception 'Limite de numeração DPS.'; end if;
 insert into finance_nfse_attempts(workspace_id,tenant_key,request_id,source_kind,source_id,source_hash,dps_id,dps_number,series,status,actor_id,summary,environment)
 values(p_workspace,p_tenant,p_request,p_source_kind,p_source_id,p_hash,identifier,settings.next_number,settings.config->>'series','preparing',p_actor,p_summary||jsonb_build_object('environment',p_environment),p_environment) returning * into attempt;
 update finance_nfse_profiles set next_number=settings.next_number+1,updated_at=now() where workspace_id=p_workspace and environment=p_environment;
 if p_environment='homologacao' then update finance_nfse_settings set next_number=settings.next_number+1,updated_at=now() where workspace_id=p_workspace; end if;
 return to_jsonb(attempt);
end; $$;

create or replace function public.finance_nfse_start_v2(p_workspace uuid,p_tenant text,p_actor text,p_attempt uuid,p_action text,p_environment text,p_confirmation text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare token uuid:=gen_random_uuid(); changed integer; ref jsonb; attempt finance_nfse_attempts%rowtype;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if p_environment not in ('homologacao','producao') or p_environment is null then raise exception 'Invalid fiscal environment'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 if p_action='transmit' then
  if p_confirmation is distinct from (case when p_environment='producao' then 'EMITIR EM PRODUCAO' else 'EMITIR EM HOMOLOGACAO' end) then raise exception 'Confirmação do ambiente obrigatória'; end if;
  select * into attempt from finance_nfse_attempts where id=p_attempt and workspace_id=p_workspace and tenant_key=p_tenant and environment=p_environment;
  if attempt.request_xml is null or strpos(attempt.request_xml,case when p_environment='producao' then '<tpAmb>1</tpAmb>' else '<tpAmb>2</tpAmb>' end)=0 then raise exception 'Ambiente da DPS inválido'; end if;
  if p_environment='producao' then
   ref:=finance_nfse_production_reference(p_workspace,p_tenant,p_actor);
   if attempt.series is distinct from ref->>'series' or attempt.dps_number<(ref->>'nextNumber')::bigint then raise exception 'A numeração de produção mudou. Consulte e prepare novamente.' using errcode='40001'; end if;
   if not exists(select 1 from finance_nfse_profiles where workspace_id=p_workspace and environment='producao' and config->>'productionReferenceKey'=ref->>'key' and config->>'series'=ref->>'series') then raise exception 'A referência de produção mudou. Atualize e salve a configuração.' using errcode='40001'; end if;
  end if;
 end if;
 update finance_nfse_attempts set operation_token=token,status='submitting',updated_at=now()
 where id=p_attempt and workspace_id=p_workspace and tenant_key=p_tenant and environment=p_environment
 and ((p_action='transmit' and status='prepared' and request_xml is not null) or (p_action='consult' and (status='unknown' or (status='submitting' and updated_at<now()-interval '1 minute'))));
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Operação já iniciada, confirmada ou não disponível para este estado.' using errcode='40001'; end if;
 return token;
end; $$;

create or replace function public.finance_nfse_save(p_workspace uuid,p_tenant text,p_actor text,p_config jsonb,p_next bigint,p_cipher text,p_metadata jsonb,p_remove boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare previous finance_nfse_settings%rowtype; maximum bigint;
begin
 perform finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
 if coalesce(p_config->>'environment','')<>'homologacao' or p_next not between 1 and 999999999999999 or octet_length(p_config::text)>12000 then raise exception 'Invalid homologation configuration'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,29));
 select * into previous from finance_nfse_settings where workspace_id=p_workspace for update;
 select coalesce(max(dps_number),0) into maximum from finance_nfse_attempts where workspace_id=p_workspace and environment='homologacao' and series=p_config->>'series';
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
 select * into attempt from finance_nfse_attempts where request_id=p_request and workspace_id=p_workspace and tenant_key=p_tenant and environment='homologacao';
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='invalid',errors='["Preparação interrompida; prepare novamente."]',updated_at=now() where workspace_id=p_workspace and environment='homologacao' and status='preparing' and created_at<now()-interval '2 minutes';
 select * into attempt from finance_nfse_attempts where workspace_id=p_workspace and environment='homologacao' and source_kind=p_source_kind and source_id=p_source_id
 and (status in ('submitting','unknown','authorized','preparing') or (source_hash=p_hash and status in ('prepared','rejected'))) order by created_at desc limit 1;
 if found then return to_jsonb(attempt); end if;
 update finance_nfse_attempts set status='superseded',updated_at=now() where workspace_id=p_workspace and environment='homologacao' and source_kind=p_source_kind and source_id=p_source_id and status='prepared';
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
 where id=p_attempt and workspace_id=p_workspace and tenant_key=p_tenant and environment='homologacao'
 and ((p_action='transmit' and status='prepared' and request_xml is not null) or (p_action='consult' and (status='unknown' or (status='submitting' and updated_at<now()-interval '1 minute'))));
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Operação já iniciada, confirmada ou não disponível para este estado.' using errcode='40001'; end if;
 return token;
end; $$;


revoke all on function finance_nfse_production_reference(uuid,text,text),finance_nfse_save_v2(uuid,text,text,jsonb,bigint,text,jsonb,boolean),finance_nfse_reserve_v2(uuid,text,text,uuid,text,text,text,jsonb,text),finance_nfse_start_v2(uuid,text,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function finance_nfse_production_reference(uuid,text,text),finance_nfse_save_v2(uuid,text,text,jsonb,bigint,text,jsonb,boolean),finance_nfse_reserve_v2(uuid,text,text,uuid,text,text,text,jsonb,text),finance_nfse_start_v2(uuid,text,text,uuid,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
