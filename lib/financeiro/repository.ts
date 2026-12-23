import "server-only"
import type { AppSession } from "@/lib/auth-session"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { applyCommand, companySchema, emptyState, stateSchema, type Command } from "./model"

export class FinanceError extends Error { constructor(message: string, public status = 400) { super(message) } }
function scope(session: AppSession) {
  if (session.role === "event_user") throw new FinanceError("Este perfil não possui acesso ao financeiro.", 403)
  if (session.role === "client_user" && (!session.subscriberId || !session.clientId)) throw new FinanceError("Empresa não vinculada ao seu acesso.", 403)
  return session.subscriberId ? `subscriber:${session.subscriberId}` : `user:${session.userId}`
}
function connection() {
  try { return getSupabaseServerClient() } catch { throw new FinanceError("O armazenamento do financeiro ainda não foi configurado. Entre em contato com a PalSys.", 503) }
}
function dbError(code?: string) { if (["42P01", "PGRST205", "PGRST202"].includes(code ?? "")) throw new FinanceError("A base do financeiro ainda precisa ser instalada pela PalSys.", 503); throw new FinanceError("Não foi possível acessar os dados financeiros. Tente novamente.", 503) }
export async function listWorkspaces(session: AppSession) {
  const db = connection(); let query = db.from("finance_workspaces").select("id, name, document, client_id, version").eq("tenant_key", scope(session)).order("created_at")
  if (session.role === "client_user") query = query.eq("client_id", session.clientId!)
  const { data, error } = await query; if (error) dbError(error.code); return data ?? []
}
export async function loadWorkspace(session: AppSession, workspaceId: string) {
  const db = connection(); let query = db.from("finance_workspaces").select("id, name, document, state, version").eq("id", workspaceId).eq("tenant_key", scope(session))
  if (session.role === "client_user") query = query.eq("client_id", session.clientId!)
  const { data, error } = await query.maybeSingle(); if (error) dbError(error.code); if (!data) throw new FinanceError("Empresa não encontrada para este acesso.", 404)
  return { id: data.id as string, version: data.version as number, state: stateSchema.parse(data.state) }
}
export async function createWorkspace(session: AppSession, name: string, document: string, company?: unknown) {
  if (session.role === "client_user") throw new FinanceError("Solicite ao escritório o vínculo da sua empresa.", 403)
  const tenant = scope(session); const db = connection(); const state = emptyState(name, document)
  if (company) state.company = companySchema.parse({ ...company as object, name, document })
  const { count, error: countError } = await db.from("finance_workspaces").select("id", { count: "exact", head: true }).eq("tenant_key", tenant)
  if (countError) dbError(countError.code); if ((count ?? 0) >= 100) throw new FinanceError("Limite de empresas atingido.")
  const { data, error } = await db.from("finance_workspaces").insert({ tenant_key: tenant, name, document: document.replace(/\D/g, ""), state, created_by: session.userId }).select("id").single()
  if (error) { if (error.code === "23505") throw new FinanceError("Esta empresa já foi cadastrada nesta conta."); dbError(error.code) }
  return loadWorkspace(session, data!.id)
}
export async function executeCommand(session: AppSession, workspaceId: string, version: number, command: Command, requestId: string) {
  const current = await loadWorkspace(session, workspaceId)
  if (current.version !== version) throw new FinanceError("Os dados foram alterados em outra sessão. Recarregue a empresa antes de continuar.", 409)
  const state = applyCommand(current.state, command)
  const db = connection()
  const { data, error } = await db.rpc("finance_commit", { p_workspace: workspaceId, p_tenant: scope(session), p_version: version, p_state: state, p_actor: session.userId, p_action: command.type, p_request: requestId })
  if (error) { if (error.code === "40001") throw new FinanceError("Os dados foram alterados ou esta operação já foi processada. Recarregue a empresa.", 409); dbError(error.code) }
  return { id: workspaceId, state, version: Number(data) }
}
