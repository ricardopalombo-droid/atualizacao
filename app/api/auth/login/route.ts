import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { beginMfa, trustedDevice, userSession, LOGIN_USER_FIELDS, MFA_COOKIE, DEVICE_COOKIE } from "@/lib/auth-mfa"
import { verifyPassword } from "@/lib/auth-crypto"
import { encodeSession, getSessionCookieName } from "@/lib/auth-session"
import { getSupabaseServerClient } from "@/lib/supabase-server"

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Origem inválida." }, { status: 403 })
  const body = (await request.json()) as { email?: string; password?: string }
  const email = String(body.email ?? "").trim().toLowerCase()
  const password = String(body.password ?? "")

  if (email.length > 254 || password.length > 256) return NextResponse.json({ error: "Login ou senha inválidos." }, { status: 400 })

  const expectedEmail = process.env.APP_LOGIN_EMAIL?.trim().toLowerCase()
  const expectedPassword = process.env.APP_LOGIN_PASSWORD

  if (expectedEmail && expectedPassword && email === expectedEmail && password === expectedPassword) {
    const response = NextResponse.json({ ok: true })

    response.cookies.set(
      getSessionCookieName(),
      encodeSession({
        userId: "palsys-admin",
        email,
        role: "palsys_admin",
        subscriberId: null,
        clientId: null,
        displayName: "Administrador PalSys",
      }),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 8,
      }
    )

    return response
  }

  const supabase = getSupabaseServerClient()
  const { data: user, error } = await supabase
    .from("app_users")
    .select(LOGIN_USER_FIELDS)
    .eq("email", email)
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: "Não foi possível validar o login." }, { status: 500 })
  }

  if (user?.role === "event_user" && !user.email_verified_at) {
    return NextResponse.json({ error: "Confirme seu e-mail antes de entrar." }, { status: 403 })
  }

  if (!user || !user.is_active) {
    return NextResponse.json({ error: "Login ou senha inválidos." }, { status: 401 })
  }

  if (!user.password_hash || !user.password_salt || !verifyPassword(password, user.password_hash, user.password_salt)) {
    return NextResponse.json({ error: "Login ou senha inválidos." }, { status: 401 })
  }

  const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/" }
  let trustedId: string | null = null
  if (user.subscriber_id && ["subscriber_admin", "client_user"].includes(user.role)) {
    const license = await supabase.from("subscribers").select("module_financeiro").eq("id", user.subscriber_id).maybeSingle()
    if (license.error || !license.data) return NextResponse.json({ error: "Não foi possível validar a assinatura." }, { status: 503 })
    user.finance_only = Boolean(user.finance_only || license.data.module_financeiro)
  }
  if (user.finance_only) {
    trustedId = await trustedDevice(user, (await cookies()).get(DEVICE_COOKIE)?.value)
    if (!trustedId) {
      try {
        const token = await beginMfa(user)
        const response = NextResponse.json({ ok: true, mfaRequired: true, redirectTo: "/acesso/verificar" }, { headers: { "Cache-Control": "no-store" } })
        response.cookies.set(MFA_COOKIE, token, { ...cookieOptions, maxAge: 10 * 60 })
        response.cookies.set(getSessionCookieName(), "", { ...cookieOptions, maxAge: 0 })
        return response
      } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Não foi possível iniciar a verificação." }, { status: 503 }) }
    }
  }
  const response = NextResponse.json({ ok: true, redirectTo: "/painel" }, { headers: { "Cache-Control": "no-store" } })
  response.cookies.set(getSessionCookieName(), encodeSession(userSession(user, !!trustedId, trustedId)), { ...cookieOptions, maxAge: 8 * 60 * 60 })
  response.cookies.set(MFA_COOKIE, "", { ...cookieOptions, maxAge: 0 })
  return response
}
