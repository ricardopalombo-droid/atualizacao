import { NextResponse } from "next/server"
import { getCurrentSession } from "@/lib/auth-session"
import { CnpjLookupError, lookupCompanyByCnpj } from "@/lib/financeiro/cnpj"

export const runtime = "nodejs"
export const maxDuration = 20
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function GET(request: Request) {
  const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
  if (!session) return json({ error: "Entre na sua conta para consultar o CNPJ." }, 401)
  if (session.role === "event_user") return json({ error: "Este perfil não possui acesso ao financeiro." }, 403)
  try {
    return json(await lookupCompanyByCnpj(new URL(request.url).searchParams.get("cnpj") ?? ""))
  } catch (error) {
    if (error instanceof CnpjLookupError) return json({ error: error.message }, error.status)
    return json({ error: "Não foi possível consultar o CNPJ. Tente novamente ou preencha manualmente." }, 503)
  }
}
