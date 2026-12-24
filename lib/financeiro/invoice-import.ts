import { XMLParser, XMLValidator } from "fast-xml-parser"

type Node = Record<string, unknown>
const object = (v: unknown): Node => v && typeof v === "object" && !Array.isArray(v) ? v as Node : {}
function at(value: unknown, ...path: string[]): unknown { for (const key of path) value = object(value)[key]; return value }
const str = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v).trim() : ""
const text = (v: unknown, ...path: string[]) => str(at(v, ...path))
const digits = (v: string) => v.replace(/[^a-z0-9]/gi, "").toUpperCase()
const environment = (value: string) => value === "1" ? "producao" as const : value === "2" ? "homologacao" as const : "desconhecido" as const
function find(value: unknown, tag: string): Node[] {
  if (!value || typeof value !== "object") return []
  const found: Node[] = []
  for (const [key, child] of Object.entries(value)) {
    if (key === "Signature") continue
    if (key === tag) found.push(...(Array.isArray(child) ? child : [child]).map(object))
    else if (typeof child === "object") found.push(...find(child, tag))
  }
  return found
}
function cents(v: string): number { if (!/^\d+(?:\.\d{1,2})?$/.test(v)) throw new Error("Valor fiscal ausente ou inválido no XML"); return Math.round(Number(v) * 100) }
function party(value: unknown) {
  const end = at(value, "enderNac") || at(value, "enderEmit") || at(value, "enderDest") || at(value, "end") || at(value, "Endereco")
  return {
    document: digits(text(value, "CNPJ") || text(value, "CPF") || text(value, "NIF") || text(value, "CpfCnpj", "Cnpj") || text(value, "CpfCnpj", "Cpf") || text(value, "IdentificacaoPrestador", "CpfCnpj", "Cnpj") || text(value, "IdentificacaoPrestador", "Cnpj") || text(value, "IdentificacaoTomador", "CpfCnpj", "Cnpj") || text(value, "IdentificacaoTomador", "CpfCnpj", "Cpf")),
    name: text(value, "xNome") || text(value, "RazaoSocial"),
    email: text(value, "email") || text(value, "Contato", "Email"), phone: text(value, "fone") || text(end, "fone") || text(value, "Contato", "Telefone"),
    address: [text(end, "xLgr") || text(end, "Endereco"), text(end, "nro") || text(end, "Numero"), text(end, "xCpl") || text(end, "Complemento"), text(end, "xBairro") || text(end, "Bairro")].filter(Boolean).join(", "),
    city: text(end, "xMun"), state: text(end, "UF") || text(end, "Uf"), postalCode: text(end, "CEP") || text(end, "Cep") || text(end, "endNac", "CEP"),
    municipalCode: text(end, "cMun") || text(end, "CodigoMunicipio") || text(end, "endNac", "cMun"),
    municipalRegistration: text(value, "IM") || text(value, "InscricaoMunicipal") || text(value, "IdentificacaoPrestador", "InscricaoMunicipal"),
  }
}

