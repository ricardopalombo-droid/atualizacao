-- PalSys: central WhatsApp, company authorizations and incoming requests.
begin;
create table if not exists public.finance_wa_challenges (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.finance_workspaces(id),
  tenant_key text not null, actor_id text not null, code_hash text unique,
  status text not null default 'pending' check(status in ('pending','received','confirmed','cancelled')),
  identity text, phone text, sender_name text, created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes'
);
create index if not exists finance_wa_challenge_workspace on public.finance_wa_challenges(workspace_id,created_at);
create table if not exists public.finance_wa_bindings (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.finance_workspaces(id),
  tenant_key text not null, identity text not null, phone text not null default '', sender_name text not null default '',
  authorized_by text not null, authorized_at timestamptz not null default now(), revoked_at timestamptz,
  unique(workspace_id,identity)
);
create index if not exists finance_wa_binding_sender on public.finance_wa_bindings(identity,phone) where revoked_at is null;
create table if not exists public.finance_wa_inbound (
  message_id text primary key, identity text not null, is_challenge boolean not null,
  created_at timestamptz not null default now(), reply text,
  sent_at timestamptz, lease_until timestamptz, attempts integer not null default 0
);
create index if not exists finance_wa_inbound_sender on public.finance_wa_inbound(identity,created_at);
create table if not exists public.finance_wa_requests (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.finance_workspaces(id),
  tenant_key text not null, binding_id uuid not null references public.finance_wa_bindings(id),
  message_id text not null unique references public.finance_wa_inbound(message_id),
  message text not null check(length(message) between 1 and 5000), sender_name text not null default '',
  created_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by text
);
create index if not exists finance_wa_request_workspace on public.finance_wa_requests(workspace_id,created_at desc);
alter table public.finance_wa_challenges enable row level security;
alter table public.finance_wa_bindings enable row level security;
alter table public.finance_wa_inbound enable row level security;
alter table public.finance_wa_requests enable row level security;
revoke all on public.finance_wa_challenges,public.finance_wa_bindings,public.finance_wa_inbound,public.finance_wa_requests from anon,authenticated;
grant all on public.finance_wa_challenges,public.finance_wa_bindings,public.finance_wa_inbound,public.finance_wa_requests to service_role;

create or replace function public.finance_wa_assert_scope(p_workspace uuid,p_tenant text,p_actor text)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.finance_workspaces w join public.app_users u
    on w.tenant_key='subscriber:'||u.subscriber_id::text
    where w.id=p_workspace and w.tenant_key=p_tenant and u.id::text=p_actor and u.is_active
    and (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id))) then
    raise exception 'Company access denied' using errcode='42501';
  end if;
end; $$;

create or replace function public.finance_wa_issue(p_workspace uuid,p_tenant text,p_actor text,p_hash text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare challenge public.finance_wa_challenges%rowtype;
begin
  perform public.finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
  if p_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid code'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,0));
  if (select count(*) from public.finance_wa_challenges where workspace_id=p_workspace and created_at>now()-interval '15 minutes')>=3 then
    raise exception 'Aguarde 15 minutos antes de gerar outro código.' using errcode='P0001';
  end if;
  update public.finance_wa_challenges set status='cancelled',code_hash=null where workspace_id=p_workspace and status in ('pending','received');
  insert into public.finance_wa_challenges(workspace_id,tenant_key,actor_id,code_hash)
    values(p_workspace,p_tenant,p_actor,p_hash) returning * into challenge;
  return jsonb_build_object('id',challenge.id,'expires_at',challenge.expires_at);
end; $$;

create or replace function public.finance_wa_confirm(p_workspace uuid,p_tenant text,p_actor text,p_challenge uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare challenge public.finance_wa_challenges%rowtype;
begin
  perform public.finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,0));
  select * into challenge from public.finance_wa_challenges where id=p_challenge and workspace_id=p_workspace and tenant_key=p_tenant and actor_id=p_actor for update;
  if not found or challenge.status<>'received' or challenge.expires_at<=now() or challenge.identity is null then
    raise exception 'Código expirado ou ainda não recebido pelo WhatsApp.';
  end if;
  if (select count(*) from public.finance_wa_bindings where workspace_id=p_workspace and revoked_at is null)>=10
    and not exists(select 1 from public.finance_wa_bindings where workspace_id=p_workspace and identity=challenge.identity and revoked_at is null) then
    raise exception 'Limite de 10 WhatsApps autorizados por empresa.';
  end if;
  insert into public.finance_wa_bindings(workspace_id,tenant_key,identity,phone,sender_name,authorized_by)
    values(p_workspace,p_tenant,challenge.identity,coalesce(challenge.phone,''),coalesce(challenge.sender_name,''),p_actor)
    on conflict(workspace_id,identity) do update set phone=excluded.phone,sender_name=excluded.sender_name,
      authorized_by=excluded.authorized_by,authorized_at=now(),revoked_at=null;
  update public.finance_wa_challenges set status='confirmed',code_hash=null where id=p_challenge;
end; $$;

create or replace function public.finance_wa_revoke(p_workspace uuid,p_tenant text,p_actor text,p_binding uuid)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  perform public.finance_wa_assert_scope(p_workspace,p_tenant,p_actor);
  update public.finance_wa_bindings set revoked_at=now() where id=p_binding and workspace_id=p_workspace and tenant_key=p_tenant and revoked_at is null;
end; $$;

