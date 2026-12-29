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
const {GET:datafyHealth,POST:datafyWebhook}=await import("../app/api/whatsapp/datafy/route.ts")
process.env.APP_SESSION_SECRET="local-test-key-not-used-in-production"

function db(users=[],devices=[],rpc=async()=>({data:null,error:null}), licenses=users.map(u=>({id:u.subscriber_id,module_financeiro:true,module_cadastros:false}))) {
  return {rpc,from(table){let values,action="select", filters=[];const rows=table==="app_users"?users:table==="auth_trusted_devices"?devices:table==="subscribers"?licenses:[];const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},is(k,v){filters.push(r=>r[k]===v);return q},gt(k,v){filters.push(r=>r[k]>v);return q},lt(k,v){filters.push(r=>r[k]<v);return q},order(){return q},update(v){values=v;action="update";return q},maybeSingle(){return run(true)},single(){return run(true)},then(a,b){return run(false).then(a,b)}};async function run(single){const found=rows.filter(r=>filters.every(f=>f(r)));if(action==="update")found.forEach(r=>Object.assign(r,values));return {data:single?found[0]||null:found,error:null}}return q}}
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
  Object.assign(process.env,{WHATSAPP_ENABLED:"true",WHATSAPP_MODE:"production",WHATSAPP_PHONE_NUMBER_ID:"123",WHATSAPP_ACCESS_TOKEN:"test",WHATSAPP_APP_SECRET:"secret",WHATSAPP_VERIFY_TOKEN:"test",WHATSAPP_GRAPH_VERSION:"v25.0"})
  let sent
  await wa.sendWhatsappText("bsuid:BS.123","Teste",async(url,options)=>{sent=JSON.parse(options.body);return Response.json({messages:[{id:"wamid.test"}]})})
  assert.equal(sent.recipient,"BS.123");assert.equal(sent.to,undefined)
  const invalid=new Request("https://www.palsys.com.br/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=éééé")
  assert.equal((await verifyWebhook(invalid)).status,403)
  assert.equal((await postWebhook(new Request("https://www.palsys.com.br/api/whatsapp/webhook",{method:"POST",body:"{}"}))).status,403)
})

async function whatsappEnvironment(overrides, run) {
  const values={WHATSAPP_ENABLED:"false",WHATSAPP_MODE:"production",WHATSAPP_TEST_PHONE_NUMBER:"",WHATSAPP_PHONE_NUMBER_ID:"123",WHATSAPP_ACCESS_TOKEN:"secret-access-token",WHATSAPP_APP_SECRET:"secret",WHATSAPP_VERIFY_TOKEN:"verify",WHATSAPP_GRAPH_VERSION:"v25.0",...overrides}
  const previous=Object.fromEntries(Object.keys(values).map(key=>[key,process.env[key]]))
  Object.assign(process.env,values)
  try { return await run() } finally { for(const [key,value] of Object.entries(previous)) { if(value===undefined) delete process.env[key]; else process.env[key]=value } }
}
const webhookBody=(phone,statuses,messages)=>JSON.stringify({object:"whatsapp_business_account",entry:[{changes:[{field:"messages",value:{metadata:{phone_number_id:"123",display_phone_number:phone},statuses,messages}}]}]})
const signedWhatsappRequest=raw=>new Request("https://www.palsys.com.br/api/whatsapp/webhook",{method:"POST",headers:{"x-hub-signature-256":"sha256="+createHmac("sha256","secret").update(raw).digest("hex")},body:raw})

