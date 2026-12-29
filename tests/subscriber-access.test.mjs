import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { resolve, dirname } from "node:path"
import { randomUUID, createHash } from "node:crypto"

const root = fileURLToPath(new URL("../", import.meta.url))
// Resolve the application aliases in Node's TypeScript test runner. DB calls stay local.
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true }
  if (specifier === "@/lib/supabase-server") return { url: "data:text/javascript,export const getSupabaseServerClient=()=>globalThis.__subscriberTestDb", shortCircuit: true }
  const local = specifier.startsWith("@/") ? resolve(root, specifier.slice(2)) : specifier.startsWith(".") && context.parentURL?.startsWith("file:") ? resolve(dirname(fileURLToPath(context.parentURL)), specifier) : null
  if (local && existsSync(`${local}.ts`)) return next(pathToFileURL(`${local}.ts`).href, context)
  if (specifier === "next/server") return next("next/server.js", context)
  return next(specifier, context)
} })
const { createSubscriberRecord, resendSubscriberInvite, updateSubscriberRecord } = await import("../lib/subscriber-repository.ts")
const { listWorkspaces, loadWorkspace, createWorkspace, executeCommand } = await import("../lib/financeiro/repository.ts")
const { getEmployeeRecordByInviteToken } = await import("../lib/cadastro-repository.ts")
const { financeTenantKey } = await import("../lib/financeiro/access.ts")
const { emptyState } = await import("../lib/financeiro/model.ts")
const { POST: setupPassword } = await import("../app/api/auth/setup-password/route.ts")
const { sendSubscriberInvite } = await import("../lib/email-subscriber.ts")
const { default: nodemailer } = await import("nodemailer")

function database() {
  const rows = { subscribers: [], app_users: [], clients: [], finance_workspaces: [], employees: [], dependents: [] }
  let failTable = ""
  const db = { rows, failInsert(table) { failTable = table }, from(table) {
    const filters = []; let action = "select", values, head = false, count = false
    const q = {
      select(_, options) { head = options?.head || false; count = options?.count === "exact"; return q },
      insert(v) { action = "insert"; values = v; return q }, update(v) { action = "update"; values = v; return q }, delete() { action = "delete"; return q },
      eq(k, v) { filters.push(r => r[k] === v); return q }, is(k, v) { filters.push(r => r[k] === v); return q }, gt(k, v) { filters.push(r => r[k] > v); return q }, order() { return q },
      single() { return run(true) }, maybeSingle() { return run(true) }, then(a, b) { return run(false).then(a, b) },
    }
    async function run(single) {
      if (action === "insert" && table === failTable) return { data: null, error: { code: "test_failure" } }
      let found = rows[table].filter(r => filters.every(f => f(r)))
      if (action === "insert") { const row = { id: randomUUID(), is_active: true, ...values }; rows[table].push(row); found = [row] }
      if (action === "update") found.forEach(r => Object.assign(r, values))
      if (action === "delete") { rows[table] = rows[table].filter(r => !found.includes(r)); if (table === "subscribers") { const ids = found.map(r => r.id); rows.app_users = rows.app_users.filter(r => !ids.includes(r.subscriber_id)); rows.clients = rows.clients.filter(r => !ids.includes(r.subscriber_id)) } }
      return { data: head ? null : single ? found[0] ? { ...found[0] } : null : found.map(r => ({ ...r })), error: null, ...(count ? { count: found.length } : {}) }
    }
    return q
  } }
  return db
}
const payload = { moduleFinanceiro: true, moduleCadastros: false, name: "Escritório teste", email: "comercial@example.com", subscriberType: "accounting_office", maxClients: 10, maxEmployees: 100, adminName: "Responsável", accessEmail: "RESPONSAVEL@example.com" }
const session = (role, subscriberId = null, clientId = null) => ({ userId: "test", role, subscriberId, clientId, email: "test@example.com", displayName: "Teste", modules: { financeiro: true, cadastros: false } })

