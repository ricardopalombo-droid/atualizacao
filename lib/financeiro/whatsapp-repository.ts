import "server-only"
import { initialConversation, noteDataSchema, prepareAiTurn, whatsappAiConfigured, type AiJob } from "./whatsapp-ai"
import { stateSchema } from "./model"
import type { AppSession } from "@/lib/auth-session"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { loadWorkspace } from "./repository"
import { financeTenantKey, FinanceError } from "./access"
import { newWhatsappChallenge, sendWhatsappText, whatsappConfiguration, WhatsappSendError, type WhatsappMessage } from "./whatsapp"

function dbFailure(error: { code?: string } | null) {
  if (!error) return
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code || "")) throw new FinanceError("A conexão WhatsApp ainda está sendo instalada pela PalSys.", 503)
  if (error.code === "42501") throw new FinanceError("Você não possui acesso a esta empresa.", 403)
  throw new FinanceError("Não foi possível concluir a operação do WhatsApp. Aguarde e tente novamente.", 503)
}
async function workspaceScope(session: AppSession, workspace: string) {
  const tenant = financeTenantKey(session)
  await loadWorkspace(session, workspace)
  return { db: getSupabaseServerClient(), tenant }
}
export async function whatsappStatus(session: AppSession, workspace: string) {
  const { db, tenant } = await workspaceScope(session, workspace)
  const results = await Promise.all([
    db.from("finance_wa_bindings").select("id,phone,sender_name,authorized_at").eq("workspace_id", workspace).eq("tenant_key", tenant).is("revoked_at", null).order("authorized_at", { ascending: false }),
    db.from("finance_wa_challenges").select("id,status,phone,sender_name,expires_at").eq("workspace_id", workspace).eq("tenant_key", tenant).eq("actor_id", session.userId).in("status", ["pending", "received"]).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1),
    db.from("finance_wa_orders").select("id,binding_id,status,draft_id,created_at,updated_at,state").eq("workspace_id",workspace).eq("tenant_key",tenant).order("created_at",{ascending:false}).limit(100),
    db.from("finance_wa_requests").select("id,message,sender_name,created_at,reviewed_at").eq("workspace_id",workspace).eq("tenant_key",tenant).is("order_id",null).order("created_at",{ascending:false}).limit(50),
  ])
  for (const result of results) dbFailure(result.error)
  const config = whatsappConfiguration()
  return { aiReady: whatsappAiConfigured(), ready: config.ready, mode: config.mode, configured: config.configured, bindings: results[0].data || [], challenge: results[1].data?.[0] || null, orders: (results[2].data || []).map(o=>({id:o.id,bindingId:o.binding_id,status:o.status,draftId:o.draft_id,createdAt:o.created_at,updatedAt:o.updated_at,recipientName:typeof o.state?.data?.recipientName === "string" ? o.state.data.recipientName : "",amountCents:typeof o.state?.data?.amountCents === "number" ? o.state.data.amountCents : null})), requests: results[3].data || [] }
}
export async function whatsappOrderMessages(session: AppSession, workspace: string, orderId: string, before?: {at:string;id:string}) {
  const { db,tenant }=await workspaceScope(session,workspace)
  const order=await db.from("finance_wa_orders").select("id").eq("id",orderId).eq("workspace_id",workspace).eq("tenant_key",tenant).maybeSingle()
  dbFailure(order.error); if(!order.data) throw new FinanceError("Pedido não encontrado nesta empresa.",404)
  let q=db.from("finance_wa_requests").select("id,message,sender_name,created_at,reviewed_at,assistant_reply").eq("workspace_id",workspace).eq("tenant_key",tenant).eq("order_id",orderId)
  if(before) q=q.or(`created_at.lt.${before.at},and(created_at.eq.${before.at},id.lt.${before.id})`)
  const result=await q.order("created_at",{ascending:false}).order("id",{ascending:false}).limit(51);dbFailure(result.error)
  const rows=result.data || [],page=rows.slice(0,50),last=page[page.length-1]
  return {messages:page.reverse(),next:rows.length>50 && last ? {at:last.created_at,id:last.id}:null}
}
export async function whatsappAction(session: AppSession, workspace: string, action: string, id?: string) {
  const { db, tenant } = await workspaceScope(session, workspace)
  const args = { p_workspace: workspace, p_tenant: tenant, p_actor: session.userId }
  if ((action === "issue" || action === "confirm") && !whatsappConfiguration().ready) throw new FinanceError("A conexão WhatsApp aguarda validação e ativação pela PalSys.", 503)
  if (action === "issue") {
    const challenge = newWhatsappChallenge()
    const result = await db.rpc("finance_wa_issue", { ...args, p_hash: challenge.hash })
    if (result.error?.code === "P0001" && result.error.message.includes("15 minutos")) throw new FinanceError("Aguarde 15 minutos antes de gerar outro código.", 429)
    dbFailure(result.error)
    return { ...result.data, code: challenge.code, url: challenge.url }
  }
  if (action === "review") {
    const result = await db.from("finance_wa_requests").update({ reviewed_at: new Date().toISOString(), reviewed_by: session.userId }).eq("id", id!).eq("workspace_id", workspace).eq("tenant_key", tenant).is("reviewed_at", null)
    dbFailure(result.error)
  } else {
    const result = action === "confirm" ? await db.rpc("finance_wa_confirm", { ...args, p_challenge: id }) : await db.rpc("finance_wa_revoke", { ...args, p_binding: id })
    dbFailure(result.error)
  }
  return { ok: true }
}
export async function receiveWhatsappMessage(message: WhatsappMessage) {
  const db = getSupabaseServerClient()
  const result = await db.rpc("finance_wa_receive_orders", { p_ai_enabled:whatsappAiConfigured(), p_message: message.id, p_identity: message.identity, p_phone: message.phone, p_name: message.name, p_text: message.text, p_hash: message.hash, p_document: message.document, p_supported: message.supported })
  dbFailure(result.error)
}
export async function dispatchWhatsappReplies() {
  if (!whatsappConfiguration().ready) return
  const db = getSupabaseServerClient()
  const batch = await db.rpc("finance_wa_claim_replies")
  dbFailure(batch.error)
  for (const reply of (batch.data || []) as {message_id:string;identity:string;reply:string}[]) {
    try {
      const current=await db.rpc("finance_wa_reply_current",{p_message:reply.message_id,p_reply:reply.reply}); dbFailure(current.error); if(!current.data) continue
      await sendWhatsappText(reply.identity, reply.reply)
      const result = await db.from("finance_wa_inbound").update({ sent_at: new Date().toISOString() }).eq("message_id", reply.message_id)
      dbFailure(result.error)
    } catch (error) {
      console.error("[whatsapp] Resposta pendente de nova tentativa.", error instanceof WhatsappSendError ? { code: error.code, hint: error.message } : { code: "unavailable" })
    }
  }
}


