import { NextResponse } from "next/server"
import { getCurrentSession } from "@/lib/auth-session"
import { companyFromCnpj, normalizeCnpj, validNumericCnpj } from "@/lib/financeiro/cnpj"

export const runtime = "nodejs"
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function GET(request: Request) {
  const session = await getCurrentSession()
  if (!session) return json({ error: "Entre na sua conta para consultar o CNPJ." }, 401)
  if (session.role === "event_user") return json({ error: "Este perfil não possui acesso ao financeiro." }, 403)
  const cnpj = normalizeCnpj(new URL(request.url).searchParams.get("cnpj") ?? "")
  if (!validNumericCnpj(cnpj)) return json({ error: "Informe um CNPJ numérico válido com 14 dígitos. A consulta atende somente CNPJ numérico." }, 400)
  try {
    const response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, {
      headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000), next: { revalidate: 86400 },
    })
    if (response.status === 404) return json({ error: "CNPJ não encontrado. Confira o número ou preencha os dados manualmente." }, 404)
    if (response.status === 429) return json({ error: "Limite de consultas do serviço atingido. Aguarde ou preencha manualmente." }, 429)
    if (!response.ok) throw new Error("Provider unavailable")
    const data = await response.json()
    if (!data || typeof data !== "object" || normalizeCnpj(String(data.cnpj ?? "")) !== cnpj) throw new Error("Invalid company response")
    const company = companyFromCnpj(data, cnpj)
    if (!company.name) throw new Error("Missing company name")
    return json({ company })
  } catch {
    return json({ error: "A consulta de CNPJ está indisponível agora. Tente novamente ou preencha os dados manualmente." }, 503)
  }
}
