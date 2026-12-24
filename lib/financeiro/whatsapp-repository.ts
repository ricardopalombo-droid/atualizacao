import "server-only"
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
    db.from("finance_wa_requests").select("id,message,sender_name,created_at,reviewed_at").eq("workspace_id", workspace).eq("tenant_key", tenant).order("created_at", { ascending: false }).limit(100),
  ])
  for (const result of results) dbFailure(result.error)
  const config = whatsappConfiguration()
  return { ready: config.ready, mode: config.mode, configured: config.configured, bindings: results[0].data || [], challenge: results[1].data?.[0] || null, requests: results[2].data || [] }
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
  const result = await db.rpc("finance_wa_receive", { p_message: message.id, p_identity: message.identity, p_phone: message.phone, p_name: message.name, p_text: message.text, p_hash: message.hash, p_document: message.document, p_supported: message.supported })
  dbFailure(result.error)
}
export async function dispatchWhatsappReplies() {
  if (!whatsappConfiguration().ready) return
  const db = getSupabaseServerClient()
  const batch = await db.rpc("finance_wa_claim_replies")
  dbFailure(batch.error)
  await Promise.all((batch.data || []).map(async (reply: { message_id: string; identity: string; reply: string }) => {
    try {
      await sendWhatsappText(reply.identity, reply.reply)
      const result = await db.from("finance_wa_inbound").update({ sent_at: new Date().toISOString() }).eq("message_id", reply.message_id)
      dbFailure(result.error)
    } catch (error) {
      console.error("[whatsapp] Resposta pendente de nova tentativa.", error instanceof WhatsappSendError ? { code: error.code, hint: error.message } : { code: "unavailable" })
    }
  }))
}