// A request is durably queued before HTTP 200. Reservation tokens prevent stale
// workers from writing replies or drafts, and each binding is processed in order.
export async function processWhatsappAiJobs() {
  if (!whatsappConfiguration().ready || !whatsappAiConfigured()) return
  const db = getSupabaseServerClient(), started = Date.now()
  for (let i = 0; i < 2 && Date.now() - started < 22000; i++) {
    const claimed = await db.rpc("finance_wa_ai_claim_orders")
    dbFailure(claimed.error)
    if (!claimed.data) break
    const job = claimed.data as AiJob
    try {
      const { data: workspace, error } = await db.from("finance_workspaces").select("state,tenant_key").eq("id", job.workspaceId).eq("tenant_key", job.tenantKey).maybeSingle()
      dbFailure(error)
      if (!workspace) throw new Error("Missing workspace")
      const saved = job.conversation
      job.conversation = saved?.status ? { ...saved, data: noteDataSchema.parse(saved.data) } : initialConversation()
      const state = stateSchema.parse(workspace.state)
      const result = await prepareAiTurn(job, state.contacts)
      const finished = await db.rpc("finance_wa_ai_finish_orders", { p_job: job.id, p_lease: job.lease, p_state: result.conversation, p_reply: result.reply, p_draft: result.draft })
      dbFailure(finished.error)
    } catch (error) {
      // A failed model call never clears collected data or leaves the user waiting.
      // The message remains visible for manual review, and a retry is explicit.
      const code = error instanceof Error && /^whatsapp_ai_(http_\d{3}|unconfigured|incomplete|refusal)$/.test(error.message) ? error.message : "unavailable"
      console.error("[whatsapp-ai] Falha temporária na interpretação.", { code })
      const fallback = job.conversation?.status ? job.conversation : initialConversation()
      const saved = await db.rpc("finance_wa_ai_finish_orders", { p_job: job.id, p_lease: job.lease, p_state: fallback, p_reply: "Não consegui interpretar sua mensagem agora. Os dados anteriores foram preservados; envie a informação novamente ou confira o pedido no PalSys. Nenhuma nota foi emitida.", p_draft: null })
      dbFailure(saved.error)
    }
  }
}

export async function runWhatsappAutomation() {
  await processWhatsappAiJobs()
  await dispatchWhatsappReplies()
  if (!whatsappConfiguration().ready || !whatsappAiConfigured() || !process.env.CRON_SECRET) return
  const pending = await getSupabaseServerClient().rpc("finance_wa_ai_pending")
  dbFailure(pending.error)
  if (pending.data) {
    const response = await fetch("https://www.palsys.com.br/api/maintenance/whatsapp-ai", { method: "POST", headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(8000), cache: "no-store" })
    if (!response.ok) console.error("[whatsapp-ai] Continuação pendente.")
  }
}
