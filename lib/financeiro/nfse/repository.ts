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
import { productionConfig, productionReference } from "./production-reference"
import { fiscalConfigSchema, nationalAddressSchema, NfseError, type FiscalConfig, type FiscalEnvironment } from "./types"

function check(error: { code?: string; message?: string } | null) {
  if (!error) return
  if (["42P01", "PGRST202", "PGRST205"].includes(error.code || "")) throw new NfseError("A estrutura fiscal ainda precisa ser instalada pela PalSys.", 503)
  if (error.code === "40001") throw new NfseError("Esta operação já foi iniciada ou o estado mudou. Atualize e consulte a DPS.", 409)
  if (error.code === "42501") throw new FinanceError("Sem acesso à empresa.", 403)
  if (error.message?.startsWith("O próximo número")) throw new NfseError(error.message)
  throw new NfseError("Não foi possível salvar a operação fiscal. Atualize os dados e tente novamente.", 503)
}
async function scope(session: AppSession, workspaceId: string, environment: FiscalEnvironment = "homologacao") {
  const workspace = await loadWorkspace(session, workspaceId), tenant = financeTenantKey(session), db = getSupabaseServerClient()
  const settings = await db.from("finance_nfse_settings").select("*").eq("workspace_id", workspaceId).eq("tenant_key", tenant).maybeSingle()
  check(settings.error)
  const profile = await db.from("finance_nfse_profiles").select("*").eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("environment", environment).maybeSingle()
  const migrationReady = !profile.error || !["42P01", "PGRST205"].includes(profile.error.code || "")
  if (migrationReady) check(profile.error)
  const active = profile.data || (environment === "homologacao" ? settings.data : null)
  return { db, workspace, tenant, migrationReady, settings: settings.data ? { ...settings.data, config: active?.config, next_number: active?.next_number } : null, profile: active, args: { p_workspace: workspaceId, p_tenant: tenant, p_actor: session.userId } }
}
const attemptFields = "id,source_kind,source_id,dps_id,dps_number,series,status,errors,summary,access_key,created_at,updated_at"
export async function nfseStatus(session: AppSession, workspaceId: string, environment: FiscalEnvironment = "homologacao") {
  const { db, workspace, settings, tenant, migrationReady, profile } = await scope(session, workspaceId, environment)
  const legacySeries = fiscalConfigSchema.shape.series.safeParse(workspace.state.company.series)
  let config = fiscalConfigSchema.parse(settings?.config || { environment, municipalCode: /^\d{7}$/.test(workspace.state.fiscal.municipalCode) ? workspace.state.fiscal.municipalCode : "", series: legacySeries.success ? legacySeries.data : "1" })
  const reference = environment === "producao" ? productionReference(workspace.state) : null
  if (reference) config = productionConfig(config, reference)
  let nextNumber = String(profile?.next_number || "1")
  if (reference) {
    const maximum = migrationReady ? await db.from("finance_nfse_attempts").select("dps_number").eq("workspace_id",workspaceId).eq("tenant_key",tenant).eq("environment",environment).eq("series",reference.series).order("dps_number",{ascending:false}).limit(1) : { data:[], error:null }
    check(maximum.error)
    nextNumber = String([BigInt(reference.nextNumber), BigInt(maximum.data?.[0]?.dps_number || 0)+BigInt(1), profile?.config?.series === reference.series ? BigInt(nextNumber) : BigInt(1)].reduce((a,b)=>a>b?a:b))
  }
  const scopedAttempts = () => { const q = db.from("finance_nfse_attempts").select(attemptFields).eq("workspace_id",workspaceId).eq("tenant_key",tenant); return migrationReady ? q.eq("environment",environment) : q }
  const attempts = environment === "producao" && !migrationReady ? {data:[],error:null} : await scopedAttempts().is("summary->>archivedAt", null).order("created_at", { ascending: false }).limit(30)
  check(attempts.error)
  let archivedCount = 0
  if (environment === "homologacao") {
    let q = db.from("finance_nfse_attempts").select("id", {count:"exact",head:true}).eq("workspace_id",workspaceId).eq("tenant_key",tenant)
    if (migrationReady) q=q.eq("environment",environment)
    const archived = await q.not("summary->>archivedAt","is",null); check(archived.error); archivedCount=archived.count || 0
  }
  return { config, nextNumber, productionReference: reference, migrationReady, configurationSaved: environment === "homologacao" || !!(profile && reference && profile.config?.productionReferenceKey === reference.key && profile.config?.series === reference.series), certificate: settings?.certificate_metadata || null, secureStorageReady: certificateStorageReady(), pendencies: fiscalPendencies(workspace.state, config), attempts: attempts.data || [], archivedCount }
}
export async function changeTestHistory(session: AppSession, workspaceId: string, mode: "archive" | "restore") {
  const { db, tenant, migrationReady } = await scope(session, workspaceId)
  let query = db.from("finance_nfse_attempts").select("id,status,updated_at,summary", { count: "exact" }).eq("workspace_id", workspaceId).eq("tenant_key", tenant)
  if (migrationReady) query=query.eq("environment","homologacao")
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
  const { db, workspace, tenant, args, migrationReady } = await scope(session, workspaceId, config.environment)
  if (config.environment === "producao") {
    if (!migrationReady) throw new NfseError("Instale a atualização fiscal de ambientes antes de usar produção.",503)
    const reference=productionReference(workspace.state)
    if (!reference) throw new NfseError("Importe uma NFS-e própria de produção com série e número DPS.")
    if (config.productionReferenceKey !== reference.key || config.series !== reference.series) throw new NfseError("A referência de produção mudou. Atualize e confira os dados.",409)
  }
  let cipher: string | null = null, metadata = null
  if (certificate) {
    const pfx = Buffer.from(certificate.base64, "base64"), inspected = inspectCertificate(pfx, certificate.password, workspace.state.company.document)
    cipher = sealCertificate({ pfx: pfx.toString("base64"), password: certificate.password }, workspaceId, tenant); metadata = inspected.metadata
  }
  const saved = await db.rpc(migrationReady ? "finance_nfse_save_v2" : "finance_nfse_save", { ...args, p_config: config, p_next: Number(nextNumber), p_cipher: cipher, p_metadata: metadata, p_remove: remove })
  check(saved.error)
  return nfseStatus(session, workspaceId, config.environment)
}
export async function prepareNfse(session: AppSession, workspaceId: string, kind: "sale" | "draft", sourceId: string, rawAddress: unknown, requestId: string, environment: FiscalEnvironment = "homologacao") {
  const { db, workspace, settings, tenant, args, migrationReady } = await scope(session, workspaceId, environment)
  if (environment === "producao" && !migrationReady) throw new NfseError("Instale a atualização fiscal de ambientes antes de usar produção.",503)
  if (!settings?.certificate_cipher) throw new NfseError("Cadastre o certificado A1 antes de preparar a DPS.")
  if (!settings.config) throw new NfseError("Salve a configuração deste ambiente antes de preparar a DPS.")
  const config = fiscalConfigSchema.parse(settings.config), address = nationalAddressSchema.parse(rawAddress), source = sourceFromState(workspace.state, kind, sourceId)
  if (config.environment !== environment) throw new NfseError("Salve a configuração deste ambiente antes de preparar a DPS.")
  if (environment === "producao") {
    const reference=productionReference(workspace.state)
    if (!reference || config.productionReferenceKey !== reference.key || config.series !== reference.series) throw new NfseError("Confira e salve a referência atual de produção.",409)
  }
  // Validate business fields before reserving a number in the selected environment.
  buildDps(workspace.state, config, source, address, String(settings.next_number))
  const credentials = openCertificate(settings.certificate_cipher, workspaceId, tenant), inspected = inspectCertificate(Buffer.from(credentials.pfx, "base64"), credentials.password, workspace.state.company.document)
  const hash = fingerprint(source, address, { config, company: workspace.state.company }, inspected.metadata.fingerprint)
  const attempt = await reserveFreshAttempt(requestId, async () => {
    const reserved = await db.rpc(migrationReady ? "finance_nfse_reserve_v2" : "finance_nfse_reserve", { ...args, ...(migrationReady ? {p_environment:environment} : {}), p_request: requestId, p_source_kind: kind, p_source_id: sourceId, p_hash: hash, p_summary: { ...source, address, environment, layout: "1.02" } })
    check(reserved.error)
    return reserved.data
  }, async id => {
    const replaced = await db.from("finance_nfse_attempts").update({ status: "superseded", updated_at: new Date().toISOString() }).eq("id", id).eq("workspace_id", workspaceId).eq("tenant_key", tenant).eq("status", "rejected")
    check(replaced.error)
  })
  if (attempt.status !== "preparing" || attempt.request_id !== requestId) return nfseStatus(session, workspaceId, environment)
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
  return nfseStatus(session, workspaceId, environment)
}
export async function executeNfse(session: AppSession, workspaceId: string, attemptId: string, action: "transmit" | "consult", environment: FiscalEnvironment = "homologacao", confirmation = "") {
  const { db, workspace, settings, tenant, args, migrationReady } = await scope(session, workspaceId, environment)
  if (environment === "producao" && !migrationReady) throw new NfseError("Instale a atualização fiscal de ambientes antes de usar produção.",503)
  if (!settings?.certificate_cipher) throw new NfseError("Certificado não cadastrado.")
  const selected = await db.from("finance_nfse_attempts").select("*").eq("id", attemptId).eq("workspace_id", workspaceId).eq("tenant_key", tenant).maybeSingle()
  check(selected.error); const attempt = selected.data
  if (!attempt || (attempt.environment || "homologacao") !== environment) throw new NfseError("DPS não encontrada nesta empresa.", 404)
  const config = fiscalConfigSchema.parse(settings.config), credentials = openCertificate(settings.certificate_cipher, workspaceId, tenant), pfx = Buffer.from(credentials.pfx, "base64")
  const inspected = inspectCertificate(pfx, credentials.password, workspace.state.company.document)
  if (action === "transmit") {
    if (confirmation !== (environment === "producao" ? "EMITIR EM PRODUCAO" : "EMITIR EM HOMOLOGACAO")) throw new NfseError("Confirme explicitamente a emissão no ambiente selecionado.")
    if (config.environment !== environment) throw new NfseError("A configuração não pertence ao ambiente desta DPS.")
    const source = sourceFromState(workspace.state, attempt.source_kind, attempt.source_id)
    if (fingerprint(source, attempt.summary.address, { config, company: workspace.state.company }, inspected.metadata.fingerprint) !== attempt.source_hash) throw new NfseError("Os dados ou o certificado mudaram após a preparação. Prepare uma nova DPS antes de transmitir.", 409)
    if (!attempt.request_xml || !attempt.request_xml.includes(`<tpAmb>${environment === "producao" ? "1" : "2"}</tpAmb>`)) throw new NfseError("O ambiente do XML não corresponde à emissão selecionada.")
    await validateDps(attempt.request_xml)
  }
  const started = await db.rpc(migrationReady ? "finance_nfse_start_v2" : "finance_nfse_start", { ...args, p_attempt: attemptId, p_action: action, ...(migrationReady ? {p_environment:environment,p_confirmation:confirmation} : {}) })
  check(started.error)
  let result
  try {
    const expected = { environment, requestXml:attempt.request_xml, dpsId: attempt.dps_id, document: workspace.state.company.document.replace(/\D/g, "") }
    result = action === "transmit" ? await transmitDps(attempt.request_xml, { pfx, password: credentials.password }, expected) : await consultDps({ pfx, password: credentials.password }, expected)
  } catch (error) {
    result = { status: "unknown", xml: "", key: "", errors: [error instanceof NfseError ? error.message : "A SEFIN não confirmou o processamento. Consulte a DPS."] }
  }
  const finished = await finishFiscalAttempt(db, { ...args, p_attempt: attemptId, p_token: started.data }, result)
  if (!finished) throw new NfseError("O resultado está sendo conciliado. Atualize e consulte a DPS.", 409)
  return nfseStatus(session, workspaceId, environment)
}
export async function nfseXml(session: AppSession, workspaceId: string, attemptId: string) {
  await loadWorkspace(session, workspaceId)
  const result = await getSupabaseServerClient().from("finance_nfse_attempts").select("response_xml,status").eq("workspace_id", workspaceId).eq("tenant_key", financeTenantKey(session)).eq("id", attemptId).maybeSingle()
  check(result.error)
  if (result.data?.status !== "authorized" || !result.data.response_xml) throw new NfseError("XML autorizado ainda não disponível.", 404)
  return result.data.response_xml as string
}