test("cadastro cria login isolado e envia convite sem revelar senha ou token à PalSys", async () => {
  const db = database(), sent = []
  const record = await createSubscriberRecord(payload, { db, sendInvite: async i => { sent.push(i) } })
  assert.equal(record.emailSent, true); assert.equal(sent.length, 1)
  assert.equal(db.rows.app_users[0].email, "responsavel@example.com")
  assert.equal(db.rows.app_users[0].role, "subscriber_admin")
  assert.equal(db.rows.app_users[0].subscriber_id, record.id)
  assert.equal(db.rows.app_users[0].password_hash, "")
  const token = new URL(sent[0].setupUrl).searchParams.get("token")
  assert.equal(db.rows.app_users[0].activation_token_hash, createHash("sha256").update(token).digest("hex"))
  assert.ok(!JSON.stringify(record).includes(token))
  await assert.rejects(createSubscriberRecord(payload, { db }), /Já existe/)
  await assert.rejects(createSubscriberRecord({ ...payload, temporaryPassword: "senha" }, { db }))
})

test("prestador direto tem conta própria; falha de e-mail permite reenvio sem recriar cadastro", async () => {
  const db = database()
  const record = await createSubscriberRecord({ ...payload, subscriberType: "company" }, { db, sendInvite: async () => { throw new Error("SMTP unavailable") } })
  assert.equal(record.emailSent, false); assert.equal(record.max_clients, 1); assert.equal(db.rows.clients.length, 1)
  const before = db.rows.app_users[0].activation_token_hash
  const result = await resendSubscriberInvite(record.id, { db, sendInvite: async () => {} })
  assert.equal(result.emailSent, true); assert.notEqual(db.rows.app_users[0].activation_token_hash, before)
  assert.equal(db.rows.subscribers.length, 1)
  db.rows.app_users[0].password_hash = "already-set"
  await assert.rejects(resendSubscriberInvite(record.id, { db }), /já definiu/)
})

test("falha na criação do usuário desfaz o assinante sem enviar convite", async () => {
  const db = database(); db.failInsert("app_users"); let sent = false
  await assert.rejects(createSubscriberRecord(payload, { db, sendInvite: async () => { sent = true } }))
  assert.equal(db.rows.subscribers.length, 0); assert.equal(sent, false)
})

test("admin PalSys não acessa financeiro; escritório e cliente permanecem isolados no servidor", async () => {
  const db = database(); globalThis.__subscriberTestDb = db
  const own = { id: "own", tenant_key: "subscriber:office-a", client_id: "client-a", version: 0, state: emptyState("Teste") }
  db.rows.finance_workspaces.push(own, { ...own, id: "other-client", client_id: "client-b" }, { ...own, id: "other-tenant", tenant_key: "subscriber:office-b" })
  for (const role of ["palsys_admin", "event_user"]) {
    const s = session(role)
    assert.throws(() => financeTenantKey(s), e => e.status === 403)
    for (const operation of [() => listWorkspaces(s), () => loadWorkspace(s, "own"), () => createWorkspace(s, "Teste", ""), () => executeCommand(s, "own", 0, { type: "save" }, "request")]) await assert.rejects(operation(), e => e.status === 403)
  }
  assert.throws(() => financeTenantKey(session("subscriber_admin")), e => e.status === 403)
  assert.equal((await listWorkspaces(session("subscriber_admin", "office-a"))).length, 2)
  assert.equal((await listWorkspaces(session("client_user", "office-a", "client-a"))).length, 1)
  await assert.rejects(loadWorkspace(session("subscriber_admin", "office-a"), "other-tenant"), e => e.status === 404)
  await assert.rejects(loadWorkspace(session("client_user", "office-a", "client-a"), "other-client"), e => e.status === 404)
})

test("gestão não troca e-mail de login nem define senha de um assinante existente", async () => {
  const db = database(); globalThis.__subscriberTestDb = db
  const record = await createSubscriberRecord(payload, { db, sendInvite: async () => {} })
  await assert.rejects(updateSubscriberRecord(record.id, { ...payload, accessEmail: "outro@example.com" }), /não pode ser alterado/)
  await assert.rejects(updateSubscriberRecord(record.id, { ...payload, temporaryPassword: "nova-senha" }))
  assert.equal(db.rows.app_users[0].email, "responsavel@example.com")
})

