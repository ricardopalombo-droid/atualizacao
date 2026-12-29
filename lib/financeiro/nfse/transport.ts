import https from "node:https"
import { XMLParser } from "fast-xml-parser"
import { gzipSync, gunzipSync } from "node:zlib"
import { parseInvoiceXml } from "../invoice-import"
import { HOMOLOGATION_URL, PRODUCTION_URL, NfseError, type FiscalEnvironment } from "./types"
import { validNfseAccessKey } from "./access-key"

export type HttpResult = { status: number; data: Record<string, unknown> }
export type NationalClient = (route: string, credentials: { pfx: Buffer; password: string }, body?: unknown) => Promise<HttpResult>
export const nationalEndpoint = (environment: FiscalEnvironment) => environment === "producao" ? PRODUCTION_URL : HOMOLOGATION_URL
export const clientForEnvironment = (environment: FiscalEnvironment): NationalClient => (route, credentials, body) => new Promise((resolve, reject) => {
  if (!/^\/(nfse(?:\/[0-9A-Z]{50})?|dps\/(?:DPS)?[0-9]{42})$/.test(route) || (route.startsWith("/nfse/") && !validNfseAccessKey(route.slice(6)))) { reject(new NfseError("Operação fiscal inválida.")); return }
  const url = new URL(nationalEndpoint(environment) + route), payload = body ? JSON.stringify(body) : undefined
  const request = https.request(url, { method: payload ? "POST" : "GET", pfx: credentials.pfx, passphrase: credentials.password, rejectUnauthorized: true, minVersion: "TLSv1.2", headers: { Accept: "application/json", ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}) } }, response => {
    const chunks: Buffer[] = []; let bytes = 0
    response.on("data", chunk => { bytes += chunk.length; if (bytes > 2_000_000) request.destroy(new Error("response_limit")); else chunks.push(chunk) })
    response.on("end", () => {
      try { resolve({ status: response.statusCode || 502, data: JSON.parse(Buffer.concat(chunks).toString("utf8")) }) }
      catch { reject(new NfseError(`A SEFIN retornou HTTP ${response.statusCode || 502} sem JSON válido. Consulte esta DPS antes de outro envio.`, 502)) }
    })
  })
  request.setTimeout(22000, () => request.destroy(new Error("timeout")))
  request.on("error", () => reject(new NfseError("Não foi possível confirmar a resposta da SEFIN. Consulte a DPS para evitar emissão repetida.", 502)))
  request.end(payload)
})
export const nationalRequest = clientForEnvironment("homologacao")
type ExpectedNfse = { dpsId: string; document: string; environment?: FiscalEnvironment; requestXml?: string }
const xmlParser = () => new XMLParser({ ignoreAttributes:false, attributeNamePrefix:"@", removeNSPrefix:true, parseTagValue:false, parseAttributeValue:false })
function canonical(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.map(v=>JSON.parse(canonical(v))))
  if (value && typeof value === "object") return JSON.stringify(Object.fromEntries(Object.entries(value).filter(([k])=>!k.startsWith("@xmlns")).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,JSON.parse(canonical(v))])))
  return JSON.stringify(value)
}
function field(data: unknown, name: string): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined
  return Object.entries(data).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]
}
export function responseErrors(data: Record<string, unknown>) {
  const errors = field(data, "erros"), single = field(data, "erro")
  const values = Array.isArray(errors) ? errors : single && typeof single === "object" ? [single] : []
  return values.slice(0, 10).map(value => {
    const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
    return `${String(field(v, "codigo") || "Rejeição").slice(0, 30)}: ${String(field(v, "descricao") || field(v, "mensagem") || "Confira as regras cadastrais e fiscais.").slice(0, 400)}`
  })
}
export function authorizedXml(data: Record<string, unknown>, expected: ExpectedNfse) {
  const compressed = field(data, "nfseXmlGZipB64"), key = field(data, "chaveAcesso")
  if (typeof compressed !== "string" || compressed.length > 2_000_000 || !validNfseAccessKey(key)) throw new NfseError("A resposta não confirma a NFS-e: chave de acesso ou XML ausente/inválido. Consulte esta DPS antes de outro envio.", 502)
  let xml: string
  try { xml = gunzipSync(Buffer.from(compressed, "base64"), { maxOutputLength: 1_000_000 }).toString("utf8") }
  catch { throw new NfseError("XML de resposta inválido. Consulte a DPS.", 502) }
  const doc = parseInvoiceXml(xml, "nfse.xml")
  const tree = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false }).parse(xml)
  const dps = tree.NFSe?.infNFSe?.DPS?.infDPS
  if (doc.environment !== (expected.environment || "homologacao") || doc.issuer.document !== expected.document || doc.externalKey !== `nfse:${key}` || dps?.["@Id"] !== expected.dpsId || dps?.prest?.CNPJ !== expected.document) throw new NfseError("A resposta não corresponde à DPS e ao ambiente desta empresa.", 502)
  if (expected.environment === "producao") {
    if (!expected.requestXml || /<!DOCTYPE|<!ENTITY/i.test(expected.requestXml)) throw new NfseError("XML da DPS original necessário para conferir a autorização.",502)
    const original=xmlParser().parse(expected.requestXml)?.DPS?.infDPS
    if (!original || canonical(original)!==canonical(dps)) throw new NfseError("A NFS-e localizada tem dados diferentes da DPS preparada. Confira a emissão na SEFIN.",502)
  }
  return { xml, key, number: doc.number }
}
export async function transmitDps(xml: string, credentials: { pfx: Buffer; password: string }, expected: ExpectedNfse, client = clientForEnvironment(expected.environment || "homologacao")) {
  const expectedEnvironment=expected.environment || "homologacao"
  if (!xml.includes(`<tpAmb>${expectedEnvironment === "producao" ? "1" : "2"}</tpAmb>`)) throw new NfseError("O ambiente da DPS não corresponde ao destino do envio.")
  const result = await client("/nfse", credentials, { dpsXmlGZipB64: gzipSync(xml).toString("base64") })
  if (result.status >= 200 && result.status < 300) return { status: "authorized" as const, ...authorizedXml(result.data, expected), errors: [] }
  return { status: [400, 401, 403, 404, 422].includes(result.status) ? "rejected" as const : "unknown" as const, xml: "", key: "", number: "", errors: responseErrors(result.data).length ? responseErrors(result.data) : ["A SEFIN recusou ou não confirmou o envio. Confira cadastro, certificado e parâmetros do município."] }
}
export async function consultDps(credentials: { pfx: Buffer; password: string }, expected: ExpectedNfse, client = clientForEnvironment(expected.environment || "homologacao")) {
  if (!/^DPS[0-9]{42}$/.test(expected.dpsId)) throw new NfseError("Identificador da DPS inválido para consulta.")
  let dps = await client(`/dps/${expected.dpsId}`, credentials)
  // Compatibility between API versions: only repeat a GET when the identifier
  // was refused/not found. Never recreate or retransmit the DPS to recover it.
  if ([400, 404].includes(dps.status)) dps = await client(`/dps/${expected.dpsId.slice(3)}`, credentials)
  const key = field(dps.data, "chaveAcesso"), errors = responseErrors(dps.data)
  if (dps.status !== 200) throw new NfseError(`Consulta da DPS: HTTP ${dps.status}. ${errors.join("; ") || (dps.status === 404 ? "A SEFIN não localizou uma NFS-e para o identificador consultado." : "A SEFIN recusou ou não concluiu a consulta.")} Não é feito reenvio automático.`, 409)
  if (!validNfseAccessKey(key)) {
    const fields = dps.data && typeof dps.data === "object" ? Object.keys(dps.data).filter(k => /^[a-zA-Z][a-zA-Z0-9_]{0,49}$/.test(k)).slice(0, 15).join(", ") : "resposta sem objeto JSON"
    throw new NfseError(`Consulta da DPS: HTTP 200, sem chave de acesso válida no retorno. Campos recebidos: ${fields || "nenhum"}. Não é feito reenvio automático.`, 502)
  }
  const nfse = await client(`/nfse/${key}`, credentials)
  if (nfse.status !== 200) throw new NfseError(`Consulta do XML: HTTP ${nfse.status}. ${responseErrors(nfse.data).join("; ") || "Não foi possível obter o XML da NFS-e localizada."} Consulte novamente esta DPS.`, 502)
  const returnedKey = field(nfse.data, "chaveAcesso")
  if (returnedKey !== undefined && returnedKey !== key) throw new NfseError("A consulta retornou uma chave diferente da NFS-e localizada. Consulte esta DPS novamente.", 502)
  return { status: "authorized" as const, ...authorizedXml({ ...nfse.data, chaveAcesso: key }, expected), errors: [] }
}
