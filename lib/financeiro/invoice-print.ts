import type { ImportedInvoice } from "./model"
import qrcode from "qrcode-generator"
import { XMLParser, XMLValidator } from "fast-xml-parser"
import { validNfseAccessKey } from "./nfse/access-key"

const escape = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
function mirrorInvoiceHtml(doc: ImportedInvoice) {
  const money = (v: number | null) => v === null ? "-" : (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  const decimalMoney = (v: string) => v && /^\d+(\.\d+)?$/.test(v) ? money(Math.round(Number(v) * 100)) : "-"
  const date = (v: string) => v ? v.slice(0, 10).split("-").reverse().join("/") + (v.length > 10 ? ` ${v.slice(11, 19)}` : "") : "-"
  const field = (label: string, value: unknown, wide = false) => `<div class="field${wide ? " wide" : ""}"><b>${escape(label)}</b><span>${escape(value || "-")}</span></div>`
  const section = (title: string, content: string) => `<section><h2>${escape(title)}</h2><div class="grid">${content}</div></section>`
  const party = (p: ImportedInvoice["issuer"]) => field("CNPJ / CPF / NIF", p.document) + field("Inscrição municipal", p.municipalRegistration) + field("Telefone", p.phone) + field("Nome / nome empresarial", p.name, true) + field("Município / UF", [p.city, p.state].filter(Boolean).join(" / ")) + field("Código IBGE / CEP", [p.municipalCode, p.postalCode].filter(Boolean).join(" / ")) + field("Endereço", p.address, true) + field("E-mail", p.email)
  const d = doc.details
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Conferência ${escape(doc.kind.toUpperCase())} ${escape(doc.number)}</title><style>
    @page{size:A4 portrait;margin:10mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#111;background:white;margin:0;padding:8mm;font-size:8pt}.paper{max-width:190mm;margin:auto}.header{display:flex;justify-content:space-between;gap:8mm;border-bottom:1px solid #111;padding:0 0 3mm}.brand{font-size:18pt;font-weight:bold;color:#14253f}.brand small{display:block;font-size:9pt;color:#555}h1{font-size:13pt;margin:0 0 2mm;text-align:right}.subtitle{text-align:right;font-size:8pt}.notice{border:1px solid #555;padding:2mm;font-size:8pt;margin:2mm 0}.key{overflow-wrap:anywhere}section{border-top:1px solid #111;margin-top:1.3mm;break-inside:avoid}h2{font-size:8pt;margin:1mm 0;text-transform:uppercase}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1.4mm}.field{min-width:0}.field b{font-size:6.5pt;display:block;text-transform:uppercase;margin-bottom:.7mm}.field span{display:block;overflow-wrap:anywhere;white-space:pre-wrap;line-height:1.25}.wide{grid-column:span 2}.description{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.35}footer{margin-top:5mm;border-top:1px solid #777;padding-top:2mm;font-size:7pt;color:#444}@media print{body{padding:0}.paper{max-width:none}}
  </style></head><body><main class="paper"><header class="header"><div class="brand">PalSys Flow<small>Gestão financeira</small></div><div><h1>Espelho de conferência da ${escape(doc.kind.toUpperCase())}</h1><div class="subtitle">Representação dos dados importados do XML</div></div></header>
  <p class="notice"><strong>CONFERÊNCIA - NÃO É O DANFSe / DANFE OFICIAL.</strong> Esta impressão não valida assinatura, autorização, cancelamento ou situação atual da nota. Campos ausentes no XML são exibidos com traço.</p>
  <div class="key">${field("Chave / identificação do documento", doc.externalKey.replace(/^(nfse|nfe):/, ""))}</div>
  ${section("Identificação do documento", field("Número da nota", doc.number) + field("Competência", date(doc.competence)) + field("Emissão da nota", date(doc.issuedTime || doc.issuedAt)) + field("Número da DPS", doc.dpsNumber) + field("Série da DPS", doc.dpsSeries) + field("Emissão da DPS", date(d.dpsIssuedTime)) + field("Ambiente", doc.environment) + field("Código de situação no XML", d.statusCode) + field("Série da NF-e", doc.series))}
  ${section("Prestador / fornecedor", party(doc.issuer))}${section("Tomador / destinatário", party(doc.recipient))}
  ${section("Serviço / operação", field("Código de tributação nacional / municipal", [d.serviceCode, d.municipalServiceCode].filter(Boolean).join(" / ")) + field("Código NBS", d.nbs) + field("Local da prestação", d.serviceCity))}<p class="description">${escape(doc.description || "-")}</p>
  ${section("Tributação municipal - valores do XML", field("Tipo de tributação ISSQN (código)", d.issTaxType) + field("Município de incidência", d.taxCity) + field("Regime especial (código)", d.specialRegime) + field("Base de cálculo ISSQN", decimalMoney(d.issBase)) + field("Alíquota aplicada (%)", d.issRate) + field("Retenção ISSQN (código)", d.issWithheld) + field("ISSQN apurado", decimalMoney(d.issValue)))}
  ${section("Tributação federal - valores do XML", field("IRRF", decimalMoney(d.irrf)) + field("Contribuição previdenciária retida", decimalMoney(d.inss)) + field("CSLL", decimalMoney(d.csll)) + field("PIS", decimalMoney(d.pis)) + field("COFINS", decimalMoney(d.cofins)))}
  ${section("Simples Nacional - informações do XML", field("Opção pelo Simples (código)", d.simplesCode) + field("Regime de apuração (código)", d.simplesRegime) + field("Alíquota efetiva total (%)", d.simplesRate))}
  ${section("Valor total da nota", field("Valor da operação / serviço", money(doc.amount)) + field("Desconto incondicionado", decimalMoney(d.unconditionalDiscount)) + field("Desconto condicionado", decimalMoney(d.conditionalDiscount)) + field("Total das retenções", decimalMoney(d.totalWithheld)) + field("Valor líquido da nota", money(doc.netAmount)))}
  ${section("Informações complementares", field("Informações do XML", d.additionalInfo, true))}<footer>PalSys Flow · Arquivo: ${escape(doc.fileName)} · Impressão para conferência. Utilize o documento oficial do emissor para fins fiscais.</footer></main></body></html>`
}

type XmlNode = Record<string, unknown>
export type DanfseOptions = { eventStatus?: "cancelada" | "substituida"; logoUrl?: string; municipalities?: Record<string, { name: string; uf: string }> }
const obj = (v: unknown): XmlNode => v && typeof v === "object" && !Array.isArray(v) ? v as XmlNode : {}
function node(v: unknown, ...path: string[]): unknown { for (const key of path) v = obj(v)[key]; return v }
const scalar = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v).trim() : ""
const tag = (v: unknown, ...path: string[]) => scalar(node(v, ...path))
const short = (v: string, n: number) => v.length > n ? `${v.slice(0, n - 3)}...` : v
const enumLabel = (value: string, labels: Record<string, string>) => value ? labels[value] ?? `Código ${value}` : ""
const decimalCents = (value: string): bigint | null => {
  const match = value.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/)
  if (!match) return null
  return (BigInt(match[2]) * BigInt(100) + BigInt((match[3] || "").padEnd(2, "0"))) * BigInt(match[1] ? -1 : 1)
}
const formatMoney = (value: bigint | null) => {
  if (value === null) return ""
  const positive = value < BigInt(0) ? -value : value
  return `${value < BigInt(0) ? "-" : ""}R$ ${(positive / BigInt(100)).toLocaleString("pt-BR")},${String(positive % BigInt(100)).padStart(2, "0")}`
}
const moneyTag = (v: string) => formatMoney(decimalCents(v))
const percent = (v: string) => /^\d+(?:\.\d+)?$/.test(v) ? `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} %` : ""
function sumPresent(values: string[], absolute = false) {
  const cents = values.map(decimalCents).filter((v): v is bigint => v !== null)
  if (!cents.length) return ""
  const sum = cents.reduce((a, b) => a + b, BigInt(0))
  return formatMoney(absolute && sum < BigInt(0) ? -sum : sum)
}
const displayDate = (v: string) => v ? v.slice(0, 10).split("-").reverse().join("/") + (v.length > 10 ? ` ${v.slice(11, 19)}` : "") : ""
function formatDocument(value: string) {
  if (/^\d{14}$/.test(value)) return value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")
  if (/^\d{11}$/.test(value)) return value.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")
  return value
}

export function nationalDanfseData(doc: ImportedInvoice) {
  if (doc.kind !== "nfse" || !doc.externalKey.startsWith("nfse:")) return null
  if (doc.xml.length > 200000 || /<!DOCTYPE|<!ENTITY/i.test(doc.xml) || XMLValidator.validate(doc.xml) !== true) return null
  const tree = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false }).parse(doc.xml)
  const find = (v: unknown): XmlNode | null => {
    for (const [key, value] of Object.entries(obj(v))) {
      if (key === "infNFSe") return obj(value)
      if (key !== "Signature" && value && typeof value === "object") { const found = find(value); if (found) return found }
    }
    return null
  }
  const inf = find(tree)
  if (!inf) return null
  const dps = obj(node(inf, "DPS", "infDPS")), key = tag(inf, "@Id").replace(/^NFS/, "")
  if (!validNfseAccessKey(key) || !["1", "2"].includes(tag(dps, "tpAmb"))) return null
  const consultationHost = tag(dps, "tpAmb") === "2" ? "www.producaorestrita.nfse.gov.br" : "www.nfse.gov.br"
  return { inf, dps, key, consultationUrl: `https://${consultationHost}/ConsultaPublica/?tpc=1&chave=${key}` }
}

function nationalDanfseHtml(data: NonNullable<ReturnType<typeof nationalDanfseData>>, options: DanfseOptions) {
  const { inf, dps, key, consultationUrl } = data
  const prest = obj(node(dps, "prest")), emit = obj(node(inf, "emit")), service = obj(node(dps, "serv")), values = obj(node(dps, "valores")), fiscalValues = obj(node(inf, "valores"))
  const municipal = obj(node(values, "trib", "tribMun")), federal = obj(node(values, "trib", "tribFed")), pisCofins = obj(node(federal, "piscofins")), regime = obj(node(prest, "regTrib"))
  const ibs = obj(node(inf, "IBSCBS")), ibsDps = obj(node(dps, "IBSCBS")), ibsValues = obj(node(ibs, "valores")), ibsTotals = obj(node(ibs, "totCIBS"))
  const snCode = tag(regime, "opSimpNac"), isSn = ["2", "3", "4"].includes(snCode)
  const field = (label: string, value: unknown, span = 1, className = "") => `<div class="field span-${span} ${className}"><b>${escape(label)}</b><span>${escape(value === "" || value === null || value === undefined ? "-" : value)}</span></div>`
  const title = (label: string) => `<h2>${escape(label)}</h2>`
  const row = (cells: string, className = "") => `<div class="row ${className}">${cells}</div>`
  const optionalRow = (values: string[], html: string) => values.some(Boolean) ? row(html) : ""
  const muni = (code: string, name = "", uf = "") => {
    const known = options.municipalities?.[code]
    return [name || known?.name || code, uf || known?.uf].filter(Boolean).join(" / ")
  }
  const location = (code: string, name: string, country = "") => [muni(code, name), country].filter(Boolean).join(" / ")
  function party(source: unknown, fallback: unknown = {}, emitter = false) {
    const value = (key: string) => tag(source, key) || tag(fallback, key)
    const address = node(source, "end") || node(source, "enderNac") || node(fallback, "enderNac") || {}
    const nac = node(address, "endNac") || address, ext = node(address, "endExt")
    const code = tag(nac, "cMun"), countryCode = tag(ext, "cPais")
    const city = ext ? [tag(ext, "xCidade"), tag(ext, "xEstProvReg"), countryCode].filter(Boolean).join(" / ") : muni(code, emitter ? tag(inf, "xLocEmi") : tag(address, "xMun"), tag(address, "UF"))
    const postal = tag(nac, "CEP") || tag(ext, "cEndPost")
    const phone = value("fone")
    return {
      document: formatDocument(value("CNPJ") || value("CPF") || value("NIF")), name: short(value("xNome"), 80), im: value("IM"),
      phone: phone.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3"), city: short(city, 40), postal: [code, /^\d{8}$/.test(postal) ? postal.replace(/^(\d{5})(\d{3})$/, "$1-$2") : postal].filter(Boolean).join(" / "),
      address: short([tag(address, "xLgr"), tag(address, "nro"), tag(address, "xCpl"), tag(address, "xBairro")].filter(Boolean).join(", "), 80), email: short(value("email"), 80),
    }
  }
  function partyBlock(label: string, source: unknown, fallback: unknown = {}, emitter = false) {
    const p = party(source, fallback, emitter)
    if (!p.document && !p.name) return `<section class="empty-party">${escape(label === "TOMADOR / ADQUIRENTE" ? "TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e" : `${label} NÃO IDENTIFICADO NA NFS-e`)}</section>`
    return `<section>${row(title(label) + field("CNPJ / CPF / NIF", p.document) + field("Indicador Municipal (Inscrição)", p.im) + field("Telefone", p.phone))}${row(field("Nome / Nome Empresarial", p.name, 2) + field("Município / Sigla UF", p.city) + field("Código IBGE / CEP", p.postal))}${row(field("Endereço", p.address, 2) + field("E-mail", p.email, 2))}${emitter ? row(field("Simples Nacional Na Data De Competência", short(enumLabel(snCode, { "1": "Não Optante", "2": "Optante - Microempreendedor Individual (MEI)", "3": "Optante - Microempresa ou Empresa de Pequeno Porte", "4": "Optante Pendente" }), 40)) + field("Regime De Apuração Tributária Pelo SN", short(enumLabel(tag(regime, "regApTribSN"), { "1": "Regime de apuração dos tributos federais e municipal pelo Simples Nacional", "2": "Tributos federais pelo SN e ISSQN conforme legislação municipal", "3": "Tributos federais e municipal conforme respectivas legislações" }), 80), 2) + field("Reg. Apur. Tributária Pelo SN Para IBS/CBS", enumLabel(tag(regime, "regApIBSCBSSN"), { "1": "IBS e CBS apurados pelo SN", "2": "CBS apurada pelo SN e IBS apurado pelo regime regular", "3": "IBS e CBS apurados pelo regime regular" }))) : ""}</section>`
  }
  const issuer = party(prest, emit, true)
  const qr = qrcode(0, "M"); qr.addData(consultationUrl, "Byte"); qr.make()
  const qrSvg = qr.createSvgTag({ cellSize: 2, margin: 8, scalable: true })
  const country = tag(node(service, "locPrest"), "cPaisPrestacao")
  const countryLabel = (value: string, code: string) => value === "BR" || value === "1058" || (!value && /^\d{7}$/.test(code)) ? "BR" : value
  const serviceCode = tag(service, "locPrest", "cLocPrestacao"), incidenceCode = tag(inf, "cLocIncid")
  const serviceText = tag(service, "cServ", "xDescServ")
  const ibsAdjustments = !Object.keys(ibsDps).length ? "" : sumPresent([tag(values, "vDescCondIncond", "vDescIncond"), tag(ibsValues, "vCalcAjusteBCIBSCBS"), tag(fiscalValues, "vISSQN"), tag(pisCofins, "vPis"), tag(pisCofins, "vCofins"), tag(values, "vAjusteBC", "vAjusteBCIBSCBSComExt")], true)
  const retainedPis = tag(pisCofins, "tpRetPisCofins") === "1"
  const socialWithheld = sumPresent([tag(federal, "vRetCSLL"), ...(retainedPis ? [tag(pisCofins, "vPis"), tag(pisCofins, "vCofins")] : [])])
  const totalIbs = tag(ibsTotals, "gIBS", "vIBSTot"), totalCbs = tag(ibsTotals, "gCBS", "vCBS")
  const ibsMunicipal = obj(node(ibsValues, "mun")), ibsState = obj(node(ibsValues, "uf")), cbsFederal = obj(node(ibsValues, "fed")), sn = obj(node(ibsTotals, "gTribSN"))
  const approx = obj(node(values, "trib", "totTrib")), approxMoney = obj(node(approx, "vTotTrib")), approxRate = obj(node(approx, "pTotTrib"))
  const approxText = tag(approx, "pTotTribSN") ? `Alíquota no Simples Nacional: ${percent(tag(approx, "pTotTribSN"))}` : `Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: ${moneyTag(tag(approxMoney, "vTotTribFed")) || percent(tag(approxRate, "pTotTribFed")) || "-"}; Estaduais: ${moneyTag(tag(approxMoney, "vTotTribEst")) || percent(tag(approxRate, "pTotTribEst")) || "-"}; Municipais: ${moneyTag(tag(approxMoney, "vTotTribMun")) || percent(tag(approxRate, "pTotTribMun")) || "-"}`
  const extra: string[] = []
  const add = (label: string, value: string) => { if (value) extra.push(`${label}: ${value}`) }
  add("Inf. Cont.", short(tag(service, "infoCompl", "xInfComp"), 1100))
  add("NFS-e Subst.", tag(dps, "subst", "chSubstda")); add("Doc. Ref.", tag(service, "infoCompl", "docRef"))
  for (const [label, source] of [["Inf. Obra", node(service, "obra")], ["Inf. Imóvel", node(ibsDps, "imovel")]] as const) {
    for (const [name, title] of [["cObra", "Cód. Obra"], ["cCIB", "CIB"], ["CEP", "CEP"], ["cEndPost", "CEP Ext."], ["inscImobFisc", "Insc. Imob."]] as const) add(`${label} - ${title}`, tag(source, name))
  }
  add("Cod. Evt.", tag(service, "atvEvento", "idAtvEvt")); add("Doc. Tec.", tag(service, "infoCompl", "idDocTec")); add("Núm. Ped.", tag(service, "infoCompl", "xPed"))
  const orderItems = node(service, "infoCompl", "gItemPed")
  for (const item of Array.isArray(orderItems) ? orderItems : [orderItems]) add("Item Ped.", tag(item, "xItemPed"))
  add("Inf. A. T. Mun.", tag(inf, "xOutInf"))
  const before2027 = !!tag(dps, "dCompet") && tag(dps, "dCompet").slice(0, 4) <= "2026"
  const status = enumLabel(tag(inf, "cStat"), { "100": "NFS-e Gerada", "102": "NFS-e de Decisão Judicial", "103": "NFS-e Avulsa", "107": "NFS-e MEI" })
  const watermark = options.eventStatus === "cancelada" ? "CANCELADA" : options.eventStatus === "substituida" ? "SUBSTITUÍDA" : ""
  const sameRecipient = tag(dps, "dest", "CNPJ") && tag(dps, "dest", "CNPJ") === tag(dps, "toma", "CNPJ")
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>DANFSe ${escape(tag(inf, "nNFSe"))}</title><style>
    @page{size:A4 portrait;margin:1.5mm}*{box-sizing:border-box}html,body{margin:0;padding:0;color:#000;background:#fff}body{font-family:"Microsoft Sans Serif",Arial,sans-serif;font-size:7pt;line-height:1.08}.danfse{width:207mm;min-height:293.7mm;padding:1.15mm;border:1pt solid #000;display:flex;flex-direction:column;position:relative;margin:0 auto}.header{display:grid;grid-template-columns:25% 50% 25%;min-height:11.6mm;background:#f2f2f2;border-bottom:.5pt solid #000;align-items:start}.logo{width:40mm;height:8.5mm;object-fit:contain;margin:1mm 0 0 1.9mm}.heading{font:700 9pt/1.15 Arial,sans-serif;text-align:center;padding:1mm}.environment{font-size:6pt;padding:.2mm}.environment .city{font-size:8pt}.homologation{font:700 9pt Arial,sans-serif;color:#f00;margin-top:1mm}.identification{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-template-rows:7.7mm repeat(3,minmax(6.7mm,auto));border-bottom:.5pt solid #000}.field{padding:.45mm 1mm .45mm .3mm;min-width:0;overflow-wrap:anywhere}.field b{display:block;font:700 6pt/1.07 Arial,sans-serif;margin:0 0 .45mm}.field span{display:block;font:400 7pt/1.1 "Microsoft Sans Serif",Arial,sans-serif;white-space:pre-wrap}.identification .field b{font:700 7pt/1.07 Arial,sans-serif;text-transform:uppercase}.row{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));min-height:6.4mm}.span-2{grid-column:span 2}.span-3{grid-column:span 3}.span-4{grid-column:span 4}.row h2,h2.block{font:700 7pt/1.08 Arial,sans-serif;text-transform:uppercase;margin:0;padding:.5mm .3mm;background:#f2f2f2;align-self:stretch}.row h2{min-width:0}section{border-bottom:.5pt solid #000;break-inside:avoid}.qr{grid-column:4;grid-row:1/5;text-align:center;display:flex;align-items:center;justify-content:center;flex-direction:column;padding:.5mm .4mm}.qr a{display:block;line-height:0}.qr svg{width:20mm;height:20mm;display:block}.qr p{font:400 6pt/1.04 "Microsoft Sans Serif",Arial,sans-serif;margin:.2mm 0 0;width:47.2mm}.empty-party{font:700 7pt/1.1 Arial,sans-serif;text-align:center;min-height:3.2mm;padding:.35mm;background:#f2f2f2}.description{min-height:12mm}.description .field span{white-space:pre-wrap}.service-label{padding:.5mm .3mm;min-height:4.5mm;font-size:7pt}.shade{background:#f2f2f2}.total .field span{font-weight:700}.complement{flex:1;min-height:18mm;border-bottom:0;display:flex;flex-direction:column}.complement p{margin:1mm .3mm;font-size:7pt;white-space:pre-wrap;overflow-wrap:anywhere}.watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:2;color:#a6a6a6;font:400 50pt Arial,sans-serif;transform:rotate(-35deg)}@media screen{body{background:#e5eaf0;padding:10px}.danfse{background:white}}@media print{html,body{width:207mm}.danfse{margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body><main class="danfse">${watermark ? `<div class="watermark">${watermark}</div>` : ""}<header class="header"><img class="logo" src="${escape(options.logoUrl || "/fiscal/logo-nfse-oficial.png")}" alt="NFS-e - Nota Fiscal de Serviço Eletrônica"><div class="heading">DANFSe v2.1<br>Documento Auxiliar da NFS-e${tag(dps, "tpAmb") === "2" ? '<div class="homologation">NFS-e SEM VALIDADE JURÍDICA</div>' : ""}</div><div class="environment"><div class="city">Município: ${escape(issuer.city || "-")}</div>Ambiente Gerador: ${escape(tag(inf, "ambGer") || "-")}<br>Tipo de Ambiente: ${escape(tag(dps, "tpAmb"))}</div></header>
  <section class="identification">${field("Chave De Acesso Da NFS-e", key, 3)}${field("Número Da NFS-e", tag(inf, "nNFSe"))}${field("Competência Da NFS-e", displayDate(tag(dps, "dCompet")))}${field("Data E Hora Da Emissão Da NFS-e", displayDate(tag(inf, "dhProc")))}${field("Número Da DPS", tag(dps, "nDPS"))}${field("Série Da DPS", tag(dps, "serie"))}${field("Data E Hora Da Emissão Da DPS", displayDate(tag(dps, "dhEmi")))}${field("Emitente Da NFS-e", enumLabel(tag(dps, "tpEmit"), { "1": "Prestador", "2": "Tomador", "3": "Intermediário" }), 1, "shade")}${field("Situação Da NFS-e", short(status, 40))}${field("Finalidade", enumLabel(tag(dps, "finNFSe"), { "0": "NFS-e regular" }))}<div class="qr"><a href="${escape(consultationUrl)}" target="_blank" rel="noreferrer" aria-label="Consultar autenticidade da NFS-e">${qrSvg}</a><p>A autenticidade desta NFS-e pode ser verificada<br>pela leitura deste código QR ou pela consulta da<br>chave de acesso no portal nacional da NFS-e</p></div></section>
  ${partyBlock("PRESTADOR / FORNECEDOR", prest, emit, true)}${partyBlock("TOMADOR / ADQUIRENTE", node(dps, "toma"))}${sameRecipient ? '<section class="empty-party">O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO</section>' : partyBlock("DESTINATÁRIO DA OPERAÇÃO", node(dps, "dest"))}${partyBlock("INTERMEDIÁRIO DA OPERAÇÃO", node(dps, "interm"))}
  <section>${row(title("SERVIÇO PRESTADO") + field("Código De Tributação Nacional / Municipal", [tag(service, "cServ", "cTribNac"), tag(service, "cServ", "cTribMun")].filter(Boolean).join(" / ")) + field("Código Da NBS", tag(service, "cServ", "cNBS")) + field("Local Da Prestação / Sigla UF / País", location(serviceCode, tag(inf, "xLocPrestacao"), countryLabel(country, serviceCode))))}<div class="service-label">${escape(short(tag(inf, "xTribMun") || tag(inf, "xTribNac"), 170) || "-")}</div>${tag(service, "cServ", "cAtvSN") ? row(field("Código Da Atividade Do Simples Nacional", short(enumLabel(tag(service, "cServ", "cAtvSN"), { "7": "Prestação de serviços, cessão de direitos, de uso ou de espaço com incidência do ISS, tributados exclusivamente pelo Anexo III.", "8": "Prestação de serviços contábeis autorizados a pagar o ISS em valor fixo em guia do Município - Anexo III.", "9": "Prestação de serviços - Sujeitos ao Fator R - Anexo III ou V.", "10": "Prestação de serviços de transporte municipal de passageiros, subitem 16.01 da LC 116/2003 - Anexo III.", "11": "Locação de bens móveis e operações com serviços, bens imateriais e direitos, inclusive imóveis, sem incidência de ISS - Anexo III.", "12": "Construção civil, subitens 7.02 e 7.05 da LC 116/2003 - Anexo III.", "13": "Construção civil, subitens 7.02 e 7.05 da LC 116/2003 - Anexo IV.", "14": "Prestação de serviços - Anexo IV.", "90": "Operações não tributadas." }), 170), 4)) : ""}<div class="description">${field("Descrição Do Serviço", short(serviceText, 1300), 4)}</div></section>
  <section>${row(title("TRIBUTAÇÃO MUNICIPAL (ISSQN)") + field("Tipo De Tributação Do ISSQN", enumLabel(tag(municipal, "tribISSQN"), { "1": "Operação Tributável", "2": "Imunidade", "3": "Exportação de Serviço", "4": "Não Incidência" })) + field("Município / Sigla UF / País De Incidência Do ISSQN", location(incidenceCode, tag(inf, "xLocIncid"), countryLabel(tag(municipal, "cPaisResult"), incidenceCode)), 2))}${optionalRow([tag(regime, "regEspTrib"), tag(municipal, "tpImunidade"), tag(municipal, "exigSusp", "tpSusp"), tag(municipal, "exigSusp", "nProcesso")], field("Regime Especial De Tributação Do ISSQN", enumLabel(tag(regime, "regEspTrib"), { "0": "Nenhum", "1": "Ato Cooperado (Cooperativa)", "2": "Estimativa", "3": "Microempresa Municipal", "4": "Notário ou Registrador", "5": "Profissional Autônomo", "6": "Sociedade de Profissionais", "9": "Outros" })) + field("Tipo De Imunidade Do ISSQN", short(enumLabel(tag(municipal, "tpImunidade"), { "0": "Imunidade (tipo não informado na origem)", "1": "Patrimônio, renda ou serviços, uns dos outros", "2": "Templos de qualquer culto", "3": "Partidos políticos e entidades imunes", "4": "Livros, jornais, periódicos e papel", "5": "Fonogramas e videofonogramas musicais" }), 40)) + field("Suspensão Da Exigibilidade Do ISSQN", enumLabel(tag(municipal, "exigSusp", "tpSusp"), { "1": "Exigibilidade Suspensa por Decisão Judicial", "2": "Exigibilidade Suspensa por Processo Administrativo" })) + field("Número Processo Suspensão", tag(municipal, "exigSusp", "nProcesso")))}${optionalRow([tag(fiscalValues, "tpBM"), tag(fiscalValues, "vCalcBM"), tag(municipal, "BM", "vRedBCBM"), tag(values, "vAjusteBC", "vAjusteBCISSQN"), tag(fiscalValues, "vCalcAjusteBCISSQN"), tag(values, "vDescCondIncond", "vDescIncond")], field("Benefício Municipal", enumLabel(tag(fiscalValues, "tpBM"), { "1": "Isenção", "2": "Redução da BC em percentual", "3": "Redução da BC em valor", "4": "Alíquota Diferenciada" })) + field("Cálculo Do BM", moneyTag(tag(fiscalValues, "vCalcBM") || tag(municipal, "BM", "vRedBCBM"))) + field("Total De Ajustes (Deduções/Reduções)", sumPresent([tag(values, "vAjusteBC", "vAjusteBCISSQN"), tag(fiscalValues, "vCalcAjusteBCISSQN")])) + field("Desconto Incondicionado", moneyTag(tag(values, "vDescCondIncond", "vDescIncond"))))}${row(field("BC ISSQN", moneyTag(tag(fiscalValues, "vBC"))) + field("Alíquota Aplicada", percent(tag(fiscalValues, "pAliqAplic"))) + field("Retenção Do ISSQN", enumLabel(tag(municipal, "tpRetISSQN"), { "1": "Não Retido", "2": "Retido pelo Tomador", "3": "Retido pelo Intermediário" })) + field("ISSQN Apurado", moneyTag(tag(fiscalValues, "vISSQN"))))}</section>
  <section>${row(title("TRIBUTAÇÃO FEDERAL (EXCETO CBS)") + field("IRRF", moneyTag(tag(federal, "vRetIRRF"))) + field("Contribuição Previdenciária - Retida", moneyTag(tag(federal, "vRetCP"))) + field("Contribuições Sociais - Retidas", socialWithheld))}${before2027 ? row(field("PIS - Débito Apuração Própria", retainedPis ? moneyTag("0") : moneyTag(tag(pisCofins, "vPis"))) + field("COFINS - Débito Apuração Própria", retainedPis ? moneyTag("0") : moneyTag(tag(pisCofins, "vCofins"))) + field("Descrição Contrib. Sociais - Retidas", enumLabel(tag(pisCofins, "tpRetPisCofins"), { "0": "PIS/COFINS/CSLL Não Retidos", "1": "PIS/COFINS Retidos", "2": "PIS/COFINS Não Retidos", "3": "PIS/COFINS/CSLL Retidos", "4": "PIS/COFINS Retidos, CSLL Não Retido", "5": "PIS Retido, COFINS/CSLL Não Retido", "6": "COFINS Retido, PIS/CSLL Não Retido", "7": "PIS Não Retido, COFINS/CSLL Retidos", "8": "PIS/COFINS Não Retidos, CSLL Retido", "9": "COFINS Não Retido, PIS/CSLL Retidos" }), 2)) : ""}</section>
  <section>${row(title("TRIBUTAÇÃO IBS / CBS") + field("CST / CClassTrib", [tag(ibsDps, "valores", "trib", "CST"), tag(ibsDps, "valores", "trib", "cClassTrib")].filter(Boolean).join(" / ")) + field("Indicador De Operação / Código IBGE Incidência / Município Incidência / Sigla UF", [tag(ibsDps, "cIndOp"), tag(ibs, "cLocalidadeIncid"), muni(tag(ibs, "cLocalidadeIncid"), tag(ibs, "xLocalidadeIncid"))].filter(Boolean).join(" / "), 2))}${row(field("Ajustes Da Base De Cálculo", ibsAdjustments) + field("Base De Cálculo Após Ajustes", moneyTag(tag(ibsValues, "vBC"))) + field("Red. Alíquota IBS / Red. Alíquota CBS", [tag(ibsState, "pRedAliqUF"), tag(ibsMunicipal, "pRedAliqMun"), tag(cbsFederal, "pRedAliqCBS")].map(v => percent(v) || "-").join(" / ")) + field("Alíquota - IBS UF / IBS Mun", [tag(ibsState, "pIBSUF"), tag(ibsMunicipal, "pIBSMun")].map(v => percent(v) || "-").join(" / ")))}${row(field("Alíq. Efetiva Municipal - IBS", percent(tag(ibsMunicipal, "pAliqEfetMun"))) + field("Valor Apurado Municipal - IBS", moneyTag(tag(ibsTotals, "gIBS", "gIBSMunTot", "vIBSMun"))) + field("Alíq. Efetiva Estadual - IBS", percent(tag(ibsState, "pAliqEfetUF"))) + field("Valor Apurado Estadual - IBS", moneyTag(tag(ibsTotals, "gIBS", "gIBSUFTot", "vIBSUF"))))}${row(field("Valor Total Apurado - IBS", moneyTag(totalIbs)) + field("Alíquota - CBS", percent(tag(cbsFederal, "pCBS"))) + field("Alíquota Efetiva - CBS", percent(tag(cbsFederal, "pAliqEfetCBS"))) + field("Valor Total Apurado - CBS", moneyTag(totalCbs)))}</section>
  ${isSn ? `<section>${row(title("SIMPLES NACIONAL") + field("Receita Bruta No Simples Nacional", moneyTag(tag(ibsValues, "vReceitaBrutaSN")), 3))}${optionalRow([tag(sn, "pIBSSN"), tag(sn, "vIBSSN"), tag(sn, "pCBSSN"), tag(sn, "vCBSSN")], field("Alíq. Total Do IBS No Simples Nacional", percent(tag(sn, "pIBSSN"))) + field("Valor Apurado Do IBS No Simples Nacional", moneyTag(tag(sn, "vIBSSN"))) + field("Alíq. Da CBS No Simples Nacional", percent(tag(sn, "pCBSSN"))) + field("Valor Apurado Da CBS No Simples Nacional", moneyTag(tag(sn, "vCBSSN"))))}</section>` : ""}
  <section class="total">${row(title("VALOR TOTAL DA NFS-e") + field("Valor Da Operação / Serviço", moneyTag(tag(values, "vServPrest", "vServ"))) + field("Desconto Incondicionado", moneyTag(tag(values, "vDescCondIncond", "vDescIncond"))) + field("Desconto Condicionado", moneyTag(tag(values, "vDescCondIncond", "vDescCond"))))}${row(field("Total Das Retenções (ISSQN / Federais)", moneyTag(tag(fiscalValues, "vTotalRet"))) + field("Valor Líquido Da NFS-e", moneyTag(tag(fiscalValues, "vLiq"))) + field("Total Do IBS/CBS", sumPresent([totalIbs, totalCbs])) + field("Valor Líquido Da NFS-e + IBS/CBS", moneyTag(tag(ibsTotals, "vTotNF") || (!Object.keys(ibsDps).length ? tag(fiscalValues, "vLiq") : "")), 1, "shade"))}</section>
  <section class="complement"><h2 class="block">INFORMAÇÕES COMPLEMENTARES</h2><p>${escape(extra.join(" | ") || "-")}</p><p>${escape(approxText)}</p></section></main></body></html>`
}

export function invoicePrintHtml(doc: ImportedInvoice, options: DanfseOptions = {}) {
  const data = nationalDanfseData(doc)
  return data ? nationalDanfseHtml(data, options) : mirrorInvoiceHtml(doc)
}
