import test,{before,after} from "node:test"
import assert from "node:assert/strict"
import {readFile} from "node:fs/promises"
import {randomUUID} from "node:crypto"
import {PGlite} from "@electric-sql/pglite"
import {reserveFreshAttempt} from "../lib/financeiro/nfse/retry.ts"
const db=new PGlite(), hash="a".repeat(64)
const rpc=async(name,args)=>(await db.query(`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args)).rows[0]?.result
before(async()=>{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table app_users(id uuid primary key,subscriber_id uuid,client_id uuid,role text,is_active boolean default true);
 create table finance_workspaces(id uuid primary key,tenant_key text,client_id uuid,document text,state jsonb);
 create table finance_audit(request_id uuid,workspace_id uuid,actor_id text,action text,previous_version bigint);`)
 await db.exec(await readFile(new URL('../supabase/migrations/20261224_financeiro_whatsapp.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../supabase/migrations/20261229_nfse_homologacao.sql',import.meta.url),'utf8'))
})
after(()=>db.close())
async function fixture(){
 const workspace=randomUUID(),user=randomUUID(),subscriber=randomUUID(),tenant='subscriber:'+subscriber
 await db.query("insert into app_users(id,subscriber_id,role) values($1,$2,'subscriber_admin')",[user,subscriber])
 await db.query("insert into finance_workspaces(id,tenant_key,document) values($1,$2,'11222333000181')",[workspace,tenant])
 const args=[workspace,tenant,user], config={environment:'homologacao',series:'1',municipalCode:'3550308'}
 await rpc('finance_nfse_save',[...args,config,1,'test-encrypted',{},false])
 return {args,config,workspace,user,tenant}
}
const reserve=(f,source='source-1',digest=hash,request=randomUUID())=>rpc('finance_nfse_reserve',[...f.args,request,'draft',source,digest,{}])
test('SQL: contador atômico, pedido idempotente e numeração sem retrocesso',async()=>{
 const f=await fixture(),request=randomUUID(),a=await reserve(f,'source-1',hash,request),again=await reserve(f,'source-1',hash,request)
 assert.equal(a.id,again.id);assert.equal(a.dps_id,'DPS355030821122233300018100001000000000000001')
 const concurrent=await Promise.all([reserve(f,'source-2'),reserve(f,'source-3')]);assert.deepEqual(concurrent.map(a=>a.dps_number).sort(),[2,3])
 await assert.rejects(rpc('finance_nfse_save',[...f.args,f.config,1,null,null,false]),/próximo número/)
 assert.equal((await db.query('select next_number from finance_nfse_settings where workspace_id=$1',[f.workspace])).rows[0].next_number,4)
 await assert.rejects(rpc('finance_nfse_save',[...f.args,{...f.config,environment:'producao'},4,null,null,false]),/Invalid homologation/)
})
test('SQL: só um envio; resultado incerto permite consulta, bloqueia nova DPS e protege resultado tardio',async()=>{
 const f=await fixture(),a=await reserve(f)
 await db.query("update finance_nfse_attempts set status='prepared',request_xml='<DPS/>' where id=$1",[a.id])
 const token=await rpc('finance_nfse_start',[...f.args,a.id,'transmit'])
 await assert.rejects(rpc('finance_nfse_start',[...f.args,a.id,'transmit']),/já iniciada/)
 assert.equal(await rpc('finance_nfse_finish',[...f.args,a.id,randomUUID(),'authorized','xml','1'.repeat(50),[]]),false)
 assert.equal(await rpc('finance_nfse_finish',[...f.args,a.id,token,'unknown',null,null,['Timeout']]),true)
 assert.equal((await reserve(f,'source-1','b'.repeat(64))).id,a.id)
 await assert.rejects(rpc('finance_nfse_start',[...f.args,a.id,'transmit']),/já iniciada/)
 const consult=await rpc('finance_nfse_start',[...f.args,a.id,'consult'])
 assert.equal(await rpc('finance_nfse_finish',[...f.args,a.id,token,'rejected',null,null,[]]),false)
 assert.equal(await rpc('finance_nfse_finish',[...f.args,a.id,consult,'authorized','xml','1'.repeat(50),[]]),true)
 assert.equal((await reserve(f)).id,a.id)
 await assert.rejects(rpc('finance_nfse_start',[...f.args,a.id,'consult']),/já iniciada/)
})
test('SQL: certificado só no servidor, acesso negado a outro assinante e usuários inativos',async()=>{
 const f=await fixture(),other=await fixture()
 await assert.rejects(rpc('finance_nfse_reserve',[f.workspace,f.tenant,other.user,randomUUID(),'draft','x',hash,{}]),/denied/)
 await db.query('update app_users set is_active=false where id=$1',[f.user]);await assert.rejects(reserve(f),/denied/)
 const result=(await db.query("select has_table_privilege('anon','finance_nfse_settings','select') a, has_table_privilege('authenticated','finance_nfse_settings','select') b, has_function_privilege('anon','finance_nfse_save(uuid,text,text,jsonb,bigint,text,jsonb,boolean)','execute') c, relrowsecurity from pg_class where relname='finance_nfse_settings'")).rows[0]
 assert.deepEqual(result,{a:false,b:false,c:false,relrowsecurity:true})
})
test('SQL: nova tentativa de rejeição usa outro número, guarda o erro e não libera envio duplicado',async()=>{
 const f=await fixture(),first=await reserve(f)
 await db.query("update finance_nfse_attempts set status='prepared',request_xml='<DPS/>' where id=$1",[first.id])
 const token=await rpc('finance_nfse_start',[...f.args,first.id,'transmit'])
 await rpc('finance_nfse_finish',[...f.args,first.id,token,'rejected',null,null,['E0008']])
 const request=randomUUID()
 const fresh=await reserveFreshAttempt(request,()=>reserve(f,'source-1',hash,request),id=>db.query("update finance_nfse_attempts set status='superseded' where id=$1 and workspace_id=$2 and tenant_key=$3 and status='rejected'",[id,f.workspace,f.tenant]))
 assert.notEqual(fresh.id,first.id);assert.equal(fresh.dps_number,2);assert.equal(fresh.status,'preparing')
 const old=(await db.query('select status,errors from finance_nfse_attempts where id=$1',[first.id])).rows[0]
 assert.deepEqual(old,{status:'superseded',errors:['E0008']})
 assert.equal((await reserve(f,'source-1',hash,request)).id,fresh.id)
 assert.equal((await reserve(f,'source-1',hash,first.request_id)).id,first.id)
 await assert.rejects(rpc('finance_nfse_start',[...f.args,first.id,'transmit']),/já iniciada/)
 await assert.rejects(rpc('finance_nfse_start',[...f.args,fresh.id,'transmit']),/já iniciada/)
})
