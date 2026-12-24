import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { z } from "zod"
import { encodeSession, getSessionCookieName } from "@/lib/auth-session"
import { pendingMfa, finishMfa, MFA_COOKIE, DEVICE_COOKIE } from "@/lib/auth-mfa"

export const runtime = "nodejs"
const options = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" }
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "no-store, private" } })
export async function GET() {
  try { return json(await pendingMfa((await cookies()).get(MFA_COOKIE)?.value || "")) }
  catch (e) { return json({ error: e instanceof Error ? e.message : "Entre novamente." }, 401) }
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
  try {
    const raw = await request.text()
    if (raw.length > 500) return json({ error: "Solicitação inválida." }, 400)
    const body = z.object({ code: z.string().trim().min(6).max(20), remember: z.boolean().default(false) }).parse(JSON.parse(raw))
    const result = await finishMfa((await cookies()).get(MFA_COOKIE)?.value || "", body.code, body.remember, request.headers.get("user-agent") || "")
    const response = json({ ok: true, recoveryCodes: result.codes, redirectTo: result.session.financeOnly ? "/financeiro" : "/painel" })
    response.cookies.set(getSessionCookieName(), encodeSession(result.session), { ...options, maxAge: 8 * 60 * 60 })
    response.cookies.set(MFA_COOKIE, "", { ...options, maxAge: 0 })
    if (result.deviceToken) response.cookies.set(DEVICE_COOKIE, result.deviceToken, { ...options, maxAge: 30 * 24 * 60 * 60 })
    return response
  } catch (e) { return json({ error: e instanceof z.ZodError ? "Informe o código do autenticador." : e instanceof Error ? e.message : "Não foi possível confirmar o acesso." }, 400) }
}
