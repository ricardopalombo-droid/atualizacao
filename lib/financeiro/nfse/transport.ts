import https from "node:https"
import { XMLParser } from "fast-xml-parser"
import { gzipSync, gunzipSync } from "node:zlib"
import { parseInvoiceXml } from "../invoice-import"
import { HOMOLOGATION_URL, NfseError } from "./types"

export type HttpResult = { status: number; data: Record<string, unknown> }
export type NationalClient = (route: string, credentials: { pfx: Buffer; password: string }, body?: unknown) => Promise<HttpResult>
export const nationalRequest: NationalClient = (route, credentials, body) => new Promise((resolve, reject) => {
  if (!/^\/(nfse(?:\/\d{50})?|dps\/DPS[0-9]{42})$/.test(route)) { reject(new NfseError("Operação fiscal inválida.")); return }
  const url = new URL(HOMOLOGATION_URL + route), payload = body ? JSON.stringify(body) : undefined
  const request = https.request(url, { method: payload ? "POST" : "GET", pfx: credentials.pfx, passphrase: credentials.password, rejectUnauthorized: true, minVersion: "TLSv1.2", headers: { Accept: "application/json", ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}) } }, response => {
    const chunks: Buffer[] = []; let bytes = 0
    response.on("data", chunk => { bytes += chunk.length; if (bytes > 2_000_000) request.destroy(new Error("response_limit")); else chunks.push(chunk) })
    response.on("end", () => {
      try { resolve({ status: response.statusCode || 502, data: JSON.parse(Buffer.concat(chunks).toString("utf8")) }) }
      catch { reject(new NfseError("A SEFIN não retornou uma resposta JSON válida. Consulte a DPS antes de tentar outro envio.", 502)) }
    })
  })
  request.setTimeout(22000, () => request.destroy(new Error("timeout")))
  request.on("error", () => reject(new NfseError("Não foi possível confirmar a resposta da SEFIN. Consulte a DPS para evitar emissão repetida.", 502)))
  request.end(payload)
})
export function responseErrors(data: Record<string, unknown>) {
  const values = Array.isArray(data.erros) ? data.erros : Array.isArray(data.Erros) ? data.Erros : []
  return values.slice(0, 10).map(value => {
    const v = value && typeof value === "object" ? value as Record<string, unknown> : {}
    return `${String(v.Codigo || v.codigo || "Rejeição").slice(0, 30)}: ${String(v.Descricao || v.descricao || v.Mensagem || "Confira as regras cadastrais e fiscais.").slice(0, 400)}`
  })
}
export function authorizedXml(data: Record<string, unknown>, expected: { dpsId: string; document: string }) {
  const compressed = data.nfseXmlGZipB64, key = data.chaveAcesso
  if (typeof compressed !== "string" || compressed.length > 2_000_000 || typeof key !== "string" || !/^\d{50}$/.test(key)) throw new NfseError("A resposta não confirma a NFS-e. Consulte a DPS antes de outro envio.", 502)
  let xml: string
  try { xml = gunzipSync(Buffer.from(compressed, "base64"), { maxOutputLength: 1_000_000 }).toString("utf8") }
  catch { throw new NfseError("XML de resposta inválido. Consulte a DPS.", 502) }
  const doc = parseInvoiceXml(xml, "nfse-homologacao.xml")
  const tree = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false }).parse(xml)
  const dps = tree.NFSe?.infNFSe?.DPS?.infDPS
  if (doc.environment !== "homologacao" || doc.issuer.document !== expected.document || doc.externalKey !== `nfse:${key}` || dps?.["@Id"] !== expected.dpsId || dps?.prest?.CNPJ !== expected.document) throw new NfseError("A resposta não corresponde à DPS de homologação desta empresa.", 502)
  return { xml, key, number: doc.number }
}
export async function transmitDps(xml: string, credentials: { pfx: Buffer; password: string }, expected: { dpsId: string; document: string }, client = nationalRequest) {
  const result = await client("/nfse", credentials, { dpsXmlGZipB64: gzipSync(xml).toString("base64") })
  if (result.status >= 200 && result.status < 300) return { status: "authorized" as const, ...authorizedXml(result.data, expected), errors: [] }
  return { status: [400, 401, 403, 404, 422].includes(result.status) ? "rejected" as const : "unknown" as const, xml: "", key: "", number: "", errors: responseErrors(result.data).length ? responseErrors(result.data) : ["A SEFIN recusou ou não confirmou o envio. Confira cadastro, certificado e parâmetros do município."] }
}
export async function consultDps(credentials: { pfx: Buffer; password: string }, expected: { dpsId: string; document: string }, client = nationalRequest) {
  const dps = await client(`/dps/${expected.dpsId}`, credentials)
  if (dps.status !== 200 || typeof dps.data.chaveAcesso !== "string" || !/^\d{50}$/.test(dps.data.chaveAcesso)) throw new NfseError("A SEFIN ainda não confirmou uma NFS-e para esta DPS. Não é feito reenvio automático.", 409)
  const nfse = await client(`/nfse/${dps.data.chaveAcesso}`, credentials)
  if (nfse.status !== 200) throw new NfseError("Não foi possível consultar o XML autorizado. Tente consultar novamente.", 502)
  return { status: "authorized" as const, ...authorizedXml({ ...nfse.data, chaveAcesso: dps.data.chaveAcesso }, expected), errors: [] }
}
