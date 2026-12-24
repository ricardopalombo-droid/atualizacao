import "server-only"

import { createHmac, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"
import { getSupabaseServerClient } from "@/lib/supabase-server"

export type AppSession = {
  userId: string
  email: string
  role: "palsys_admin" | "subscriber_admin" | "client_user" | "event_user"
  subscriberId: string | null
  clientId: string | null
  displayName: string
  financeOnly?: boolean
  mfaVerified?: boolean
  authVersion?: number
  trustedDeviceId?: string | null
  expiresAt?: number
}

const COOKIE_NAME = "palsys_session"
const SESSION_VERSION = "v1"

export function getSessionSecret() {
  const secret = String(
    process.env.APP_SESSION_SECRET ?? process.env.APP_LOGIN_PASSWORD ?? "",
  ).trim()
  if (!secret && process.env.NODE_ENV === "production") {
    throw new Error("APP_SESSION_SECRET não configurado no servidor.")
  }
  return secret || "palsys-session-dev-only-change-me"
}

function sign(payload: string) {
  return createHmac("sha256", getSessionSecret()).update(payload).digest("base64url")
}

export function encodeSession(session: AppSession) {
  const payload = Buffer.from(JSON.stringify(session), "utf8").toString("base64url")
  return `${SESSION_VERSION}.${payload}.${sign(payload)}`
}

export function decodeSession(value: string): AppSession | null {
  try {
    const [version, payload, signature, extra] = value.split(".")
    if (version !== SESSION_VERSION || !payload || !signature || extra) return null

    const expected = Buffer.from(sign(payload), "utf8")
    const received = Buffer.from(signature, "utf8")
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null

    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AppSession

    if (
      !parsed.userId ||
      !parsed.email ||
      !["palsys_admin", "subscriber_admin", "client_user", "event_user"].includes(parsed.role)
      || (parsed.expiresAt !== undefined && parsed.expiresAt <= Date.now())
    ) {
      return null
    }

    return parsed
  } catch {
    return null
  }
}

export async function getCurrentSession(options: { allowFinanceOnly?: boolean } = {}) {
  const cookieStore = await cookies()
  const raw = cookieStore.get(COOKIE_NAME)

  if (!raw?.value) {
    return null
  }

  const session = decodeSession(raw.value)
  if (!session || session.role === "palsys_admin") return session
  try {
    const db = getSupabaseServerClient()
    const { data: user, error } = await db.from("app_users").select("id,role,subscriber_id,client_id,is_active,finance_only,auth_version,totp_enabled_at").eq("id", session.userId).maybeSingle()
    if (error || !user || !user.is_active || user.role !== session.role || user.subscriber_id !== session.subscriberId || user.client_id !== session.clientId || Number(user.auth_version) !== (session.authVersion ?? 0)) return null
    if (user.finance_only && (!session.mfaVerified || !user.totp_enabled_at || !options.allowFinanceOnly)) return null
    if (session.trustedDeviceId) {
      const result = await db.from("auth_trusted_devices").select("id").eq("id", session.trustedDeviceId).eq("user_id", user.id).eq("auth_version", user.auth_version).is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle()
      if (result.error || !result.data) return null
    }
    return { ...session, financeOnly: user.finance_only }
  } catch { return null }
}

export function getSessionCookieName() {
  return COOKIE_NAME
}
