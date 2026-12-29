import { XMLParser } from "fast-xml-parser"
import type { FinanceState, ImportedInvoice } from "../model"
import { fiscalConfigSchema, NfseError, type FiscalConfig } from "./types"

const digits = (v: string) => v.replace(/\D/g, "")
export const canonicalSeries = (v: string) => /^\d{1,5}$/.test(v) && Number(v) < 90000 ? String(Number(v)) : ""
export function productionReference(state: FinanceState) {
  const docs = state.importedInvoices.filter(d => d.kind === "nfse" && d.environment === "producao" && digits(d.issuer.document) === digits(state.company.document) && digits(state.company.document).length === 14)
  const time = (d: ImportedInvoice) => Date.parse(d.issuedTime || `${d.issuedAt}T00:00:00-03:00`)
  if (docs.some(d=>!Number.isFinite(time(d)))) throw new NfseError("Confira a data de emissão das notas importadas de produção.")
  docs.sort((a,b) => time(b)-time(a) || (canonicalSeries(a.dpsSeries) === canonicalSeries(b.dpsSeries) ? Number(b.dpsNumber || 0)-Number(a.dpsNumber || 0) : 0))
  const latest = docs[0]
  if (!latest) return null
  if (!/^[1-9]\d{0,14}$/.test(latest.dpsNumber) || !canonicalSeries(latest.dpsSeries)) throw new NfseError("A NFS-e própria mais recente não informa uma série e um número DPS válidos. Importe o XML completo antes de usar produção.")
  if (docs.some(d => time(d) === time(latest) && canonicalSeries(d.dpsSeries) !== canonicalSeries(latest.dpsSeries))) throw new NfseError("Há notas com a mesma data de emissão e séries diferentes. Importe o XML completo com o horário para identificar a referência de produção.")
  const series = canonicalSeries(latest.dpsSeries), max = docs.filter(d => canonicalSeries(d.dpsSeries) === series && /^[1-9]\d{0,14}$/.test(d.dpsNumber)).reduce((n,d) => BigInt(d.dpsNumber)>n?BigInt(d.dpsNumber):n,BigInt(0))
  if (max >= BigInt("999999999999999")) throw new NfseError("A série da última nota atingiu o limite de numeração da DPS.")
  const parser = new XMLParser({ ignoreAttributes:false, removeNSPrefix:true, parseTagValue:false, parseAttributeValue:false })
  let dps: any = {}
  try { if (latest.xml && !/<!DOCTYPE|<!ENTITY/i.test(latest.xml)) dps = parser.parse(latest.xml)?.NFSe?.infNFSe?.DPS?.infDPS || {} } catch { /* Import metadata still supplies the required sequence. */ }
  const candidate: Record<string,unknown> = { environment:"producao", series, productionReferenceKey:latest.externalKey, sendMunicipalRegistration:dps.prest ? !!dps.prest.IM : !!latest.issuer.municipalRegistration }
  const values = { municipalCode:dps.cLocEmi || latest.issuer.municipalCode, serviceCityCode:dps.serv?.locPrest?.cLocPrestacao, nationalServiceCode:latest.details.serviceCode, municipalServiceCode:latest.details.municipalServiceCode, nbs:latest.details.nbs, simplesRegime:latest.details.simplesRegime, specialRegime:latest.details.specialRegime, issTaxation:latest.details.issTaxType, issRetention:latest.details.issWithheld, issRate:dps.valores?.trib?.tribMun?.pAliq || latest.details.issRate, totalTaxRate:latest.details.simplesRate }
  for (const [name,value] of Object.entries(values)) if (typeof value === "string" && value) { const schema=fiscalConfigSchema.shape[name as keyof typeof fiscalConfigSchema.shape]; const checked=schema.safeParse(value); if(checked.success) candidate[name]=checked.data }
  if (candidate.totalTaxRate) candidate.totalTaxMode="simples"
  return { key:latest.externalKey, noteNumber:latest.number, issuedAt:latest.issuedAt, issuedTime:latest.issuedTime, dpsNumber:latest.dpsNumber, displaySeries:latest.dpsSeries, series, nextNumber:String(max+BigInt(1)), config:candidate as Partial<FiscalConfig> }
}
export function productionConfig(base: FiscalConfig, reference: NonNullable<ReturnType<typeof productionReference>>) {
  return fiscalConfigSchema.parse({ ...base, ...(base.productionReferenceKey === reference.key ? {} : reference.config), environment:"producao", series:reference.series, productionReferenceKey:reference.key })
}
