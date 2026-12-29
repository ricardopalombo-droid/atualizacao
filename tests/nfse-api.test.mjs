import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { resolve, dirname } from "node:path"
const root=resolve(dirname(fileURLToPath(import.meta.url)),"..")
const mock=code=>({url:"data:text/javascript,"+encodeURIComponent(code),shortCircuit:true})
registerHooks({resolve(s,c,next){
 if(s==="next/server")return next("next/server.js",c)
 if(s==="@/lib/auth-session")return mock("export async function getCurrentSession(){return globalThis.nfseApiSession}")
 if(s==="@/lib/financeiro/nfse/repository")return mock(`
 const run=(name,args)=>{globalThis.nfseApiCalls.push({name,args});if(globalThis.nfseApiFail)throw new Error('private-credential-must-not-leak');return {ok:true}}
 export const nfseStatus=(...a)=>run('status',a), saveNfseSettings=(...a)=>run('save',a), prepareNfse=(...a)=>run('prepare',a), executeNfse=(...a)=>run('execute',a), nfseXml=(...a)=>run('xml',a), changeTestHistory=(...a)=>run('history',a);`)
 const local=s.startsWith("@/")?resolve(root,s.slice(2)):s.startsWith(".")&&c.parentURL?.startsWith("file:")?resolve(dirname(fileURLToPath(c.parentURL)),s):null
 return next(local&&existsSync(local+".ts")?pathToFileURL(local+".ts").href:s,c)
}})
const route=await import('../app/api/financeiro/nfse/route.ts')
const workspaceId='11111111-1111-4111-8111-111111111111',attemptId='22222222-2222-4222-8222-222222222222',url='https://www.palsys.com.br/api/financeiro/nfse'
const request=(body,origin='https://www.palsys.com.br')=>new Request(url,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(body)})
test('API fiscal exige sessão e mesma origem antes de qualquer operação',async()=>{
 globalThis.nfseApiSession=null;globalThis.nfseApiCalls=[]
 assert.equal((await route.GET(new Request(url+'?empresa='+workspaceId))).status,401)
 assert.equal((await route.POST(request({}))).status,401)
 globalThis.nfseApiSession={userId:'test'}
 assert.equal((await route.POST(request({},'https://foreign.invalid'))).status,403)
 assert.equal(globalThis.nfseApiCalls.length,0)
})
test('API fiscal exige confirmação específica de cada ambiente',async()=>{
 globalThis.nfseApiCalls=[]
 assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId,environment:'producao',confirmation:'EMITIR EM HOMOLOGACAO'}))).status,400)
 assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId}))).status,400)
 assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId,confirmation:'sim'}))).status,400)
 assert.equal(globalThis.nfseApiCalls.length,0)
 assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId,confirmation:'EMITIR EM HOMOLOGACAO'}))).status,200)
 assert.equal(globalThis.nfseApiCalls[0].name,'execute')
})
test('API fiscal limita upload e não expõe mensagens internas ou credenciais',async()=>{
 const big=request({data:'x'.repeat(400001)});assert.equal((await route.POST(big)).status,413)
 globalThis.nfseApiFail=true
 const failed=await route.GET(new Request(url+'?empresa='+workspaceId));assert.equal(failed.status,503);assert.equal((await failed.text()).includes('private-credential'),false)
 globalThis.nfseApiFail=false
 const status=await route.GET(new Request(url+'?empresa='+workspaceId));assert.equal(status.headers.get('cache-control'),'private, no-store')
 assert.equal((await route.POST(request({workspaceId,action:'settings',config:{},nextNumber:'1',certificate:{base64:'not-a-certificate',password:'test'}}))).status,400)
})
test('API fiscal preserva a opção explícita de não enviar IM ao salvar',async()=>{
 globalThis.nfseApiCalls=[]
 const response=await route.POST(request({workspaceId,action:'settings',config:{sendMunicipalRegistration:false},nextNumber:'5',removeCertificate:false}))
 assert.equal(response.status,200);assert.equal(globalThis.nfseApiCalls[0].name,'save');assert.equal(globalThis.nfseApiCalls[0].args[2].sendMunicipalRegistration,false)
})
test('limpeza fiscal exige comando explícito, mesma origem e sessão, sem transmissão',async()=>{
 globalThis.nfseApiCalls=[]
 assert.equal((await route.POST(request({workspaceId,action:'test-history',mode:'archive'}))).status,400)
 assert.equal((await route.POST(request({workspaceId,action:'test-history',mode:'archive',confirmation:'HISTORICO DE HOMOLOGACAO'}))).status,200)
 assert.deepEqual(globalThis.nfseApiCalls.map(c=>c.name),['history']);assert.equal(globalThis.nfseApiCalls[0].args[2],'archive')
 assert.equal((await route.POST(request({workspaceId,action:'test-history',mode:'restore',confirmation:'HISTORICO DE HOMOLOGACAO'},'https://foreign.invalid'))).status,403)
})

 test('API encaminha ambiente de produção sem iniciar envio pela consulta de status',async()=>{
  globalThis.nfseApiCalls=[]
  assert.equal((await route.GET(new Request(url+'?empresa='+workspaceId+'&environment=producao'))).status,200)
  assert.equal(globalThis.nfseApiCalls[0].name,'status');assert.equal(globalThis.nfseApiCalls[0].args[2],'producao')
  assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId,environment:'producao',confirmation:'EMITIR EM PRODUCAO'}))).status,200)
  assert.deepEqual(globalThis.nfseApiCalls[1].args.slice(3),['transmit','producao','EMITIR EM PRODUCAO'])
  assert.equal((await route.POST(request({workspaceId,action:'transmit',attemptId,environment:'homologacao',confirmation:'EMITIR EM PRODUCAO'}))).status,400)
 })
