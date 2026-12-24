import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath,pathToFileURL } from "node:url"
import { resolve,dirname } from "node:path"
import { createHmac } from "node:crypto"
const root=fileURLToPath(new URL("../",import.meta.url))
registerHooks({ resolve(s,c,next) {
  if(s==="server-only") return {url:"data:text/javascript,export{}",shortCircuit:true}
  if(s==="@/lib/supabase-server") return {url:"data:text/javascript,export const getSupabaseServerClient=()=>globalThis.__authDb",shortCircuit:true}
  if(s==="next/headers") return {url:"data:text/javascript,export const cookies=async()=>({get:n=>globalThis.__authCookies?.[n]?{value:globalThis.__authCookies[n]}:undefined})",shortCircuit:true}
  const local=s.startsWith("@/")?resolve(root,s.slice(2)):s.startsWith(".")&&c.parentURL?.startsWith("file:")?resolve(dirname(fileURLToPath(c.parentURL)),s):null
  if(local&&existsSync(local+".ts")) return next(pathToFileURL(local+".ts").href,c)
  return next(s==="next/server"?"next/server.js":s,c)
} })
const wa=await import("../lib/financeiro/whatsapp.ts")
const mfa=await import("../lib/auth-mfa-crypto.ts")
const sessions=await import("../lib/auth-session.ts")
const {hashPassword}=await import("../lib/auth-crypto.ts")
const {POST:login}=await import("../app/api/auth/login/route.ts")
const {POST:finish}=await import("../app/api/auth/mfa/route.ts")
const {GET:verifyWebhook,POST:postWebhook}=await import("../app/api/whatsapp/webhook/route.ts")
process.env.APP_SESSION_SECRET="local-test-key-not-used-in-production"

function db(users=[],devices=[],rpc=async()=>({data:null,error:null})) {
  return {rpc,from(table){let values,action="select", filters=[];const rows=table==="app_users"?users:table==="auth_trusted_devices"?devices:[];const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>r[k]===v);return q},gt(k,v){filters.push(r=>r[k]>v);return q},lt(k,v){filters.push(r=>r[k]<v);return q},order(){return q},update(v){values=v;action="update";return q},maybeSingle(){return run(true)},single(){return run(true)},then(a,b){return run(false).then(a,b)}};async function run(single){const found=rows.filter(r=>filters.every(f=>f(r)));if(action==="update")found.forEach(r=>Object.assign(r,values));return {data:single?found[0]||null:found,error:null}}return q}}
}
const password=hashPassword("example-password")
const user=()=>({id:"11111111-1111-4111-8111-111111111111",email:"test@example.com",full_name:"Teste",role:"subscriber_admin",subscriber_id:"22222222-2222-4222-8222-222222222222",client_id:null,is_active:true,finance_only:true,auth_version:0,totp_enabled_at:null,password_hash:password.hash,password_salt:password.salt})
const loginRequest=()=>new Request("https://www.palsys.com.br/api/auth/login",{method:"POST",headers:{Origin:"https://www.palsys.com.br","Content-Type":"application/json"},body:JSON.stringify({email:"test@example.com",password:"example-password"})})

test("WhatsApp valida assinatura, número central e identidade BSUID; código não é salvo como pedido",()=>{
  const challenge=wa.newWhatsappChallenge()
  const body={object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{metadata:{phone_number_id:"central",display_phone_number:wa.CENTRAL_WHATSAPP},contacts:[{user_id:"BS.123",profile:{name:"Teste"}}],messages:[{id:"m1",from_user_id:"BS.123",type:"text",text:{body:"PALSYS "+challenge.code}}]}}]}]}
  const raw=JSON.stringify(body),signature="sha256="+createHmac("sha256","secret").update(raw).digest("hex")
  assert.equal(wa.validMetaSignature(raw,signature,"secret"),true)
  assert.equal(wa.validMetaSignature(raw+" ",signature,"secret"),false)
  assert.equal(wa.validMetaSignature(raw,null,"secret"),false)
  const [message]=wa.incomingWhatsappMessages(raw,"central")
  assert.equal(message.identity,"bsuid:BS.123");assert.equal(message.phone,"");assert.equal(message.hash,challenge.hash);assert.equal(message.text,"")
  assert.deepEqual(wa.incomingWhatsappMessages(raw,"other"),[])
  body.entry[0].changes[0].value.metadata.display_phone_number="5511999999999"
  assert.deepEqual(wa.incomingWhatsappMessages(JSON.stringify(body),"central"),[])
})

test("resposta usa recipient para BSUID; webhook nega token Unicode inválido e assinatura ausente",async()=>{
  Object.assign(process.env,{WHATSAPP_PHONE_NUMBER_ID:"123",WHATSAPP_ACCESS_TOKEN:"test",WHATSAPP_APP_SECRET:"secret",WHATSAPP_VERIFY_TOKEN:"test",WHATSAPP_GRAPH_VERSION:"v25.0"})
  let sent
  await wa.sendWhatsappText("bsuid:BS.123","Teste",async(url,options)=>{sent=JSON.parse(options.body);return new Response("{}",{status:200})})
  assert.equal(sent.recipient,"BS.123");assert.equal(sent.to,undefined)
  const invalid=new Request("https://www.palsys.com.br/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=éééé")
  assert.equal((await verifyWebhook(invalid)).status,403)
  assert.equal((await postWebhook(new Request("https://www.palsys.com.br/api/whatsapp/webhook",{method:"POST",body:"{}"}))).status,403)
})

