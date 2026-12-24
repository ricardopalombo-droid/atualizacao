import "server-only"
import qrcode from "qrcode-generator"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import type { AppSession } from "@/lib/auth-session"
import { authTokenHash, opaqueToken, encryptTotp, decryptTotp, newTotp, totp, verifiedTotpCounter, recoveryCodes, recoveryHash } from "./auth-mfa-crypto"

export const MFA_COOKIE = "palsys_mfa"
export const DEVICE_COOKIE = "palsys_device"
export type LoginUser = { id: string; email: string; full_name: string; role: AppSession["role"]; subscriber_id: string | null; client_id: string | null; finance_only: boolean; auth_version: number; totp_enabled_at: string | null }
export const LOGIN_USER_FIELDS = "id,email,full_name,role,subscriber_id,client_id,is_active,email_verified_at,password_hash,password_salt,finance_only,auth_version,totp_enabled_at"
export function userSession(user: LoginUser, mfaVerified = false, trustedDeviceId: string | null = null): AppSession {
  return { userId: user.id, email: user.email, displayName: user.full_name, role: user.role, subscriberId: user.subscriber_id, clientId: user.client_id, financeOnly: user.finance_only, authVersion: Number(user.auth_version), mfaVerified, trustedDeviceId, expiresAt: Date.now() + 8 * 60 * 60 * 1000 }
}
export async function trustedDevice(user: LoginUser, token?: string) {
  if (!token || !user.totp_enabled_at || token.length > 100) return null
  const { data, error } = await getSupabaseServerClient().from("auth_trusted_devices").select("id").eq("user_id", user.id).eq("token_hash", authTokenHash(token)).eq("auth_version", user.auth_version).is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle()
  return error ? null : data?.id as string || null
}
export async function beginMfa(user: LoginUser) {
  const token = opaqueToken()
  const setup = user.totp_enabled_at ? null : encryptTotp(newTotp(user.email).secret, user.id)
  const { error } = await getSupabaseServerClient().rpc("auth_mfa_begin", { p_user: user.id, p_token_hash: authTokenHash(token), p_setup: setup })
  if (error) throw new Error(error.message.includes("15 minutos") ? "Aguarde 15 minutos antes de tentar entrar novamente." : "Não foi possível iniciar o autenticador. Tente novamente.")
  return token
}
export async function pendingMfa(token: string) {
  if (!token || token.length > 100) throw new Error("Entre novamente com seu e-mail e senha.")
  const db = getSupabaseServerClient()
  const result = await db.from("auth_mfa_challenges").select("user_id,setup_secret_encrypted,auth_version").eq("token_hash", authTokenHash(token)).is("completed_at", null).lt("attempts", 5).gt("expires_at", new Date().toISOString()).maybeSingle()
  if (result.error || !result.data) throw new Error("Verificação expirada. Entre novamente com seu e-mail e senha.")
  const user = await db.from("app_users").select("id,email,is_active,auth_version,totp_enabled_at").eq("id", result.data.user_id).maybeSingle()
  if (user.error || !user.data?.is_active || Number(user.data.auth_version) !== Number(result.data.auth_version)) throw new Error("Entre novamente com seu e-mail e senha.")
  if (!result.data.setup_secret_encrypted) return { setup: false }
  if (user.data.totp_enabled_at) throw new Error("O autenticador já foi ativado. Entre novamente.")
  const secret = decryptTotp(result.data.setup_secret_encrypted, user.data.id)
  const qr = qrcode(0, "M"); qr.addData(totp(secret, user.data.email).toString()); qr.make()
  return { setup: true, secret, qr: qr.createDataURL(5, 8) }
}
export async function finishMfa(token: string, code: string, remember: boolean, userAgent: string) {
  if (!token || token.length > 100) throw new Error("Entre novamente com seu e-mail e senha.")
  const db = getSupabaseServerClient(), hash = authTokenHash(token)
  const result = await db.rpc("auth_mfa_attempt", { p_hash: hash })
  if (result.error || !result.data) throw new Error("Verificação expirada ou limite de tentativas atingido. Entre novamente.")
  const data = result.data as { user_id: string; secret: string; setup: boolean }
  const counter = verifiedTotpCounter(decryptTotp(data.secret, data.user_id), code)
  const backup = !data.setup && /^[a-f0-9]{4}(?:-?[a-f0-9]{4}){2}$/i.test(code) ? recoveryHash(code) : null
  if (counter === null && !backup) throw new Error("Código inválido. Confira o autenticador e tente novamente.")
  const codes = data.setup ? recoveryCodes() : []
  const deviceToken = remember ? opaqueToken() : null
  const finished = await db.rpc("auth_mfa_finish", { p_hash: hash, p_counter: counter, p_recovery: backup, p_recovery_codes: codes.map(recoveryHash), p_device_hash: deviceToken ? authTokenHash(deviceToken) : null, p_device_name: userAgent.slice(0, 150) || "Dispositivo confirmado" })
  if (finished.error || !finished.data) throw new Error("Código inválido ou já utilizado. Aguarde o próximo código do autenticador.")
  const user = await db.from("app_users").select(LOGIN_USER_FIELDS).eq("id", data.user_id).single()
  if (user.error || !user.data?.is_active) throw new Error("Não foi possível concluir o acesso.")
  return { session: userSession(user.data as LoginUser, true, finished.data.device_id), deviceToken, codes }
}
