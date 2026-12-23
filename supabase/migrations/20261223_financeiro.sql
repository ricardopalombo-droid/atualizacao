-- PalSys Financeiro: executar uma vez no SQL Editor do Supabase.
-- O acesso ocorre exclusivamente pela API autenticada do site, com service_role.
begin;
create table if not exists public.finance_workspaces (
  id uuid primary key default gen_random_uuid(),
  tenant_key text not null,
  client_id uuid,
  name text not null,
  document text not null default '',
  state jsonb not null,
  version bigint not null default 0,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists finance_workspace_tenant on public.finance_workspaces(tenant_key, client_id);
create unique index if not exists finance_workspace_document on public.finance_workspaces(tenant_key, document) where document <> '';
create table if not exists public.finance_audit (
  request_id uuid primary key,
  workspace_id uuid not null references public.finance_workspaces(id),
  actor_id text not null,
  action text not null,
  previous_version bigint not null,
  created_at timestamptz not null default now()
);
alter table public.finance_workspaces enable row level security;
alter table public.finance_audit enable row level security;
revoke all on public.finance_workspaces, public.finance_audit from anon, authenticated;
grant all on public.finance_workspaces, public.finance_audit to service_role;

create or replace function public.finance_commit(p_workspace uuid, p_tenant text, p_version bigint, p_state jsonb, p_actor text, p_action text, p_request uuid)
returns bigint language plpgsql security invoker set search_path = public, pg_temp as $$
declare next_version bigint;
begin
  if exists(select 1 from public.finance_audit where request_id = p_request) then
    raise exception 'Operation already processed' using errcode = '40001';
  end if;
  if jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 15000000 then raise exception 'Invalid state'; end if;
  update public.finance_workspaces set state = p_state,
    name = p_state->'company'->>'name',
    document = regexp_replace(p_state->'company'->>'document', '[^0-9]', '', 'g'),
    version = version + 1, updated_at = now()
  where id = p_workspace and tenant_key = p_tenant and version = p_version
  returning version into next_version;
  if next_version is null then raise exception 'Concurrent modification' using errcode = '40001'; end if;
  insert into public.finance_audit(request_id, workspace_id, actor_id, action, previous_version)
  values(p_request, p_workspace, p_actor, p_action, p_version);
  return next_version;
end; $$;
revoke all on function public.finance_commit(uuid,text,bigint,jsonb,text,text,uuid) from public, anon, authenticated;
grant execute on function public.finance_commit(uuid,text,bigint,jsonb,text,text,uuid) to service_role;
commit;
