-- Independent subscriber modules; no customer data is deleted.
begin;
alter table public.subscribers add column if not exists module_financeiro boolean;
alter table public.subscribers add column if not exists module_cadastros boolean;
-- One-time backfill based on existing access/use, never re-enable an edited license.
update public.subscribers s set module_financeiro = (
 exists(select 1 from public.app_users u where u.subscriber_id=s.id and u.finance_only)
 or exists(select 1 from public.finance_workspaces w where w.tenant_key='subscriber:'||s.id::text)
) where module_financeiro is null;
update public.subscribers s set module_cadastros = (
 exists(select 1 from public.app_users u where u.subscriber_id=s.id and u.role in ('subscriber_admin','client_user') and not coalesce(u.finance_only,false))
 or exists(select 1 from public.employees e where e.subscriber_id=s.id)
) where module_cadastros is null;
alter table public.subscribers alter column module_financeiro set default false, alter column module_financeiro set not null;
alter table public.subscribers alter column module_cadastros set default false, alter column module_cadastros set not null;
create or replace function public.finance_wa_assert_scope(p_workspace uuid,p_tenant text,p_actor text)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.finance_workspaces w join public.app_users u
    on w.tenant_key='subscriber:'||u.subscriber_id::text
    join public.subscribers s on s.id=u.subscriber_id and s.module_financeiro
    where w.id=p_workspace and w.tenant_key=p_tenant and u.id::text=p_actor and u.is_active
    and (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id))) then
    raise exception 'Company access denied' using errcode='42501';
  end if;
end; $$;

create or replace function public.finance_wa_ai_authorized(p_binding uuid)
returns boolean language sql security invoker set search_path=public,pg_temp as $$
 select exists(select 1 from finance_wa_bindings b join finance_workspaces w on w.id=b.workspace_id and w.tenant_key=b.tenant_key
 join app_users u on u.id::text=b.authorized_by and u.is_active and b.tenant_key='subscriber:'||u.subscriber_id::text
 join subscribers s on s.id=u.subscriber_id and s.module_financeiro
 where b.id=p_binding and b.revoked_at is null and (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id)));
$$;

create or replace function public.finance_commit(p_workspace uuid, p_tenant text, p_version bigint, p_state jsonb, p_actor text, p_action text, p_request uuid)
returns bigint language plpgsql security invoker set search_path = public, pg_temp as $$
declare next_version bigint;
begin
  perform public.finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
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
commit;