test("credenciais não ativam atendimento; modo de teste nunca libera vínculos ou envio",async()=>{
  await whatsappEnvironment({},async()=>{
    assert.equal(wa.whatsappConfiguration().configured,true)
    assert.equal(wa.whatsappConfiguration().ready,false)
    let sent=false
    await assert.rejects(wa.sendWhatsappText("phone:5512997952482","Teste",async()=>{sent=true}),/não configurado/)
    assert.equal(sent,false)
    const raw=webhookBody(wa.CENTRAL_WHATSAPP,undefined,[{id:"incoming",from:"5512997952482",type:"text",text:{body:"Teste"}}])
    assert.equal((await postWebhook(signedWhatsappRequest(raw))).status,503)
    process.env.WHATSAPP_ENABLED="true"
    assert.equal(wa.whatsappConfiguration().ready,true)
    process.env.WHATSAPP_MODE="test"
    assert.equal(wa.whatsappConfiguration().configured,false)
    process.env.WHATSAPP_TEST_PHONE_NUMBER="15556458253"
    assert.equal(wa.whatsappConfiguration().configured,true)
    assert.equal(wa.whatsappConfiguration().ready,false)
    assert.match(wa.newWhatsappChallenge().url,/wa.me\/5512997952482\?/)
  })
})

test("teste assinado recebe mensagens sem acessar banco, salvar pedidos ou responder",async()=>{
  await whatsappEnvironment({WHATSAPP_MODE:"test",WHATSAPP_TEST_PHONE_NUMBER:"15556458253"},async()=>{
    const previousDb=globalThis.__authDb, oldInfo=console.info, logs=[]
    globalThis.__authDb={rpc(){throw new Error("Teste não pode acessar o banco")},from(){throw new Error("Teste não pode acessar o banco")}}
    console.info=(...args)=>logs.push(args)
    try {
      const raw=webhookBody("15556458253",undefined,[{id:"test-incoming",from:"5512997952482",type:"text",text:{body:"Conteúdo privado"}}])
      assert.equal((await postWebhook(signedWhatsappRequest(raw))).status,200)
      assert.equal(logs[0][1].count,1)
      assert.doesNotMatch(JSON.stringify(logs),/Conteúdo privado|5512997952482|secret-access-token/)
      assert.deepEqual(wa.incomingWhatsappMessages(raw,"123"),[])
      assert.equal(wa.incomingWhatsappMessages(raw,"123","15556458253").length,1)
      logs.length=0
      assert.equal((await postWebhook(signedWhatsappRequest(raw.replace('15556458253','15550000000')))).status,200)
      assert.equal(logs.length,0)
      assert.equal((await postWebhook(new Request("https://www.palsys.com.br/api/whatsapp/webhook",{method:"POST",body:raw}))).status,403)
    } finally { globalThis.__authDb=previousDb; console.info=oldInfo }
  })
})

test("falha assíncrona 130497 é diagnosticada sem expor payload ou disparar reenvios",async()=>{
  await whatsappEnvironment({},async()=>{
    const raw=webhookBody(wa.CENTRAL_WHATSAPP,[{id:"private-id",recipient_id:"5512997952482",status:"failed",errors:[{code:130497,message:"secret-access-token"}]}])
    assert.deepEqual(wa.incomingWhatsappStatuses(raw,"123"),[{status:"failed",errorCodes:[130497]}])
    assert.deepEqual(wa.incomingWhatsappStatuses(raw,"other"),[])
    const oldError=console.error,logs=[],previousDb=globalThis.__authDb
    console.error=(...args)=>logs.push(args)
    globalThis.__authDb={rpc(){throw new Error("Status não pode disparar caixa de saída")}}
    try {
      assert.equal((await postWebhook(signedWhatsappRequest(raw))).status,200)
      assert.equal(logs[0][1].errorCodes[0],130497)
      assert.match(logs[0][1].hint,/país/)
      assert.doesNotMatch(JSON.stringify(logs),/private-id|5512997952482|secret-access-token/)
    } finally { console.error=oldError;globalThis.__authDb=previousDb }
  })
})

