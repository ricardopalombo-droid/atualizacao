import { z } from "zod"
export const HOMOLOGATION_URL = "https://sefin.producaorestrita.nfse.gov.br/API/SefinNacional"
export const PRODUCTION_URL = "https://sefin.nfse.gov.br/v2"
export const fiscalEnvironmentSchema = z.enum(["homologacao", "producao"])
export type FiscalEnvironment = z.infer<typeof fiscalEnvironmentSchema>
export const NFSE_NAMESPACE = "http://www.sped.fazenda.gov.br/nfse"
const optional = z.string().trim().max(500).default("")
const code = (length: number) => z.string().trim().refine(v => !v || new RegExp(`^\\d{${length}}$`).test(v), "Código inválido").default("")
export const fiscalConfigSchema = z.object({
  environment: fiscalEnvironmentSchema.default("homologacao"), municipalCode: code(7), serviceCityCode: code(7),
  productionReferenceKey: z.string().max(100).default(""),
  sendMunicipalRegistration: z.boolean().default(true),
  series: z.string().regex(/^(?:[0-9]{1,4}|[0-8][0-9]{4})$/).default("1").transform(v => String(Number(v))),
  nationalServiceCode: code(6), municipalServiceCode: z.string().regex(/^\d{0,3}$/).default(""), nbs: code(9),
  simplesRegime: z.enum(["", "1", "2", "3"]).default(""), specialRegime: z.enum(["", "0", "1", "2", "3", "4", "5", "6", "9"]).default(""),
  issTaxation: z.enum(["", "1", "2", "3", "4"]).default(""), issRetention: z.enum(["", "1", "2", "3"]).default(""),
  issRate: z.string().regex(/^(?:|\d{1,2}(?:\.\d{1,2})?)$/).refine(v => !v || Number(v) <= 5).default(""),
  totalTaxMode: z.enum(["none", "simples"]).default("none"), totalTaxRate: z.string().regex(/^(?:|\d{1,2}(?:\.\d{1,2})?)$/).default(""),
  ibsCbsEnabled: z.boolean().default(false), ibsCbsCst: code(3), ibsCbsClass: code(6), operationIndicator: code(6), personalUse: z.enum(["0", "1"]).default("0"),
}).strict()
export type FiscalConfig = z.infer<typeof fiscalConfigSchema>
export const nationalAddressSchema = z.object({ municipalCode: z.string().regex(/^\d{7}$/), postalCode: z.string().regex(/^\d{8}$/), street: z.string().trim().min(1).max(255), number: z.string().trim().min(1).max(60), district: z.string().trim().min(1).max(60), complement: z.string().trim().max(156).default("") }).strict()
export type NationalAddress = z.infer<typeof nationalAddressSchema>
export type FiscalSource = { kind: "sale" | "draft"; id: string; recipientName: string; recipientDocument: string; recipientEmail: string; description: string; amount: number; competence: string; serviceCode: string; municipalServiceCode: string; nbs: string }
export class NfseError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status } }
