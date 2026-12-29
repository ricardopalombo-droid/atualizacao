import "server-only"
import type { AppSession } from "@/lib/auth-session"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { loadWorkspace } from "../repository"
import { financeTenantKey, FinanceError } from "../access"
import { sealCertificate, openCertificate, inspectCertificate, certificateStorageReady } from "./certificate"
import { buildDps, fiscalPendencies, signDps, sourceFromState, validateDps } from "./dps"
import { consultDps, transmitDps } from "./transport"
import { fiscalFingerprint as fingerprint } from "./snapshot"
import { reserveFreshAttempt } from "./retry"
import { finishFiscalAttempt } from "./finish-attempt"
import { planTestHistory } from "./test-history"
import { fiscalConfigSchema, nationalAddressSchema, NfseError, type FiscalConfig } from "./types"

function check(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code || "")) throw new NfseError("A estrutura fiscal ainda precisa ser instalada pela PalSys.", 503)
  if (error.code === "40001") throw new NfseError("Esta operação já foi iniciada ou o estado mudou. Atualize e consulte a DPS.", 409)
  if (error.code === "42501") throw new FinanceError("Sem acesso à empresa.", 403)
  if (error.message?.startsWith("O próximo número")) throw new NfseError(error.message)
  throw new NfseError("Não foi possível salvar a operação fiscal. Atualize os dados e tente novamente.", 503)
}
async function scope(session: AppSession, workspaceId: string) {
  const workspace = await loadWorkspace(session, workspaceId), tenant = financeTenantKey(session), db = getSupabaseServerClient()
  const settings = await db.from("finance_nfse_settings").select("*").eq("workspace_id", workspaceId).eq("tenant_key", tenant).maybeSingle()
  check(settings.error)
  return { db, workspace, tenant, settings: settings.data, args: { p_workspace: workspaceId, p_tenant: tenant, p_actor: session.userId } }
}
const attemptFields = "id,source_kind,source_id,dps_id,dps_number,series,status,errors,summary,access_key,created_at,updated_at"
export async function nfseStatus(session: AppSession, workspaceId: string) {
  const { db, workspace, settings, tenant } = await scope(session, workspaceId)
  const legacySeries = fiscalConfigSchema.shape.series.safeParse(workspace.state.company.series)
  const config = fiscalConfigSchema.parse(settings?.config || { municipalCode: /^\d{7}$/.test(workspace.state.fiscal.municipalCode) ? workspace.state.fiscal.municipalCode : "", series: legacySeries.success ? legacySeries.data : "1" })
  const attempts = await db.from("finance_nfse_attempts").select(attemptFields).eq("workspace_id", workspaceId).eq("tenant_key", tenant).is("summary->>archivedAt", null).order("created_at", { ascending: false }).limit(30)
  check(attempts.error)
  const archived = await db.from("finance_nfse_attempts").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("tenant_key", tenant).not("summary->>archivedAt", "is", null)
  check(archived.error)
  return { config, nextNumber: String(settings?.next_number || "1"), certificate: settings?.certificate_metadata || null, secureStorageReady: certificateStorageReady(), pendencies: fiscalPendencies(workspace.state, config), attempts: attempts.data || [], archivedCount: archived.count || 0 }
}
export async function changeTestHistory(session: AppSession, workspaceId: string, mode: "archive" | "restore") {
  const { db, tenant } = await scope(session, workspaceId)
  let query = db.from("finance_nfse_attempts").select("id,status,updated_at,summary", { count: "exact" }).eq("workspace_id", workspaceId).eq("tenant_key", tenant)
  query = mode === "archive" ? query.is("summary->>archivedAt", null) : query.not("summary->>archivedAt", "is", null)
  const selected = await query.limit(500); check(selected.error)
  if ((selected.count || 0) > 500) throw new NfseError("O histórico excede o limite desta limpeza. Solicite a organização pela PalSys.", 409)
  const changes = planTestHistory(selected.data || [], mode, session.userId)
  for (const change of changes) {
    const result = await db.from("finance_nfse_attempts").update({ summary: change.summary, status: change.status, updated_at: new Date().toISOString() }).eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("id", change.id).eq("status", change.previousStatus).eq("updated_at", change.previousUpdatedAt).select("id").maybeSingle()
    check(result.error)
    if (!result.data) throw new NfseError("Um teste foi alterado durante a limpeza. Atualize o histórico antes de continuar.", 409)
  }
  return nfseStatus(session, workspaceId)
}
export async function saveNfseSettings(session: AppSession, workspaceId: string, config: FiscalConfig, nextNumber: string, certificate?: { base64: string; password: string }, remove = false) {
  const { db, workspace, tenant, args } = await scope(session, workspaceId)
  let cipher: string | null = null, metadata = null
  if (certificate) {
    const pfx = Buffer.from(certificate.base64, "base64"), inspected = inspectCertificate(pfx, certificate.password, workspace.state.company.document)
    cipher = sealCertificate({ pfx: pfx.toString("base64"), password: certificate.password }, workspaceId, tenant); metadata = inspected.metadata
  }
  const saved = await db.rpc("finance_nfse_save", { ...args, p_config: config, p_next: Number(nextNumber), p_cipher: cipher, p_metadata: metadata, p_remove: remove })
  check(saved.error)
  return nfseStatus(session, workspaceId)
}
export async function prepareNfse(session: AppSession, workspaceId: string, kind: "sale" | "draft", sourceId: string, rawAddress: unknown, requestId: string) {
  const { db, workspace, settings, tenant, args } = await scope(session, workspaceId)
  if (!settings?.certificate_cipher) throw new NfseError("Cadastre o certificado A1 antes de preparar a DPS de teste.")
  const config = fiscalConfigSchema.parse(settings.config), address = nationalAddressSchema.parse(rawAddress), source = sourceFromState(workspace.state, kind, sourceId)
  // Validate all business fields before reserving the next test number.
  buildDps(workspace.state, config, source, address, String(settings.next_number))
  const credentials = openCertificate(settings.certificate_cipher, workspaceId, tenant), inspected = inspectCertificate(Buffer.from(credentials.pfx, "base64"), credentials.password, workspace.state.company.document)
  const hash = fingerprint(source, address, { config, company: workspace.state.company }, inspected.metadata.fingerprint)
  const attempt = await reserveFreshAttempt(requestId, async () => {
    const reserved = await db.rpc("finance_nfse_reserve", { ...args, p_request: requestId, p_source_kind: kind, p_source_id: sourceId, p_hash: hash, p_summary: { ...source, address, environment: "homologacao", layout: "1.02" } })
    check(reserved.error)
    return reserved.data
  }, async id => {
    const replaced = await db.from("finance_nfse_attempts").update({ status: "superseded", updated_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("status", "rejected")
    check(replaced.error)
  })
  if (attempt.status !== "preparing" || attempt.request_id !== requestId) return nfseStatus(session, workspaceId)
  try {
    const dps = buildDps(workspace.state, config, source, address, String(attempt.dps_number))
    if (dps.id !== attempt.dps_id) throw new NfseError("A numeração mudou. Atualize a configuração antes de continuar.", 409)
    const xml = signDps(dps.xml, inspected.privateKey, inspected.certPem)
    await validateDps(xml)
    const providerXml = dps.xml.match(/<prest>([\s\S]*?)<\/prest>/)?.[1] || ""
    const saved = await db.from("finance_nfse_attempts").update({ request_xml: xml, status: "prepared", summary: { ...attempt.summary, municipalRegistrationSent: providerXml.includes("<IM>") }, updated_at: new Date().toISOString() }).eq("id", attempt.id).eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("status", "preparing")
    check(saved.error)
  } catch (error) {
    await db.from("finance_nfse_attempts").update({ status: "invalid", errors: [error instanceof NfseError ? error.message : "Falha na preparação ou assinatura da DPS."], updated_at: new Date().toISOString() }).eq("id", attempt.id).eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("status", "preparing")
    throw error instanceof NfseError ? error : new NfseError("Não foi possível preparar a DPS. Confira o certificado e os dados.")
  }
  return nfseStatus(session, workspaceId)
}
export async function executeNfse(session: AppSession, workspaceId: string, attemptId: string, action: "transmit" | "consult") {
  const { db, workspace, settings, tenant, args } = await scope(session, workspaceId)
  if (!settings?.certificate_cipher) throw new NfseError("Certificado não cadastrado.")
  const selected = await db.from("finance_nfse_attempts").select("*").eq("id", attemptId).eq("workspace_id", workspaceId).eq("tenant_key", tenant).maybeSingle()
  check(selected.error); const attempt = selected.data
  if (!attempt) throw new NfseError("DPS não encontrada nesta empresa.", 404)
  const config = fiscalConfigSchema.parse(settings.config), credentials = openCertificate(settings.certificate_cipher, workspaceId, tenant), pfx = Buffer.from(credentials.pfx, "base64")
  const inspected = inspectCertificate(pfx, credentials.password, workspace.state.company.document)
  if (action === "transmit") {
    const source = sourceFromState(workspace.state, attempt.source_kind, attempt.source_id)
    if (fingerprint(source, attempt.summary.address, { config, company: workspace.state.company }, inspected.metadata.fingerprint) !== attempt.source_hash) throw new NfseError("Os dados ou o certificado mudaram após a preparação. Prepare uma nova DPS antes de transmitir.", 409)
    if (!attempt.request_xml || !attempt.request_xml.includes("<tpAmb>2</tpAmb>")) throw new NfseError("Somente DPS de homologação podem ser transmitidas.")
    await validateDps(attempt.request_xml)
  }
  const started = await db.rpc("finance_nfse_start", { ...args, p_attempt: attemptId, p_action: action })
  check(started.error)
  let result
  try {
    const expected = { dpsId: attempt.dps_id, document: workspace.state.company.document.replace(/\D/g, "") }
    result = action === "transmit" ? await transmitDps(attempt.request_xml, { pfx, password: credentials.password }, expected) : await consultDps({ pfx, password: credentials.password }, expected)
  } catch (error) {
    result = { status: "unknown", xml: "", key: "", errors: [error instanceof NfseError ? error.message : "A SEFIN não confirmou o processamento. Consulte a DPS."] }
  }
  const finished = await finishFiscalAttempt(db, { ...args, p_attempt: attemptId, p_token: started.data }, result)
  if (!finished) throw new NfseError("O resultado está sendo conciliado. Atualize e consulte a DPS.", 409)
  return nfseStatus(session, workspaceId)
}
export async function nfseXml(session: AppSession, workspaceId: string, attemptId: string) {
  await loadWorkspace(session, workspaceId)
  const result = await getSupabaseServerClient().from("finance_nfse_attempts").select("response_xml,status").eq("workspace_id", workspaceId).eq("tenant_key", financeTenantKey(session)).eq("id", attemptId).maybeSingle()
  check(result.error)
  if (result.data?.status !== "authorized" || !result.data.response_xml) throw new NfseError("XML de homologação ainda não disponível.", 404)
  return result.data.response_xml as string
}