export function parseInvoiceXml(raw: string, fileName: string) {
  if (raw.length > 200000) throw new Error("Cada XML deve ter no máximo 200 KB.")
  if (/<!DOCTYPE|<!ENTITY/i.test(raw)) throw new Error("Declarações DTD e entidades não são aceitas.")
  let depth = 0
  for (const token of raw.match(/<[^>]+>/g) ?? []) {
    if (/^<\//.test(token)) depth--
    else if (!/^<[!?]/.test(token) && !/\/>$/.test(token)) depth++
    if (depth > 80) throw new Error("Estrutura XML excessivamente aninhada.")
  }
  if (XMLValidator.validate(raw) !== true) throw new Error("XML inválido ou incompleto.")
  const tree = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false, parseAttributeValue: false, trimValues: true }).parse(raw)
  const nfse = find(tree, "infNFSe"), nfe = find(tree, "infNFe"), abrasf = find(tree, "InfNfse")
  if (nfse.length + nfe.length + abrasf.length !== 1) throw new Error("Envie um XML de nota por arquivo (NFS-e nacional, ABRASF ou NF-e). DPS isolada não é nota emitida.")
  const base = { id: crypto.randomUUID(), xml: raw, fileName: fileName.slice(0, 200), competence: "", dpsNumber: "", dpsSeries: "", series: "", details: {} as Record<string, string> }
  if (nfse[0]) {
    const inf = nfse[0], dps = object(at(inf, "DPS", "infDPS"))
    const issuer = party(at(inf, "emit") || at(dps, "prest")), recipient = party(at(dps, "toma"))
    issuer.city = text(inf, "xLocEmi") || issuer.city
    const key = text(inf, "@Id").replace(/^NFS/, ""), number = text(inf, "nNFSe")
    const issued = text(inf, "dhProc") || text(dps, "dhEmi")
    if (!key || !number || !issuer.document || !text(dps, "tpAmb")) throw new Error("NFS-e sem chave, emitente, ambiente ou número.")
    const details: Record<string, string> = {
      serviceCode: text(dps, "serv", "cServ", "cTribNac"), municipalServiceCode: text(dps, "serv", "cServ", "cTribMun"), nbs: text(dps, "serv", "cServ", "cNBS"),
      serviceCity: text(inf, "xLocPrestacao"), taxCity: text(inf, "xLocIncid"), statusCode: text(inf, "cStat"), generatorEnvironment: text(inf, "ambGer"),
      dpsIssuedTime: text(dps, "dhEmi"), simplesCode: text(dps, "prest", "regTrib", "opSimpNac"), simplesRegime: text(dps, "prest", "regTrib", "regApTribSN"), specialRegime: text(dps, "prest", "regTrib", "regEspTrib"),
      issTaxType: text(dps, "valores", "trib", "tribMun", "tribISSQN"), issWithheld: text(dps, "valores", "trib", "tribMun", "tpRetISSQN"),
      issBase: text(inf, "valores", "vBC"), issRate: text(inf, "valores", "pAliqAplic"), issValue: text(inf, "valores", "vISSQN"),
      irrf: text(dps, "valores", "trib", "tribFed", "vRetIRRF"), inss: text(dps, "valores", "trib", "tribFed", "vRetCP"), csll: text(dps, "valores", "trib", "tribFed", "vRetCSLL"),
      pis: text(dps, "valores", "trib", "tribFed", "piscofins", "vPis"), cofins: text(dps, "valores", "trib", "tribFed", "piscofins", "vCofins"),
      unconditionalDiscount: text(dps, "valores", "vDescCondIncond", "vDescIncond"), conditionalDiscount: text(dps, "valores", "vDescCondIncond", "vDescCond"), totalWithheld: text(inf, "valores", "vTotalRet"),
      simplesRate: text(dps, "valores", "trib", "totTrib", "pTotTribSN"), additionalInfo: text(dps, "serv", "infoCompl", "xInfComp"),
      ibs: text(inf, "IBSCBS", "valores", "vIBS"), cbs: text(inf, "IBSCBS", "valores", "vCBS"),
    }
    const net = text(inf, "valores", "vLiq")
    return { ...base, kind: "nfse" as const, externalKey: `nfse:${key}`, number, issuer, recipient, issuedAt: issued.slice(0, 10), issuedTime: issued, competence: text(dps, "dCompet"), dpsNumber: text(dps, "nDPS"), dpsSeries: text(dps, "serie"), environment: environment(text(dps, "tpAmb")), amount: cents(text(dps, "valores", "vServPrest", "vServ")), netAmount: net ? cents(net) : null, description: text(dps, "serv", "cServ", "xDescServ"), details }
  }
  if (nfe[0]) {
    const inf = nfe[0], ide = at(inf, "ide"), key = text(inf, "@Id").replace(/^NFe/, ""), number = text(ide, "nNF"), issuer = party(at(inf, "emit"))
    if (!key || !number || !issuer.document) throw new Error("NF-e sem chave, número ou emitente.")
    const items = Array.isArray(inf.det) ? inf.det : [inf.det]
    const issued = text(ide, "dhEmi") || text(ide, "dEmi")
    return { ...base, kind: "nfe" as const, externalKey: `nfe:${key}`, number, series: text(ide, "serie"), issuer, recipient: party(at(inf, "dest")), issuedAt: issued.slice(0, 10), issuedTime: issued, environment: environment(text(ide, "tpAmb")), amount: cents(text(inf, "total", "ICMSTot", "vNF")), netAmount: null, description: items.map(i => text(i, "prod", "xProd")).filter(Boolean).join("; ").slice(0, 10000), details: { statusCode: text(find(tree, "infProt")[0], "cStat") } }
  }
  const inf = abrasf[0], service = at(inf, "Servico") || at(inf, "DeclaracaoPrestacaoServico", "InfDeclaracaoPrestacaoServico", "Servico")
  const issuer = party(at(inf, "PrestadorServico")), recipient = party(at(inf, "TomadorServico")), number = text(inf, "Numero"), key = text(inf, "CodigoVerificacao")
  if (!issuer.document || !number || !key) throw new Error("NFS-e municipal sem emitente, número ou código de verificação reconhecido.")
  const issued = text(inf, "DataEmissao")
  return { ...base, kind: "nfse" as const, externalKey: `municipal:${issuer.document}:${issuer.municipalCode}:${number}:${key}`.slice(0, 100), number, issuer, recipient, issuedAt: issued.slice(0, 10), issuedTime: issued, competence: text(inf, "Competencia").slice(0, 10), environment: "desconhecido" as const, amount: cents(text(service, "Valores", "ValorServicos")), netAmount: null, description: text(service, "Discriminacao"), details: { verificationCode: key, layout: "ABRASF" } }
}

export function lastImportedDps(docs: { issuer: { document: string }; kind: string; environment: string; dpsNumber: string; dpsSeries: string }[], companyDocument: string) {
  const series = new Map<string, string>()
  for (const doc of docs) {
    if (doc.kind !== "nfse" || doc.environment !== "producao" || digits(doc.issuer.document) !== digits(companyDocument) || !/^\d{1,20}$/.test(doc.dpsNumber)) continue
    if (BigInt(doc.dpsNumber) > BigInt(series.get(doc.dpsSeries) ?? "0")) series.set(doc.dpsSeries, doc.dpsNumber)
  }
  return [...series].map(([series, number]) => ({ series, number }))
}
