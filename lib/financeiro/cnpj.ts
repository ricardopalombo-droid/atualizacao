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
    city: text("municipio"),
    state: text("uf", 2),
  }
}
