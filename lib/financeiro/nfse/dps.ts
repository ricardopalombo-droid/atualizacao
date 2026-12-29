import { SignedXml } from "xml-crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { validateXML } from "xmllint-wasm"
import { validNumericCnpj } from "../cnpj"
import { validRecipientDocument } from "../whatsapp-ai"
import { fiscalConfigSchema, nationalAddressSchema, NFSE_NAMESPACE, NfseError, type FiscalConfig, type FiscalSource, type NationalAddress } from "./types"
import type { FinanceState } from "../model"
import { dpsEmissionTime } from "./emission-time"
export const xmlEscape = (value: string) => value.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]!))
const tag = (name: string, value: string) => `<${name}>${xmlEscape(value)}</${name}>`
export function sourceFromState(state: FinanceState, kind: "sale" | "draft", id: string): FiscalSource {
  if (kind === "draft") {
    const d = state.invoiceDrafts.find(d => d.id === id)
    if (!d) throw new NfseError("Rascunho não encontrado nesta empresa.", 404)
    if (d.saleId) throw new NfseError("Este pedido já foi convertido em venda. Selecione a venda correspondente para evitar duplicidade.")
    return { kind, id, recipientName: d.recipientName, recipientDocument: d.recipientDocument.replace(/\D/g, ""), recipientEmail: d.recipientEmail || "", description: d.description, amount: d.amountCents, competence: d.competence, serviceCode: "", municipalServiceCode: "", nbs: "" }
  }
  const sale = state.sales.find(s => s.id === id && s.kind === "servico"), contact = state.contacts.find(c => c.id === sale?.contactId && c.active)
  if (!sale || !contact) throw new NfseError("Venda de serviço ou tomador não encontrado nesta empresa.", 404)
  if (sale.lines.length !== 1 || sale.discount || sale.lines.some(l => l.discount)) throw new NfseError("O conector aceita um serviço por nota, sem descontos. Revise o pedido antes de transmitir.")
  const item = state.items.find(i => i.id === sale.lines[0].itemId && i.kind === "servico" && i.active)
  if (!item) throw new NfseError("Serviço não encontrado ou inativo.")
  return { kind, id, recipientName: contact.name, recipientDocument: contact.document.replace(/\D/g, ""), recipientEmail: contact.email, description: sale.lines[0].description, amount: sale.total, competence: sale.competence, serviceCode: item.serviceCode, municipalServiceCode: item.municipalCode, nbs: item.nbs }
}
export function fiscalPendencies(state: FinanceState, config: FiscalConfig) {
  const list: string[] = []
  if (!validNumericCnpj(state.company.document)) list.push("CNPJ válido do emitente")
  if (config.sendMunicipalRegistration && !state.company.municipalRegistration) list.push("inscrição municipal no cadastro da empresa")
  if (!config.municipalCode) list.push("código IBGE do emitente")
  if (!config.serviceCityCode) list.push("código IBGE da prestação")
  if (!config.specialRegime) list.push("regime especial de tributação")
  if (!config.issTaxation) list.push("tributação do ISSQN")
  if (!config.issRetention) list.push("retenção do ISSQN")
  if (state.company.taxRegime === "simples" && !config.simplesRegime) list.push("regime de apuração no Simples Nacional")
  return list
}
export function buildDps(state: FinanceState, inputConfig: FiscalConfig, source: FiscalSource, address: NationalAddress, number: string, now = new Date()) {
  const config = fiscalConfigSchema.parse(inputConfig), recipientAddress = nationalAddressSchema.parse(address), pending = fiscalPendencies(state, config)
  const nationalCode = source.serviceCode || config.nationalServiceCode, municipalCode = source.municipalServiceCode || config.municipalServiceCode, nbs = source.nbs || config.nbs
  if (!/^\d{6}$/.test(nationalCode)) pending.push("código de tributação nacional do serviço (6 dígitos)")
  if (!validRecipientDocument(source.recipientDocument)) pending.push("CPF/CNPJ válido do tomador")
  if (pending.length) throw new NfseError(`Complete: ${pending.join("; ")}.`)
  if (!/^[1-9]\d{0,14}$/.test(number)) throw new NfseError("Número da DPS inválido.")
  if (!source.amount || !Number.isSafeInteger(source.amount) || source.amount < 0) throw new NfseError("Valor do serviço inválido.")
  if (config.issTaxation !== "1" || config.specialRegime !== "0") throw new NfseError("O conector aceita operação tributável sem regime especial. Demais enquadramentos exigem implementação específica.")
  if (state.company.taxRegime === "presumido" || state.company.taxRegime === "real") throw new NfseError("O conector está preparado para MEI e Simples Nacional. Tributos federais do regime normal ainda precisam ser implementados.")
  if (config.issRetention === "3") throw new NfseError("Retenção por intermediário ainda não disponível nesta versão.")
  const needsRtc = source.competence >= "2027-01-01"
  if (needsRtc && !config.ibsCbsEnabled) throw new NfseError("Informe a classificação de IBS/CBS para a competência a partir de 2027.")
  if (config.ibsCbsEnabled && (!config.ibsCbsCst || !config.ibsCbsClass || !config.operationIndicator)) throw new NfseError("Complete CST, classificação tributária e indicador de operação do IBS/CBS.")
  const document = state.company.document.replace(/\D/g, ""), id = `DPS${config.municipalCode}2${document}${config.series.padStart(5, "0")}${number.padStart(15, "0")}`
  const sn = state.company.taxRegime === "mei" ? "2" : "3"
  const reg = tag("opSimpNac", sn) + (sn === "3" ? tag("regApTribSN", config.simplesRegime) : "") + tag("regEspTrib", config.specialRegime)
  const end = `<end><endNac>${tag("cMun", recipientAddress.municipalCode)}${tag("CEP", recipientAddress.postalCode)}</endNac>${tag("xLgr", recipientAddress.street)}${tag("nro", recipientAddress.number)}${recipientAddress.complement ? tag("xCpl", recipientAddress.complement) : ""}${tag("xBairro", recipientAddress.district)}</end>`
  const tomador = tag(source.recipientDocument.length === 14 ? "CNPJ" : "CPF", source.recipientDocument) + tag("xNome", source.recipientName) + end + (source.recipientEmail ? tag("email", source.recipientEmail) : "")
  const rateRequired = config.issRetention !== "1" || (sn === "3" && config.simplesRegime !== "1")
  if (rateRequired && !config.issRate) throw new NfseError("Informe a alíquota do ISSQN para retenção ou ISS fora do Simples.")
  const tribMun = tag("tribISSQN", config.issTaxation) + tag("tpRetISSQN", config.issRetention) + (rateRequired ? tag("pAliq", Number(config.issRate).toFixed(2)) : "")
  if (config.totalTaxMode === "simples" && !config.totalTaxRate) throw new NfseError("Informe o percentual total de tributos do Simples.")
  const totTrib = config.totalTaxMode === "simples" ? tag("pTotTribSN", Number(config.totalTaxRate).toFixed(2)) : tag("indTotTrib", "0")
  const rtc = config.ibsCbsEnabled ? `<IBSCBS>${tag("indFinal", config.personalUse)}${tag("cIndOp", config.operationIndicator)}<valores><trib>${tag("CST", config.ibsCbsCst)}${tag("cClassTrib", config.ibsCbsClass)}</trib></valores></IBSCBS>` : ""
  const xml = `<?xml version="1.0" encoding="UTF-8"?><DPS xmlns="${NFSE_NAMESPACE}" versao="1.02"><infDPS Id="${id}">${tag("tpAmb", config.environment === "producao" ? "1" : "2")}${tag("dhEmi", dpsEmissionTime(now))}${tag("verAplic", "PalSys_1.0")}${tag("serie", config.series)}${tag("nDPS", number)}${tag("dCompet", source.competence)}${tag("tpEmit", "1")}${tag("finNFSe", "0")}${tag("cLocEmi", config.municipalCode)}<prest>${tag("CNPJ", document)}${config.sendMunicipalRegistration ? tag("IM", state.company.municipalRegistration) : ""}<regTrib>${reg}</regTrib></prest><toma>${tomador}</toma>${tag("indDest", "0")}<serv><locPrest>${tag("cLocPrestacao", config.serviceCityCode)}</locPrest><cServ>${tag("cTribNac", nationalCode)}${municipalCode ? tag("cTribMun", municipalCode) : ""}${nbs ? tag("cNBS", nbs) : ""}${tag("xDescServ", source.description)}</cServ></serv><valores><vServPrest>${tag("vServ", (source.amount / 100).toFixed(2))}</vServPrest><trib><tribMun>${tribMun}</tribMun><totTrib>${totTrib}</totTrib></trib></valores>${rtc}</infDPS></DPS>`
  return { id, xml }
}
export function signDps(xml: string, privateKey: string, certPem: string) {
  const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
  const signature = new SignedXml({ privateKey, publicCert: certPem, signatureAlgorithm: "http://www.w3.org/2000/09/xmldsig#rsa-sha1", canonicalizationAlgorithm: c14n })
  signature.addReference({ xpath: "//*[local-name()='infDPS']", transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", c14n], digestAlgorithm: "http://www.w3.org/2000/09/xmldsig#sha1" })
  signature.computeSignature(xml, { location: { reference: "//*[local-name()='DPS']", action: "append" } })
  return signature.getSignedXml()
}
let schemas: Promise<{ fileName: string; contents: string }[]> | undefined
export async function validateDps(xml: string) {
  schemas ||= Promise.all(["DPS_v1.02.xsd", "tiposComplexos_v1.02.xsd", "tiposSimples_v1.02.xsd", "xmldsig-core-schema.xsd"].map(async fileName => ({ fileName, contents: await readFile(path.join(process.cwd(), "lib/financeiro/nfse/xsd", fileName), "utf8") })))
  const files = await schemas, result = await validateXML({ xml: [{ fileName: "dps.xml", contents: xml }], schema: [files[0]], preload: files.slice(1), maxMemoryPages: 1024 })
  if (!result.valid) throw new NfseError("A DPS não passou no esquema oficial: " + result.errors.slice(0, 3).map(e => e.message).join("; ").slice(0, 1200))
}
