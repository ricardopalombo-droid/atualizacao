import test,{before,after} from "node:test"
import assert from "node:assert/strict"
import {readFile} from "node:fs/promises"
import {randomUUID,createHash} from "node:crypto"
import {PGlite} from "@electric-sql/pglite"
const db=new PGlite()
const hash=v=>createHash("sha256").update(v).digest("hex")
const rpc=async(name,args)=> (await db.query(`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args)).rows[0]?.result
before(async()=>{
  await db.exec(`create role anon; create role authenticated; create role service_role;
  create table public.subscribers(id uuid primary key default gen_random_uuid(),name text,email text);
  create table public.clients(id uuid primary key default gen_random_uuid(),subscriber_id uuid);
  create table public.app_users(id uuid primary key default gen_random_uuid(),email text,role text,subscriber_id uuid,client_id uuid,is_active boolean default true,password_hash text default '',password_salt text default '');
  create table public.finance_workspaces(id uuid primary key default gen_random_uuid(),tenant_key text,client_id uuid,document text,name text,state jsonb default '{}',version bigint default 0,updated_at timestamptz default now());
  create table public.finance_audit(request_id uuid primary key,workspace_id uuid,actor_id text,action text,previous_version bigint);`)
  for(const name of ['20261224_access_mfa.sql','20261224_financeiro_whatsapp.sql','20261228_whatsapp_ai.sql','20261231_whatsapp_pedidos.sql']) await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))
})
after(()=>db.close())
async function fixture(){
  const sub=randomUUID(),user=randomUUID(),workspace=randomUUID(),client=randomUUID(),tenant='subscriber:'+sub
  await db.query('insert into subscribers(id,name) values($1,$2)',[sub,'Teste'])
  await db.query('insert into app_users(id,email,role,subscriber_id,password_hash) values($1,$2,$3,$4,$5)',[user,user+'@example.invalid','subscriber_admin',sub,'test-password-hash'])
  await db.query('insert into finance_workspaces(id,tenant_key,client_id,document,name) values($1,$2,$3,$4,$5)',[workspace,tenant,client,workspace.replace(/[^0-9]/g,'').padEnd(14,'0').slice(0,14),'Empresa teste'])
  return {sub,user,workspace,client,tenant}
}
const receive=(id,identity,text='',code=null,document=null)=>rpc('finance_wa_receive',[id,identity,'5511999991111','Pessoa teste',text,code,document,true])

test('SQL: MFA consome desafio, impede repetição e cria confiança com validade de 30 dias',async()=>{
  const f=await fixture(),token=hash(randomUUID()),codes=Array.from({length:8},(_,i)=>hash('backup'+i))
  await rpc('auth_mfa_begin',[f.user,token,'encrypted-test-secret'])
  assert.ok(await rpc('auth_mfa_attempt',[token]))
  const result=await rpc('auth_mfa_finish',[token,1000,null,codes,hash('device'+f.user),'Browser de teste'])
  assert.equal(result.user_id,f.user);assert.ok(result.device_id)
  const device=(await db.query('select expires_at-created_at as duration from auth_trusted_devices where id=$1',[result.device_id])).rows[0]
  assert.match(String(device.duration),/30 days/)
  assert.equal(await rpc('auth_mfa_finish',[token,1001,null,[],null,'']),null)
  const second=hash(randomUUID());await rpc('auth_mfa_begin',[f.user,second,null]);await rpc('auth_mfa_attempt',[second])
  assert.equal(await rpc('auth_mfa_finish',[second,1000,null,[],null,'']),null)
  assert.ok(await rpc('auth_mfa_finish',[second,1001,null,[],null,'']))
  await db.query('update app_users set password_hash=$1 where id=$2',['changed-password',f.user])
  const changed=(await db.query('select auth_version from app_users where id=$1',[f.user])).rows[0]
  assert.equal(Number(changed.auth_version),1)
  assert.ok((await db.query('select revoked_at from auth_trusted_devices where id=$1',[result.device_id])).rows[0].revoked_at)
})

test('SQL: tentativas e expiração são limitadas; recuperação funciona uma única vez',async()=>{
  const f=await fixture(),token=hash(randomUUID())
  await rpc('auth_mfa_begin',[f.user,token,'encrypted-secret'])
  for(let i=0;i<5;i++)assert.ok(await rpc('auth_mfa_attempt',[token]))
  assert.equal(await rpc('auth_mfa_attempt',[token]),null)
  await db.query('update auth_mfa_challenges set expires_at=now()-interval \'1 minute\' where token_hash=$1',[token])
  assert.equal(await rpc('auth_mfa_finish',[token,1000,null,[],null,'']),null)
  await db.query("update app_users set totp_secret_encrypted='encrypted-secret',totp_enabled_at=now(),totp_recovery_hashes=$1 where id=$2",[[hash('backup-once')],f.user])
  for(let i=0;i<2;i++){
    const t=hash(randomUUID());await rpc('auth_mfa_begin',[f.user,t,null]);await rpc('auth_mfa_attempt',[t])
    const r=await rpc('auth_mfa_finish',[t,null,hash('backup-once'),[],null,''])
    assert.equal(!!r,i===0)
  }
})

test('SQL: mensagem só cria pedido após código recebido e confirmação na empresa correta',async()=>{
  const f=await fixture(),other=await fixture(),code=hash(randomUUID()),identity='bsuid:'+randomUUID()
  const challenge=await rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,code])
  await receive('code'+f.user,identity,'',code)
  assert.equal(Number((await db.query('select count(*) as n from finance_wa_bindings where workspace_id=$1',[f.workspace])).rows[0].n),0)
  await receive('before'+f.user,identity,'PEDIR NOTA')
  await assert.rejects(rpc('finance_wa_confirm',[f.workspace,f.tenant,other.user,challenge.id]),/denied/)
  await rpc('finance_wa_confirm',[f.workspace,f.tenant,f.user,challenge.id])
  await receive('request'+f.user,identity,'Nota de 500 reais')
  await receive('request'+f.user,identity,'Nota de 500 reais')
  const requests=(await db.query('select * from finance_wa_requests where workspace_id=$1',[f.workspace])).rows
  assert.equal(requests.length,1)
  const binding=(await db.query('select id from finance_wa_bindings where workspace_id=$1',[f.workspace])).rows[0]
  await rpc('finance_wa_revoke',[f.workspace,f.tenant,f.user,binding.id])
  await receive('after'+f.user,identity,'Outra nota')
  assert.equal(Number((await db.query('select count(*) as n from finance_wa_requests where workspace_id=$1',[f.workspace])).rows[0].n),1)
})

test('SQL: múltiplas empresas exigem seleção explícita e recusam CNPJ sem autorização',async()=>{
  const a=await fixture(),b=await fixture(),identity='bsuid:'+randomUUID()
  for(const f of [a,b]){const h=hash(randomUUID()),c=await rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,h]);await receive('bind'+f.user,identity,'',h);await rpc('finance_wa_confirm',[f.workspace,f.tenant,f.user,c.id])}
  await receive('ambiguous'+a.user,identity,'Nota de 500 reais')
  assert.equal(Number((await db.query('select count(*) as n from finance_wa_requests where workspace_id in($1,$2)',[a.workspace,b.workspace])).rows[0].n),0)
  const document=(await db.query('select document from finance_workspaces where id=$1',[a.workspace])).rows[0].document
  await receive('selected'+a.user,identity,'Nota de 500 reais',null,document)
  assert.equal(Number((await db.query('select count(*) as n from finance_wa_requests where workspace_id=$1',[a.workspace])).rows[0].n),1)
  await receive('forbidden'+a.user,identity,'Outra nota',null,'00000000000000')
  assert.equal(Number((await db.query('select count(*) as n from finance_wa_requests where workspace_id in($1,$2)',[a.workspace,b.workspace])).rows[0].n),1)
})

test('SQL: códigos expirados, excesso de geração e chamadas anônimas são recusados',async()=>{
  const f=await fixture(),h=hash(randomUUID()),c=await rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,h])
  await db.query("update finance_wa_challenges set expires_at=now()-interval '1 minute' where id=$1",[c.id])
  await receive('expired'+f.user,'bsuid:'+randomUUID(),'',h)
  await assert.rejects(rpc('finance_wa_confirm',[f.workspace,f.tenant,f.user,c.id]),/expirado/)
  for(let i=0;i<2;i++)await rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,hash(randomUUID())])
  await assert.rejects(rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,hash(randomUUID())]),/15 minutos/)
  await db.exec('set role anon')
  try{await assert.rejects(rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,hash(randomUUID())]),/permission denied/)}finally{await db.exec('reset role')}
})


const receiveAi=(id,identity,text)=>rpc('finance_wa_receive_ai',[id,identity,'5511999991111','Pessoa teste',text,null,null,true])
async function aiFixture(){const f=await fixture(),identity='bsuid:'+randomUUID(),h=hash(randomUUID()),c=await rpc('finance_wa_issue',[f.workspace,f.tenant,f.user,h]);await receive('code-ai'+f.user,identity,'',h);await rpc('finance_wa_confirm',[f.workspace,f.tenant,f.user,c.id]);return {...f,identity}}
const conversation=(status='awaiting')=>({status,data:{recipientName:'Cliente Teste',recipientDocument:'11222333000181',recipientEmail:null,recipientAddress:null,description:'Serviço de teste',amountCents:10000,competence:'2026-12-28',dueAt:'2027-01-10'},token:'ABC123',turns:1,question:'Confira'})

test('SQL IA: autenticação, fila por empresa, ordem, lease e confirmação atômica sem duplicar',async()=>{
 const f=await aiFixture()
 await receiveAi('ai-unauthorized'+f.user,'bsuid:'+randomUUID(),'Texto privado')
 assert.equal(Number((await db.query('select count(*) n from finance_wa_ai_jobs')).rows[0].n),0)
 await receiveAi('ai-1'+f.user,f.identity,'PEDIR NOTA')
 await receiveAi('ai-1'+f.user,f.identity,'PEDIR NOTA')
 await receiveAi('ai-2'+f.user,f.identity,'Dados adicionais')
 const first=await rpc('finance_wa_ai_claim_orders',[]);assert.equal(first.workspaceId,f.workspace);assert.equal(first.tenantKey,f.tenant)
 assert.equal(await rpc('finance_wa_ai_claim_orders',[]),null)
 assert.equal(await rpc('finance_wa_ai_finish_orders',[first.id,randomUUID(),{...conversation(),orderId:first.orderId},'Resumo',null]),false)
 assert.equal(await rpc('finance_wa_ai_finish_orders',[first.id,first.lease,{...conversation(),orderId:first.orderId},'Resumo',null]),true)
 const second=await rpc('finance_wa_ai_claim_orders',[]);assert.notEqual(first.id,second.id)
 const draft={id:second.id,source:'whatsapp',conversationId:second.orderId,createdAt:new Date().toISOString(),senderName:'Teste',...conversation().data,saleId:''}
 assert.equal(await rpc('finance_wa_ai_finish_orders',[second.id,second.lease,{...conversation('confirmed'),orderId:second.orderId},'Rascunho salvo',draft]),true)
 assert.equal(await rpc('finance_wa_ai_finish_orders',[second.id,second.lease,{...conversation('confirmed'),orderId:second.orderId},'Rascunho salvo',draft]),false)
 const w=(await db.query('select state,version from finance_workspaces where id=$1',[f.workspace])).rows[0]
 assert.equal(w.state.invoiceDrafts.length,1);assert.equal(Number(w.version),1);assert.equal(w.state.bills,undefined)
 assert.equal(Number((await db.query('select count(*) n from finance_audit where workspace_id=$1',[f.workspace])).rows[0].n),1)
})

test('SQL IA: revogação durante processamento impede resumo e rascunho; anônimo sem acesso',async()=>{
 const f=await aiFixture();await receiveAi('ai-revoke'+f.user,f.identity,'PEDIR NOTA')
 const j=await rpc('finance_wa_ai_claim_orders',[])
 await rpc('finance_wa_revoke',[f.workspace,f.tenant,f.user,j.bindingId])
 assert.equal(await rpc('finance_wa_ai_finish_orders',[j.id,j.lease,{...conversation(),orderId:j.orderId},'Dados privados',null]),false)
 assert.equal((await db.query('select reply from finance_wa_inbound where message_id=$1',['ai-revoke'+f.user])).rows[0].reply,null)
 await db.exec('set role anon')
 try {await assert.rejects(rpc('finance_wa_ai_claim_orders',[]),/permission denied/);await assert.rejects(db.query('select * from finance_wa_ai_conversations'),/permission denied/)} finally {await db.exec('reset role')}
})


test('pedidos SQL: conversa comum fica silenciosa; PEDIR NOTA é idempotente e atendimento interrompe um trabalho em andamento',async()=>{
 const f=await aiFixture()
 await receiveAi('ordinary'+f.user,f.identity,'Bom dia, preciso falar de outro assunto')
 assert.equal((await db.query('select reply from finance_wa_inbound where message_id=$1',['ordinary'+f.user])).rows[0].reply,null)
 assert.equal(Number((await db.query('select count(*) n from finance_wa_ai_jobs j join finance_wa_requests r on r.id=j.id where r.workspace_id=$1',[f.workspace])).rows[0].n),0)
 await receiveAi('start'+f.user,f.identity,'pedir   nota')
 const j=await rpc('finance_wa_ai_claim_orders',[]);assert.equal(j.workspaceId,f.workspace);assert.equal(j.conversation.orderId,j.orderId)
 await receiveAi('repeat'+f.user,f.identity,'PEDIR NOTA')
 assert.equal(Number((await db.query('select count(*) n from finance_wa_orders where workspace_id=$1',[f.workspace])).rows[0].n),1)
 await receiveAi('human'+f.user,f.identity,'FALAR COM ATENDENTE')
 assert.equal(await rpc('finance_wa_ai_finish_orders',[j.id,j.lease,{...conversation(),orderId:j.orderId},'Resposta atrasada',null]),false)
 assert.equal((await db.query('select status from finance_wa_orders where id=$1',[j.orderId])).rows[0].status,'human')
 assert.equal((await db.query('select reply from finance_wa_inbound where message_id=$1',['start'+f.user])).rows[0].reply,null)
 assert.equal(await rpc('finance_wa_reply_current',['start'+f.user,'Resposta atrasada']),false)
 await receiveAi('talk'+f.user,f.identity,'Pode me ligar?')
 const talk=(await db.query('select order_id from finance_wa_requests where message_id=$1',['talk'+f.user])).rows[0];assert.equal(talk.order_id,j.orderId)
 assert.equal(await rpc('finance_wa_ai_claim_orders',[]),null)
 await receiveAi('new'+f.user,f.identity,'PEDIR NOTA')
 const next=await rpc('finance_wa_ai_claim_orders',[]);assert.notEqual(next.orderId,j.orderId);assert.equal(next.conversation.data.recipientName,null)
 assert.equal(Number((await db.query('select count(*) n from finance_wa_orders where workspace_id=$1',[f.workspace])).rows[0].n),2)
 await receiveAi('stop'+f.user,f.identity,'FALAR COM ATENDENTE')
})
test('pedidos SQL: clientes trabalham em paralelo sem misturar empresa, mensagens ou rascunhos',async()=>{
 const a=await aiFixture(),b=await aiFixture()
 await receiveAi('parallel-a'+a.user,a.identity,'PEDIR NOTA');await receiveAi('parallel-b'+b.user,b.identity,'PEDIR NOTA')
 const first=await rpc('finance_wa_ai_claim_orders',[]),second=await rpc('finance_wa_ai_claim_orders',[])
 assert.deepEqual(new Set([first.workspaceId,second.workspaceId]),new Set([a.workspace,b.workspace]));assert.notEqual(first.orderId,second.orderId)
 for(const j of [first,second]){
  assert.equal(await rpc('finance_wa_ai_finish_orders',[j.id,j.lease,{...conversation(),orderId:j.orderId},'Resumo separado',null]),true)
  assert.equal(await rpc('finance_wa_ai_finish_orders',[j.id,j.lease,{...conversation(),orderId:j.orderId},'Não duplicar',null]),false)
 }
 await receiveAi('pause-a'+a.user,a.identity,'FALAR COM ATENDENTE')
 await receiveAi('data-b'+b.user,b.identity,'Correção de valor')
 const onlyB=await rpc('finance_wa_ai_claim_orders',[]);assert.equal(onlyB.workspaceId,b.workspace)
 await receiveAi('pause-b'+b.user,b.identity,'FALAR COM ATENDENTE')
 const rights=(await db.query("select relrowsecurity,has_table_privilege('anon','finance_wa_orders','select') allowed from pg_class where relname='finance_wa_orders'")).rows[0];assert.equal(rights.relrowsecurity,true);assert.equal(rights.allowed,false)
})
test('pedidos SQL: confirmados não reativam IA; o histórico permanece mesmo depois de remover o rascunho',async()=>{
 const f=await aiFixture();await receiveAi('create'+f.user,f.identity,'PEDIR NOTA');const j=await rpc('finance_wa_ai_claim_orders',[])
 const draft={id:j.id,source:'whatsapp',conversationId:j.orderId,createdAt:new Date().toISOString(),senderName:'Teste',...conversation().data,saleId:''}
 assert.equal(await rpc('finance_wa_ai_finish_orders',[j.id,j.lease,{...conversation('confirmed'),orderId:j.orderId},'Rascunho salvo',draft]),true)
 await receiveAi('after'+f.user,f.identity,'Obrigado!');assert.equal(await rpc('finance_wa_ai_claim_orders',[]),null)
 assert.equal((await db.query('select reply from finance_wa_inbound where message_id=$1',['after'+f.user])).rows[0].reply,null)
 await db.query("update finance_workspaces set state=jsonb_set(state,'{invoiceDrafts}','[]') where id=$1",[f.workspace])
 assert.equal(Number((await db.query('select count(*) n from finance_wa_requests where order_id=$1',[j.orderId])).rows[0].n),1)
 assert.equal((await db.query('select status from finance_wa_orders where id=$1',[j.orderId])).rows[0].status,'confirmed')
})

test('licenças SQL: migração preserva uso atual, bloqueia WhatsApp e gravação após revogação e é idempotente',async()=>{
 await db.exec('create table employees(id uuid primary key default gen_random_uuid(),subscriber_id uuid)')
 const f=await fixture(), staff=randomUUID(), none=randomUUID()
 await db.query('insert into subscribers(id,name) values($1,$2),($3,$4)',[staff,'Cadastros',none,'Sem módulos'])
 await db.query("insert into app_users(subscriber_id,role) values($1,'subscriber_admin')",[staff])
 const migration=await readFile(new URL('../supabase/migrations/20270101_modulos_assinantes.sql',import.meta.url),'utf8')
 await db.exec(migration)
 const license=async id=>(await db.query('select module_financeiro,module_cadastros from subscribers where id=$1',[id])).rows[0]
 assert.equal((await license(f.sub)).module_financeiro,true)
 assert.deepEqual(await license(staff),{module_financeiro:false,module_cadastros:true})
 assert.deepEqual(await license(none),{module_financeiro:false,module_cadastros:false})
 const binding=randomUUID()
 await db.query("insert into finance_wa_bindings(id,workspace_id,tenant_key,identity,authorized_by) values($1,$2,$3,$4,$5)",[binding,f.workspace,f.tenant,'phone:5511999990000',f.user])
 assert.equal(await rpc('finance_wa_ai_authorized',[binding]),true)
 await rpc('finance_wa_assert_scope',[f.workspace,f.tenant,f.user])
 await db.query('update subscribers set module_financeiro=false where id=$1',[f.sub])
 assert.equal(await rpc('finance_wa_ai_authorized',[binding]),false)
 await assert.rejects(rpc('finance_wa_assert_scope',[f.workspace,f.tenant,f.user]),/access denied/i)
 await assert.rejects(rpc('finance_commit',[f.workspace,f.tenant,0,{},f.user,'test',randomUUID()]),/access denied/i)
 await db.exec(migration)
 assert.equal((await license(f.sub)).module_financeiro,false)
 assert.equal((await db.query('select count(*) as n from finance_workspaces where id=$1',[f.workspace])).rows[0].n,1)
})
