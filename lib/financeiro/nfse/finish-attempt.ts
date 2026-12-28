import type { SupabaseClient } from "@supabase/supabase-js"
import { validNfseAccessKey } from "./access-key"
import { NfseError } from "./types"

type Result = { status: string; xml: string; key: string; errors: string[] }
type Scope = { p_workspace: string; p_tenant: string; p_actor: string; p_attempt: string; p_token: string }
export async function finishFiscalAttempt(db: Pick<SupabaseClient, "rpc" | "from">, scope: Scope, result: Result) {
  if (!["authorized", "rejected", "unknown"].includes(result.status) || (result.status === "authorized" && (!validNfseAccessKey(result.key) || !result.xml))) throw new NfseError("Resultado fiscal inválido.", 502)
  // Recheck live membership after the SEFIN call. Finalize with the same atomic
  // scope + operation-token predicates as finance_nfse_finish. The original
  // installed RPC only accepts numeric keys, so it cannot save v1.02 responses.
  const permission = await db.rpc("finance_wa_assert_scope", { p_workspace: scope.p_workspace, p_tenant: scope.p_tenant, p_actor: scope.p_actor })
  if (permission.error) throw new NfseError("Não foi possível validar o acesso à empresa para registrar o retorno.", permission.error.code === "42501" ? 403 : 503)
  const saved = await db.from("finance_nfse_attempts").update({ status: result.status, response_xml: result.xml || null, access_key: result.key || null, errors: result.errors, operation_token: null, updated_at: new Date().toISOString() }).eq("id", scope.p_attempt).eq("workspace_id", scope.p_workspace).eq("tenant_key", scope.p_tenant).eq("operation_token", scope.p_token).eq("status", "submitting").select("id").maybeSingle()
  if (saved.error) throw new NfseError("Não foi possível registrar o retorno fiscal. Consulte novamente esta DPS.", 503)
  return !!saved.data
}
