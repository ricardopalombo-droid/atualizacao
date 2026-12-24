begin;
alter table public.app_users add column if not exists finance_only boolean not null default false;
alter table public.app_users add column if not exists auth_version bigint not null default 0;
alter table public.app_users add column if not exists totp_secret_encrypted text;
alter table public.app_users add column if not exists totp_enabled_at timestamptz;
alter table public.app_users add column if not exists totp_last_counter bigint not null default -1;
alter table public.app_users add column if not exists totp_recovery_hashes text[] not null default '{}';
create table if not exists public.auth_mfa_challenges (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.app_users(id) on delete cascade,
  token_hash text not null unique, setup_secret_encrypted text, auth_version bigint not null,
  attempts integer not null default 0, created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes', completed_at timestamptz
);
create index if not exists auth_mfa_user on public.auth_mfa_challenges(user_id,created_at);
create table if not exists public.auth_trusted_devices (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.app_users(id) on delete cascade,
  token_hash text not null unique, auth_version bigint not null, name text not null,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '30 days', revoked_at timestamptz
);
create index if not exists auth_device_user on public.auth_trusted_devices(user_id);
alter table public.auth_mfa_challenges enable row level security;
alter table public.auth_trusted_devices enable row level security;
revoke all on public.auth_mfa_challenges,public.auth_trusted_devices from public,anon,authenticated;
grant all on public.auth_mfa_challenges,public.auth_trusted_devices to service_role;

create or replace function public.auth_mfa_begin(p_user uuid,p_token_hash text,p_setup text)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare u public.app_users%rowtype;
begin
  select * into u from public.app_users where id=p_user and is_active for update;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if (select count(*) from public.auth_mfa_challenges where user_id=p_user and created_at>now()-interval '15 minutes')>=5 then raise exception 'Aguarde 15 minutos antes de tentar entrar novamente.'; end if;
  insert into public.auth_mfa_challenges(user_id,token_hash,setup_secret_encrypted,auth_version)
    values(p_user,p_token_hash,case when u.totp_enabled_at is null then p_setup else null end,u.auth_version);
end; $$;

create or replace function public.auth_mfa_attempt(p_hash text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare c public.auth_mfa_challenges%rowtype; u public.app_users%rowtype;
begin
  update public.auth_mfa_challenges set attempts=attempts+1 where token_hash=p_hash and completed_at is null and expires_at>now() and attempts<5 returning * into c;
  if not found then return null; end if;
  select * into u from public.app_users where id=c.user_id and is_active and auth_version=c.auth_version;
  if not found then return null; end if;
  if c.setup_secret_encrypted is not null and u.totp_enabled_at is not null then return null; end if;
  return jsonb_build_object('user_id',u.id,'secret',coalesce(c.setup_secret_encrypted,u.totp_secret_encrypted),'setup',c.setup_secret_encrypted is not null);
end; $$;

create or replace function public.auth_mfa_finish(p_hash text,p_counter bigint,p_recovery text,p_recovery_codes text[],p_device_hash text,p_device_name text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare c public.auth_mfa_challenges%rowtype; u public.app_users%rowtype; device uuid;
begin
  select * into c from public.auth_mfa_challenges where token_hash=p_hash and completed_at is null and expires_at>now() and attempts between 1 and 5 for update;
  if not found then return null; end if;
  select * into u from public.app_users where id=c.user_id and is_active and auth_version=c.auth_version for update;
  if not found then return null; end if;
  if c.setup_secret_encrypted is not null then
    if u.totp_enabled_at is not null or p_counter is null or coalesce(array_length(p_recovery_codes,1),0)<>8 then return null; end if;
    update public.app_users set totp_secret_encrypted=c.setup_secret_encrypted,totp_enabled_at=now(),totp_last_counter=p_counter,totp_recovery_hashes=p_recovery_codes where id=u.id;
  elsif p_recovery is not null then
    if not(p_recovery=any(u.totp_recovery_hashes)) then return null; end if;
    update public.app_users set totp_recovery_hashes=array_remove(totp_recovery_hashes,p_recovery) where id=u.id;
  else
    if p_counter is null or p_counter<=u.totp_last_counter then return null; end if;
    update public.app_users set totp_last_counter=p_counter where id=u.id;
  end if;
  update public.auth_mfa_challenges set completed_at=now() where id=c.id;
  if p_device_hash is not null then
    insert into public.auth_trusted_devices(user_id,token_hash,auth_version,name) values(u.id,p_device_hash,u.auth_version,left(p_device_name,150)) returning id into device;
  end if;
  return jsonb_build_object('user_id',u.id,'device_id',device);
end; $$;

create or replace function public.auth_credentials_changed()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if new.password_hash is distinct from old.password_hash or new.password_salt is distinct from old.password_salt
    or new.is_active is distinct from old.is_active or new.role is distinct from old.role
    or new.subscriber_id is distinct from old.subscriber_id or new.client_id is distinct from old.client_id then
    new.auth_version:=old.auth_version+1;
    update public.auth_trusted_devices set revoked_at=now() where user_id=old.id and revoked_at is null;
  end if;
  return new;
end; $$;
drop trigger if exists app_user_credentials_changed on public.app_users;
create trigger app_user_credentials_changed before update on public.app_users for each row execute function public.auth_credentials_changed();
revoke all on function public.auth_mfa_begin(uuid,text,text),public.auth_mfa_attempt(text),public.auth_mfa_finish(text,bigint,text,text[],text,text),public.auth_credentials_changed() from public,anon,authenticated;
grant execute on function public.auth_mfa_begin(uuid,text,text),public.auth_mfa_attempt(text),public.auth_mfa_finish(text,bigint,text,text[],text,text),public.auth_credentials_changed() to service_role;
commit;
