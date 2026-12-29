import test,{before,after} from "node:test"
import assert from "node:assert/strict"
import {readFile} from "node:fs/promises"
import {randomUUID} from "node:crypto"
import {PGlite} from "@electric-sql/pglite"
import {reserveFreshAttempt} from "../lib/financeiro/nfse/retry.ts"
import {registerHooks} from "node:module"
import {existsSync} from "node:fs"
import {fileURLToPath,pathToFileURL} from "node:url"
import {resolve,dirname} from "node:path"
registerHooks({resolve(s,c,next){const local=s.startsWith('.')&&c.parentURL?.startsWith('file:')?resolve(dirname(fileURLToPath(c.parentURL)),s):null;return next(local&&existsSync(local+'.ts')?pathToFileURL(local+'.ts').href:s,c)}})
const {finishFiscalAttempt}=await import('../lib/financeiro/nfse/finish-attempt.ts')
const db=new PGlite(), hash="a".repeat(64)
const rpc=async(name,args)=>(await db.query(`select public.${name}(${args.map((_,i)=>'$'+(i+1)).join(',')}) as result`,args)).rows[0]?.result
before(async()=>{
 await db.exec(`create role anon; create role authenticated; create role service_role;
 create table app_users(id uuid primary key,subscriber_id uuid,client_id uuid,role text,is_active boolean default true);
 create table finance_workspaces(id uuid primary key,tenant_key text,client_id uuid,document text,state jsonb);
 create table finance_audit(request_id uuid,workspace_id uuid,actor_id text,action text,previous_version bigint);`)
 await db.exec(await readFile(new URL('../supabase/migrations/20261224_financeiro_whatsapp.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../supabase/migrations/20261229_nfse_homologacao.sql',import.meta.url),'utf8'))
 await db.exec(await readFile(new URL('../supabase/migrations/20261230_nfse_ambientes.sql',import.meta.url),'utf8'))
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

function finalizerAdapter(){
 return {
  async rpc(name,a){assert.equal(name,'finance_wa_assert_scope');try{await rpc(name,[a.p_workspace,a.p_tenant,a.p_actor]);return {error:null}}catch(e){return {error:{code:e.code}}}},
  from(table){assert.equal(table,'finance_nfse_attempts');return {update(v){const filters={};const chain={eq(k,value){filters[k]=value;return chain},select(k){assert.equal(k,'id');return chain},async maybeSingle(){
   assert.deepEqual(Object.keys(filters).sort(),['id','operation_token','status','tenant_key','workspace_id'])
   const r=await db.query('update finance_nfse_attempts set status=$1,response_xml=$2,access_key=$3,errors=$4::jsonb,operation_token=$5,updated_at=$6 where id=$7 and workspace_id=$8 and tenant_key=$9 and operation_token=$10 and status=$11 returning id',[v.status,v.response_xml,v.access_key,JSON.stringify(v.errors),v.operation_token,v.updated_at,filters.id,filters.workspace_id,filters.tenant_key,filters.operation_token,filters.status]);return {data:r.rows[0]||null,error:null}
  }};return chain}}}
 }
}
test('persistência: recupera autorização alfanumérica com escopo e token, sem criar nova DPS',async()=>{
 const f=await fixture(),a=await reserve(f),key='1'.repeat(45)+'AB1Z8'
 await db.query("update finance_nfse_attempts set status='prepared',request_xml='<DPS/>' where id=$1",[a.id])
 const token=await rpc('finance_nfse_start',[...f.args,a.id,'transmit'])
 await rpc('finance_nfse_finish',[...f.args,a.id,token,'unknown',null,null,['Resposta pendente']])
 const consultationToken=await rpc('finance_nfse_start',[...f.args,a.id,'consult'])
 const scope={p_workspace:f.workspace,p_tenant:f.tenant,p_actor:f.user,p_attempt:a.id,p_token:consultationToken},result={status:'authorized',xml:'<NFSe/>',key,errors:[]},adapter=finalizerAdapter()
 assert.equal(await finishFiscalAttempt(adapter,{...scope,p_token:randomUUID()},result),false)
 assert.equal(await finishFiscalAttempt(adapter,scope,result),true)
 assert.equal(await finishFiscalAttempt(adapter,scope,result),false)
 const saved=(await db.query('select status,access_key,operation_token from finance_nfse_attempts where id=$1',[a.id])).rows[0]
 assert.deepEqual(saved,{status:'authorized',access_key:key,operation_token:null})
 assert.equal((await db.query('select count(*)::int as n from finance_nfse_attempts where workspace_id=$1',[f.workspace])).rows[0].n,1)
 assert.equal((await reserve(f)).id,a.id)
 await assert.rejects(finishFiscalAttempt(adapter,scope,{...result,key:'invalid'}),/Resultado fiscal inválido/)
 await db.query('update app_users set is_active=false where id=$1',[f.user]);await assert.rejects(finishFiscalAttempt(adapter,scope,result),/acesso à empresa/)
})

const prodDoc=(key,number,series,date='2026-12-18',extras={})=>({externalKey:key,kind:'nfse',environment:'producao',issuer:{document:'11222333000181'},dpsNumber:String(number),dpsSeries:series,issuedAt:date,issuedTime:date+'T12:00:00-03:00',...extras})
async function productionFixture(){
 const f=await fixture()
 const docs=[prodDoc('old',90,'00001','2026-11-01'),prodDoc('latest',27,'00023'),prodDoc('earlier',29,'23','2026-12-17'),prodDoc('foreign',999,'9','2026-12-29',{issuer:{document:'33000167000101'}}),prodDoc('test',999,'9','2026-12-30',{environment:'homologacao'})]
 await db.query('update finance_workspaces set state=$1 where id=$2',[{importedInvoices:docs},f.workspace])
 const config={environment:'producao',series:'23',municipalCode:'3550308',productionReferenceKey:'latest'}
 await rpc('finance_nfse_save_v2',[...f.args,config,1,null,null,false])
 return {...f,productionConfig:config,docs}
}
const reserveEnvironment=(f,environment,source='source-1',request=randomUUID())=>rpc('finance_nfse_reserve_v2',[...f.args,request,'draft',source,hash,{},environment])
test('ambientes SQL: referência pela emissão mais recente; mesma série e sequência sem retrocesso',async()=>{
 const f=await productionFixture()
 assert.deepEqual(await rpc('finance_nfse_production_reference',f.args),{key:'latest',series:'23',nextNumber:30})
 const first=await reserveEnvironment(f,'producao');assert.equal(first.dps_number,30);assert.equal(first.series,'23');assert.equal(first.environment,'producao')
 assert.equal((await reserveEnvironment(f,'producao','different')).dps_number,31)
 await rpc('finance_nfse_save_v2',[...f.args,f.productionConfig,1,null,null,false])
 assert.equal((await reserveEnvironment(f,'producao','third')).dps_number,32)
 assert.equal((await db.query('select certificate_cipher from finance_nfse_settings where workspace_id=$1',[f.workspace])).rows[0].certificate_cipher,'test-encrypted')
 const test=await reserveEnvironment(f,'homologacao');assert.equal(test.dps_number,1)
 assert.equal((await reserveEnvironment(f,'producao')).id,first.id)
 await assert.rejects(rpc('finance_nfse_save_v2',[...f.args,{...f.productionConfig,series:'1'},1,null,null,false]),/referência/)
 const newer=prodDoc('new-import',40,'23','2026-12-20')
 await db.query('update finance_workspaces set state=$1 where id=$2',[{importedInvoices:[...f.docs,newer]},f.workspace])
 await assert.rejects(reserveEnvironment(f,'producao','new'),/referência/)
 await rpc('finance_nfse_save_v2',[...f.args,{...f.productionConfig,productionReferenceKey:'new-import'},1,null,null,false])
 assert.equal((await reserveEnvironment(f,'producao','new')).dps_number,41)
})
test('ambientes SQL: identificador igual pode existir nos dois ambientes, sem deduplicar fontes entre eles',async()=>{
 const f=await fixture(),doc=prodDoc('base',1,'1')
 await db.query('update finance_workspaces set state=$1 where id=$2',[{importedInvoices:[doc]},f.workspace])
 await rpc('finance_nfse_save_v2',[...f.args,{...f.config,environment:'producao',productionReferenceKey:'base'},1,null,null,false])
 const p=await reserveEnvironment(f,'producao')
 await rpc('finance_nfse_save_v2',[...f.args,f.config,2,null,null,false])
 const h=await reserveEnvironment(f,'homologacao')
 assert.equal(h.dps_id,p.dps_id);assert.notEqual(h.id,p.id)
 await db.query("update finance_nfse_attempts set status='authorized' where id=$1",[p.id])
 assert.equal((await reserveEnvironment(f,'homologacao')).id,h.id)
 const denied=await fixture()
 await assert.rejects(rpc('finance_nfse_reserve_v2',[f.workspace,f.tenant,denied.user,randomUUID(),'draft','x',hash,{},'producao']),/denied/)
 const rights=(await db.query("select has_table_privilege('authenticated','finance_nfse_profiles','select') as allowed")).rows[0];assert.equal(rights.allowed,false)
})
test('ambientes SQL: produção exige confirmação própria e não admite retransmissão nem número recém-importado',async()=>{
 const f=await productionFixture(),a=await reserveEnvironment(f,'producao')
 await db.query("update finance_nfse_attempts set status='prepared',request_xml='<DPS><tpAmb>1</tpAmb></DPS>' where id=$1",[a.id])
 await assert.rejects(rpc('finance_nfse_start_v2',[...f.args,a.id,'transmit','producao','EMITIR EM HOMOLOGACAO']),/Confirmação/)
 await assert.rejects(rpc('finance_nfse_start_v2',[...f.args,a.id,'transmit','homologacao','EMITIR EM HOMOLOGACAO']),/Ambiente/)
 await rpc('finance_nfse_start_v2',[...f.args,a.id,'transmit','producao','EMITIR EM PRODUCAO'])
 await assert.rejects(rpc('finance_nfse_start_v2',[...f.args,a.id,'transmit','producao','EMITIR EM PRODUCAO']),/já iniciada/)
 await db.query("update finance_nfse_attempts set status='unknown' where id=$1",[a.id])
 await rpc('finance_nfse_start_v2',[...f.args,a.id,'consult','producao',''])
 const b=await reserveEnvironment(f,'producao','another')
 await db.query("update finance_nfse_attempts set status='prepared',request_xml='<DPS><tpAmb>1</tpAmb></DPS>' where id=$1",[b.id])
 await db.query('update finance_workspaces set state=$1 where id=$2',[{importedInvoices:[...f.docs,prodDoc('external-new',b.dps_number,'23','2026-12-21')]},f.workspace])
 await assert.rejects(rpc('finance_nfse_start_v2',[...f.args,b.id,'transmit','producao','EMITIR EM PRODUCAO']),/numeração/)
})