test("envio distingue aceitação, falha Meta e resposta incompleta sem registrar dados sensíveis",async()=>{
  await whatsappEnvironment({WHATSAPP_ENABLED:"true"},async()=>{
    assert.equal(await wa.sendWhatsappText("phone:5512997952482","Teste",async()=>Response.json({messages:[{id:"wamid.accepted"}]})),"wamid.accepted")
    await assert.rejects(wa.sendWhatsappText("phone:5512997952482","Teste",async()=>Response.json({error:{code:130497,message:"secret-access-token"}},{status:400})),error=>error instanceof wa.WhatsappSendError&&error.code===130497&&!error.message.includes("secret-access-token"))
    await assert.rejects(wa.sendWhatsappText("phone:5512997952482","Teste",async()=>Response.json({})),wa.WhatsappSendError)
    await assert.rejects(wa.sendWhatsappText("phone:5512997952482","Teste",async()=>new Response("not-json",{status:502})),wa.WhatsappSendError)
  })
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
  assert.equal(await sessions.getCurrentSession({requiredModule:"cadastros"}),null)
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


async function datafyEnvironment(overrides, run) {
  const values={WHATSAPP_PROVIDER:"datafy",DATAFY_PHONE_NUMBER_ID:"123",DATAFY_WABA_ID:"456",DATAFY_ACCESS_TOKEN:"datafy-token-test",DATAFY_WEBHOOK_SECRET:"whsec_test",...overrides}
  const previous=Object.fromEntries(Object.keys(values).map(key=>[key,process.env[key]]))
  Object.assign(process.env,values)
  try { return await whatsappEnvironment({WHATSAPP_ENABLED:"true"},run) } finally { for(const [key,value] of Object.entries(previous)) { if(value===undefined) delete process.env[key]; else process.env[key]=value } }
}
const datafyRequest=(raw,timestamp=String(Math.floor(Date.now()/1000)),secret="whsec_test")=>new Request("https://www.palsys.com.br/api/whatsapp/datafy",{method:"POST",headers:{"x-datafy-timestamp":timestamp,"x-datafy-signature-256":"sha256="+createHmac("sha256",secret).update(`${timestamp}.${raw}`).digest("hex")},body:raw})
const datafyBody=(changes=[])=>JSON.stringify({object:"whatsapp_business_account",entry:[{id:"456",changes}]})

test("Datafy valida timestamp assinado, corpo original e expiração de cinco minutos",()=>{
  const now=1900000000000,ts=String(now/1000),raw=datafyBody(),sig="sha256="+createHmac("sha256","secret").update(`${ts}.${raw}`).digest("hex")
  assert.equal(wa.validDatafySignature(raw,sig,ts,"secret",now),true)
  for(const bad of [null,"","NaN","1e9",ts+"junk"]) assert.equal(wa.validDatafySignature(raw,sig,bad,"secret",now),false)
  assert.equal(wa.validDatafySignature(raw,sig,ts,"secret",now+301000),false)
  assert.equal(wa.validDatafySignature(raw,sig,ts,"secret",now-301000),false)
  assert.equal(wa.validDatafySignature(raw+" ",sig,ts,"secret",now),false)
  assert.equal(wa.validDatafySignature(raw,sig,ts,"other",now),false)
})

test("Datafy usa apenas token e endpoint do provedor; configuração inválida falha fechada",async()=>{
  await datafyEnvironment({},async()=>{
    assert.equal(wa.whatsappConfiguration().ready,true)
    let target,auth,body
    await wa.sendWhatsappText("phone:5512997952482","Teste",async(url,options)=>{target=url;auth=options.headers.Authorization;body=JSON.parse(options.body);return Response.json({messages:[{id:"wamid.datafy"}]})})
    assert.equal(target,"https://cloud.datafyapi.com.br/v1/123/messages")
    assert.equal(auth,"Bearer datafy-token-test"); assert.equal(body.to,"5512997952482")
    process.env.DATAFY_WEBHOOK_SECRET="";assert.equal(wa.whatsappConfiguration().configured,false)
    process.env.WHATSAPP_PROVIDER="outro";assert.equal(wa.whatsappConfiguration().configured,false)
  })
})

test("webhook Datafy exige assinatura própria e WABA; Meta não aceita esse transporte",async()=>{
  await datafyEnvironment({},async()=>{
    const raw=datafyBody()
    assert.equal((await datafyHealth()).status,200)
    assert.equal((await datafyWebhook(datafyRequest(raw))).status,200)
    assert.equal((await datafyWebhook(datafyRequest(raw,undefined,"other"))).status,403)
    assert.equal((await datafyWebhook(datafyRequest(raw,String(Math.floor(Date.now()/1000)-301)))).status,403)
    assert.equal((await datafyWebhook(signedWhatsappRequest(raw))).status,403)
    assert.equal((await datafyWebhook(datafyRequest(raw.replace('"456"','"999"')))).status,400)
    assert.equal((await datafyWebhook(datafyRequest("not-json"))).status,400)
    assert.equal((await datafyWebhook(new Request("https://www.palsys.com.br/api/whatsapp/datafy",{method:"POST",headers:{"content-length":"1000001"},body:"{}"}))).status,413)
    assert.equal((await postWebhook(signedWhatsappRequest(raw))).status,503)
  })
  await whatsappEnvironment({},async()=>{assert.equal((await datafyHealth()).status,503);assert.equal((await datafyWebhook(datafyRequest(datafyBody()))).status,503)})
})

test("Datafy ignora ecos do celular e outros números; pausa impede gravar mensagens",async()=>{
  await datafyEnvironment({},async()=>{
    const previousDb=globalThis.__authDb
    globalThis.__authDb={rpc(){throw new Error("Evento ignorado não acessa banco")}}
    const value={metadata:{phone_number_id:"123",display_phone_number:wa.CENTRAL_WHATSAPP},messages:[{id:"echo",from:"5512999999999",type:"text",text:{body:"Texto privado"}}]}
    try {
      assert.equal((await datafyWebhook(datafyRequest(datafyBody([{field:"smb_message_echoes",value}])))).status,200)
      value.metadata.phone_number_id="999"
      assert.equal((await datafyWebhook(datafyRequest(datafyBody([{field:"messages",value}])))).status,200)
      value.metadata.phone_number_id="123";process.env.WHATSAPP_ENABLED="false"
      assert.equal((await datafyWebhook(datafyRequest(datafyBody([{field:"messages",value}])))).status,503)
    } finally {globalThis.__authDb=previousDb}
  })
})

test("licença vigente prevalece sobre cookie; os quatro cenários e revogação são conferidos",async()=>{
 const u={...user(),totp_enabled_at:new Date().toISOString()}
 const license={id:u.subscriber_id,module_financeiro:false,module_cadastros:false}
 globalThis.__authDb=db([u],[],undefined,[license])
 globalThis.__authCookies={palsys_session:sessions.encodeSession({userId:u.id,email:u.email,role:u.role,subscriberId:u.subscriber_id,clientId:null,displayName:u.full_name,authVersion:0,mfaVerified:true,modules:{financeiro:true,cadastros:true}})}
 for(const [financeiro,cadastros] of [[false,false],[true,false],[false,true],[true,true]]){
   Object.assign(license,{module_financeiro:financeiro,module_cadastros:cadastros})
   const live=await sessions.getCurrentSession({allowFinanceOnly:true})
   assert.deepEqual(live.modules,{financeiro,cadastros});assert.equal(live.financeOnly,financeiro&&!cadastros)
   assert.equal(Boolean(await sessions.getCurrentSession({requiredModule:"financeiro"})),financeiro)
   assert.equal(Boolean(await sessions.getCurrentSession({requiredModule:"cadastros"})),cadastros)
 }
 license.module_financeiro=false
 assert.equal(await sessions.getCurrentSession({requiredModule:"financeiro"}),null)
})
