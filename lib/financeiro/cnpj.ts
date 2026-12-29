export function normalizeCnpj(value: string) {
  return value.replace(/[.\/\-\s]/g, "").toUpperCase()
}

export function validNumericCnpj(value: string) {
  const cnpj = normalizeCnpj(value)
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false
  const digit = (base: string) => {
    let weight = base.length - 7
    const sum = [...base].reduce((total, n) => {
      const result = total + Number(n) * weight
      weight = weight === 2 ? 9 : weight - 1
      return result
    }, 0)
    return sum % 11 < 2 ? 0 : 11 - sum % 11
  }
  return digit(cnpj.slice(0, 12)) === Number(cnpj[12]) && digit(cnpj.slice(0, 13)) === Number(cnpj[13])
}

// Only import fields available in the company form; never infer tax settings.
export function companyFromCnpj(data: Record<string, unknown>, cnpj: string) {
  const text = (key: string, max = 500) => typeof data[key] === "string" ? data[key].trim().slice(0, max) : ""
  const email = text("email")
  return {
    name: text("razao_social", 200),
    document: cnpj,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "",
    phone: text("ddd_telefone_1") || text("ddd_telefone_2"),
    address: [text("descricao_tipo_de_logradouro"), text("logradouro"), text("numero"), text("complemento"), text("bairro"), text("cep")].filter(Boolean).join(", ").slice(0, 500),
    municipalCode: /^\d{7}$/.test(String(data.codigo_municipio_ibge ?? "")) ? String(data.codigo_municipio_ibge) : "",
    postalCode: text("cep").replace(/\D/g, "").slice(0, 8),
    street: [text("descricao_tipo_de_logradouro"), text("logradouro")].filter(Boolean).join(" ").slice(0, 500),
    number: text("numero"), district: text("bairro"), complement: text("complemento"),
    city: text("municipio"),
    state: text("uf", 2),
  }
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function companyFromCnpja(data: Record<string, unknown>, cnpj: string) {
  const address = record(data.address)
  const company = record(data.company)
  const phone = record(Array.isArray(data.phones) ? data.phones[0] : null)
  const email = record(Array.isArray(data.emails) ? data.emails[0] : null)
  return companyFromCnpj({
    razao_social: company.legalName,
    email: email.address,
    ddd_telefone_1: phone.number,
    logradouro: address.street,
    numero: address.number,
    complemento: address.details,
    bairro: address.district,
    cep: address.postalCode,
    municipio: address.city,
    uf: address.state,
    codigo_municipio_ibge: address.municipalityCode,
  }, cnpj)
}

export class CnpjLookupError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

type CnpjFetch = (url: string, init: RequestInit) => Promise<Response>

export function municipalityFromCity(city: string, state: string, municipalities: Record<string, { name: string; uf: string }>) {
  const normalize = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").trim().replace(/\s+/g, " ").toUpperCase()
  const name = normalize(city), uf = state.trim().toUpperCase()
  if (!name || !/^[A-Z]{2}$/.test(uf)) return ""
  const matches = Object.entries(municipalities).filter(([code, row]) => /^\d{7}$/.test(code) && row.uf === uf && normalize(row.name) === name)
  return matches.length === 1 ? matches[0][0] : ""
}

export async function lookupCompanyByCnpj(value: string, fetcher: CnpjFetch = fetch, timeoutMs = 5000) {
  const cnpj = normalizeCnpj(value)
  if (!validNumericCnpj(cnpj)) throw new CnpjLookupError("Informe um CNPJ numérico válido com 14 dígitos. A consulta atende somente CNPJ numérico.", 400)
  const providers = [
    { name: "BrasilAPI", url: `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, documentKey: "cnpj", map: companyFromCnpj },
    { name: "CNPJá", url: `https://api.cnpja.com/v2/establishments/${cnpj}`, documentKey: "taxId", map: companyFromCnpja },
  ]
  const failures: number[] = []
  for (const provider of providers) {
    const controller = new AbortController()
    // Keep the deadline active while reading JSON as well as response headers.
    const deadline = setTimeout(() => controller.abort(), timeoutMs)
    let status = 503
    let failed = false
    try {
      const response = await fetcher(provider.url, { headers: { Accept: "application/json" }, signal: controller.signal, cache: "no-store" })
      status = response.status
      if (!response.ok) { failures.push(status); failed = true; continue }
      const data = record(await response.json())
      if (controller.signal.aborted) throw new Error("Lookup timed out")
      if (normalizeCnpj(String(data[provider.documentKey] ?? "")) !== cnpj) throw new Error("Company mismatch")
      const company = provider.map(data, cnpj)
      if (company.name.length < 2) throw new Error("Missing company name")
      // Some sources return city/UF without the IBGE field. Resolve only an
      // exact, unique match in the same official list used by the form picker.
      if (!company.municipalCode && company.city && company.state) {
        const { default: municipalities } = await import("../../public/fiscal/municipios-ibge.json", { with: { type: "json" } })
        company.municipalCode = municipalityFromCity(company.city, company.state, municipalities)
      }
      return { company, source: provider.name }
    } catch {
      status = 503
      failures.push(status)
      failed = true
    } finally {
      clearTimeout(deadline)
      // Provider and status only: keep company data out of error logs.
      if (failed) console.warn("CNPJ lookup provider failed", { provider: provider.name, status })
    }
  }
  if (failures.every(status => status === 404)) throw new CnpjLookupError("CNPJ não localizado nas bases consultadas. Confira o número; empresas recém-abertas podem ainda não constar. Você pode preencher os dados manualmente.", 404)
  if (failures.every(status => status === 429)) throw new CnpjLookupError("Limite de consultas atingido. Aguarde um momento e tente novamente ou preencha manualmente.", 429)
  throw new CnpjLookupError("Os serviços de consulta estão indisponíveis no momento. Tente novamente em instantes ou preencha os dados manualmente.", 503)
}