test("link de ativação expira e é consumido uma única vez mesmo com requisições simultâneas", async () => {
  const db = database(); globalThis.__subscriberTestDb = db; let invite
  await createSubscriberRecord(payload, { db, sendInvite: async i => { invite = i } })
  const token = new URL(invite.setupUrl).searchParams.get("token")
  const request = () => new Request("https://www.palsys.com.br/api/auth/setup-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, password: "Senha-do-responsavel", confirmPassword: "Senha-do-responsavel" }) })
  db.rows.app_users[0].activation_token_expires_at = new Date(Date.now() - 1000).toISOString()
  assert.equal((await setupPassword(request())).status, 400)
  db.rows.app_users[0].activation_token_expires_at = new Date(Date.now() + 100000).toISOString()
  const results = await Promise.all([setupPassword(request()), setupPassword(request())])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400])
  assert.equal(db.rows.app_users[0].activation_token_hash, null)
  assert.ok(db.rows.app_users[0].password_hash)
  assert.equal((await setupPassword(request())).status, 400)
})

test("convite usa SMTP configurado e envia login e link, sem senha em texto", async t => {
  const keys = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"]
  const previous = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  t.after(() => { for (const k of keys) { if (previous[k] === undefined) delete process.env[k]; else process.env[k] = previous[k] } })
  Object.assign(process.env, { SMTP_HOST: "smtp.example.com", SMTP_PORT: "465", SMTP_USER: "mail@example.com", SMTP_PASSWORD: "test-unused-secret", SMTP_FROM: "mail@example.com" })
  let sent, options
  t.mock.method(nodemailer, "createTransport", config => { options = config; return { sendMail: async input => { sent = input; return { accepted: [input.to], rejected: [] } } } })
  await sendSubscriberInvite({ email: "cliente@example.com", name: "<b>Cliente</b>", subscriberName: "Empresa & teste", setupUrl: "https://www.palsys.com.br/acesso/definir-senha?token=test" })
  assert.equal(options.secure, true)
  assert.equal(sent.to, "cliente@example.com")
  assert.match(sent.text, /Login: cliente@example.com/)
  assert.match(sent.html, /&lt;b&gt;Cliente&lt;\/b&gt;/)
  assert.ok(!sent.text.includes("test-unused-secret"))
})

 test("módulos são independentes; revogar preserva dados e não remove exigência de MFA", async () => {
   const db=database(); globalThis.__subscriberTestDb=db
   const record=await createSubscriberRecord({...payload,moduleFinanceiro:true,moduleCadastros:true},{db,sendInvite:async()=>{}})
   assert.equal(record.module_financeiro,true); assert.equal(record.module_cadastros,true)
   await updateSubscriberRecord(record.id,{...payload,moduleFinanceiro:false,moduleCadastros:true})
   assert.equal(db.rows.subscribers[0].module_financeiro,false)
   assert.equal(db.rows.subscribers[0].module_cadastros,true)
   assert.equal(db.rows.app_users[0].finance_only,true)
   assert.throws(()=>financeTenantKey({...session("subscriber_admin",record.id),modules:{financeiro:false,cadastros:true}}),e=>e.status===403)
   assert.throws(()=>financeTenantKey({...session("client_user",record.id,"client"),modules:undefined}),e=>e.status===403)
   await updateSubscriberRecord(record.id,{...payload,moduleFinanceiro:false,moduleCadastros:false})
   assert.equal(db.rows.subscribers.length,1); assert.equal(db.rows.app_users.length,1)
 })

test("convite público de funcionário também bloqueia após desabilitar o módulo",async()=>{
 const db=database();globalThis.__subscriberTestDb=db
 const token="public-invite-token-for-test-only", subscriber=randomUUID(),employee=randomUUID()
 db.rows.subscribers.push({id:subscriber,module_cadastros:true,module_financeiro:false})
 db.rows.employees.push({id:employee,subscriber_id:subscriber,client_id:randomUUID(),workflow_status:"convite_enviado",full_payload:{},invite_token_hash:createHash("sha256").update(token).digest("hex"),invite_token_expires_at:new Date(Date.now()+100000).toISOString()})
 assert.equal((await getEmployeeRecordByInviteToken(token)).id,employee)
 db.rows.subscribers[0].module_cadastros=false
 assert.equal(await getEmployeeRecordByInviteToken(token),null)
 assert.equal(db.rows.employees.length,1)
})