create or replace function public.finance_wa_receive(p_message text,p_identity text,p_phone text,p_name text,p_text text,p_hash text,p_document text,p_supported boolean)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare inserted integer; challenge public.finance_wa_challenges%rowtype; binding public.finance_wa_bindings%rowtype; reply_text text; matches integer;
begin
  if length(p_message)>300 or p_identity !~ '^(bsuid:.{1,128}|phone:[0-9]{8,15})$' or length(p_text)>5000 then raise exception 'Invalid message'; end if;
  insert into public.finance_wa_inbound(message_id,identity,is_challenge) values(p_message,p_identity,p_hash is not null) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_identity,1));
  if p_hash is not null then
    if (select count(*) from public.finance_wa_inbound where identity=p_identity and is_challenge and created_at>now()-interval '15 minutes')>10 then
      reply_text:='Muitas tentativas. Aguarde 15 minutos e gere um novo código no PalSys.';
    else
      select * into challenge from public.finance_wa_challenges where code_hash=p_hash and status='pending' and expires_at>now() for update;
      if found then
        update public.finance_wa_challenges set status='received',code_hash=null,identity=p_identity,phone=left(p_phone,20),sender_name=left(p_name,100) where id=challenge.id;
        reply_text:='Código recebido. Volte ao PalSys, confira o WhatsApp identificado e clique em Confirmar autorização. Nenhuma nota foi emitida.';
      else reply_text:='Código inválido, expirado ou já utilizado. Gere um novo código dentro da sua conta PalSys.'; end if;
    end if;
  elsif not p_supported then
    reply_text:='Nesta etapa, envie seu pedido por mensagem de texto. Áudios, imagens e documentos ainda não são interpretados.';
  else
    -- Upgrade a previously verified phone identity when Meta begins sending a BSUID.
    if p_identity like 'bsuid:%' and p_phone<>'' then
      update public.finance_wa_bindings b set identity=p_identity
      where b.identity='phone:'||p_phone and b.revoked_at is null
      and not exists(select 1 from public.finance_wa_bindings b2 where b2.workspace_id=b.workspace_id and b2.identity=p_identity);
    end if;
    select count(*) into matches from public.finance_wa_bindings b join public.finance_workspaces w on w.id=b.workspace_id and w.tenant_key=b.tenant_key
      join public.app_users u on u.id::text=b.authorized_by and u.is_active and u.subscriber_id::text=replace(b.tenant_key,'subscriber:','')
      where (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id)) and b.identity=p_identity and b.revoked_at is null;
    if matches=0 then reply_text:='Este WhatsApp não está autorizado. Entre em www.palsys.com.br/financeiro, selecione sua empresa e abra WhatsApp para gerar o código.';
    elsif matches>1 and p_document is null then reply_text:='Este WhatsApp está autorizado para mais de uma empresa. Envie EMPRESA seguido do CNPJ da empresa emitente (14 números) e do texto do pedido, na mesma mensagem.';
    else
      select b.* into binding from public.finance_wa_bindings b join public.finance_workspaces w on w.id=b.workspace_id and w.tenant_key=b.tenant_key
        join public.app_users u on u.id::text=b.authorized_by and u.is_active and u.subscriber_id::text=replace(b.tenant_key,'subscriber:','')
        where (u.role='subscriber_admin' or (u.role='client_user' and u.client_id=w.client_id)) and b.identity=p_identity and b.revoked_at is null and (p_document is null or w.document=p_document) limit 1;
      if not found then reply_text:='Este WhatsApp não possui autorização para a empresa informada.';
      elsif length(trim(p_text))=0 then reply_text:='Envie o texto do pedido depois do CNPJ: tomador, serviço, valor e vencimento desejado.';
      else
        insert into public.finance_wa_requests(workspace_id,tenant_key,binding_id,message_id,message,sender_name)
          values(binding.workspace_id,binding.tenant_key,binding.id,p_message,p_text,left(p_name,100));
        reply_text:='Mensagem recebida no PalSys para conferência. Acompanhe em WhatsApp, na sua empresa. Nenhuma nota fiscal foi emitida e nenhum recebimento foi registrado automaticamente.';
      end if;
    end if;
  end if;
  update public.finance_wa_inbound set reply=reply_text where message_id=p_message;
end; $$;

create or replace function public.finance_wa_claim_replies()
returns table(message_id text,identity text,reply text) language sql security invoker set search_path=public,pg_temp as $$
  with candidates as (select i.message_id from public.finance_wa_inbound i where i.sent_at is null and i.reply is not null
    and i.created_at>now()-interval '23 hours' and i.attempts<5 and (i.lease_until is null or i.lease_until<now())
    order by i.created_at for update skip locked limit 5)
  update public.finance_wa_inbound i set lease_until=now()+interval '2 minutes',attempts=i.attempts+1
    from candidates c where i.message_id=c.message_id returning i.message_id,i.identity,i.reply;
$$;

revoke all on function public.finance_wa_assert_scope(uuid,text,text),public.finance_wa_issue(uuid,text,text,text),public.finance_wa_confirm(uuid,text,text,uuid),public.finance_wa_revoke(uuid,text,text,uuid),public.finance_wa_receive(text,text,text,text,text,text,text,boolean),public.finance_wa_claim_replies() from public,anon,authenticated;
grant execute on function public.finance_wa_assert_scope(uuid,text,text),public.finance_wa_issue(uuid,text,text,text),public.finance_wa_confirm(uuid,text,text,uuid),public.finance_wa_revoke(uuid,text,text,uuid),public.finance_wa_receive(text,text,text,text,text,text,text,boolean),public.finance_wa_claim_replies() to service_role;
commit;