test("autenticador usa segredo cifrado associado ao usuário e janela TOTP limitada",()=>{
  const item=mfa.newTotp("test@example.com"),encrypted=mfa.encryptTotp(item.secret,"user-a")
  assert.ok(!encrypted.includes(item.secret));assert.equal(mfa.decryptTotp(encrypted,"user-a"),item.secret)
  assert.throws(()=>mfa.decryptTotp(encrypted,"user-b"))
  const now=1900000000000,code=mfa.totp(item.secret).generate({timestamp:now})
  assert.equal(mfa.verifiedTotpCounter(item.secret,code,now),Math.floor(now/30000))
  assert.equal(mfa.verifiedTotpCounter(item.secret,code,now+90000),null)
  assert.equal(mfa.verifiedTotpCounter(item.secret,"invalid",now),null)
  assert.equal(new Set(mfa.recoveryCodes()).size,8)
})

test("senha correta não libera sessão financeira antes do autenticador",async()=>{
  const u=user();globalThis.__authCookies={};let setup
  globalThis.__authDb=db([u],[],async(name,args)=>{setup=args;return {data:null,error:null}})
  const response=await login(loginRequest()),body=await response.json()
  assert.equal(body.mfaRequired,true);assert.equal(body.redirectTo,"/acesso/verificar")
  assert.ok(response.cookies.get("palsys_mfa")?.value)
  assert.equal(response.cookies.get("palsys_session")?.value,"")
  assert.match(setup.p_token_hash,/^[a-f0-9]{64}$/);assert.match(setup.p_setup,/^v1\./)
})

test("dispositivo confiável dispensa código apenas para dono, prazo e versão válidos",async()=>{
  const u={...user(),totp_enabled_at:new Date().toISOString()},token=mfa.opaqueToken()
  const device={id:"33333333-3333-4333-8333-333333333333",user_id:u.id,token_hash:mfa.authTokenHash(token),auth_version:0,revoked_at:null,expires_at:new Date(Date.now()+86400000).toISOString()}
  globalThis.__authCookies={palsys_device:token};globalThis.__authDb=db([u],[device])
  const good=await login(loginRequest());assert.equal((await good.json()).mfaRequired,undefined)
  const session=sessions.decodeSession(good.cookies.get("palsys_session").value);assert.equal(session.mfaVerified,true);assert.equal(session.trustedDeviceId,device.id)
  device.expires_at=new Date(Date.now()-1000).toISOString()
  assert.equal((await (await login(loginRequest())).json()).mfaRequired,true)
  device.expires_at=new Date(Date.now()+86400000).toISOString();device.user_id="other-user"
  assert.equal((await (await login(loginRequest())).json()).mfaRequired,true)
})

test("sessão antiga ou sem segundo fator não acessa Financeiro; sessão financeira não acessa módulos gerais",async()=>{
  const u={...user(),totp_enabled_at:new Date().toISOString()};globalThis.__authDb=db([u])
  const session={userId:u.id,email:u.email,role:u.role,subscriberId:u.subscriber_id,clientId:null,displayName:u.full_name,authVersion:0,expiresAt:Date.now()+100000}
  globalThis.__authCookies={palsys_session:sessions.encodeSession(session)}
  assert.equal(await sessions.getCurrentSession({allowFinanceOnly:true}),null)
  globalThis.__authCookies.palsys_session=sessions.encodeSession({...session,mfaVerified:true})
  assert.equal(await sessions.getCurrentSession(),null)
  assert.equal((await sessions.getCurrentSession({allowFinanceOnly:true})).financeOnly,true)
  u.auth_version=1
  assert.equal(await sessions.getCurrentSession({allowFinanceOnly:true}),null)
})

test("confiança de 30 dias só nasce após código válido; recuperação aparece uma única vez no cadastro",async()=>{
  const u=user(),secret=mfa.newTotp(u.email).secret, pending=mfa.opaqueToken();let finishArgs
  globalThis.__authCookies={palsys_mfa:pending}
  globalThis.__authDb=db([u],[],async(name,args)=>{
    if(name==="auth_mfa_attempt")return {data:{user_id:u.id,secret:mfa.encryptTotp(secret,u.id),setup:true},error:null}
    finishArgs=args;return {data:{user_id:u.id,device_id:"33333333-3333-4333-8333-333333333333"},error:null}
  })
  const request=code=>new Request("https://www.palsys.com.br/api/auth/mfa",{method:"POST",headers:{Origin:"https://www.palsys.com.br","Content-Type":"application/json"},body:JSON.stringify({code,remember:true})})
  assert.equal((await finish(request("invalid"))).status,400);assert.equal(finishArgs,undefined)
  const response=await finish(request(mfa.totp(secret).generate())),result=await response.json()
  assert.equal(response.status,200);assert.equal(result.recoveryCodes.length,8)
  const device=response.cookies.get("palsys_device")
  assert.equal(device.maxAge,2592000);assert.equal(finishArgs.p_device_hash,mfa.authTokenHash(device.value))
  assert.deepEqual(finishArgs.p_recovery_codes,result.recoveryCodes.map(mfa.recoveryHash))
  assert.equal(response.cookies.get("palsys_mfa").value,"")
})
