import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto"
import * as OTPAuth from "otpauth"

function encryptionKey() {
  const secret = process.env.APP_MFA_ENCRYPTION_KEY || process.env.APP_SESSION_SECRET || process.env.APP_LOGIN_PASSWORD
  if (!secret) throw new Error("Configure a chave de segurança do servidor antes de habilitar o autenticador.")
  return Buffer.from(hkdfSync("sha256", secret, "PalSys", "totp-secret-v1", 32))
}
export function encryptTotp(secret: string, userId: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv)
  cipher.setAAD(Buffer.from(userId))
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()])
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".")
}
export function decryptTotp(value: string, userId: string) {
  const [version, iv, tag, data] = value.split(".")
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Autenticador indisponível.")
  const cipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"))
  cipher.setAAD(Buffer.from(userId)); cipher.setAuthTag(Buffer.from(tag, "base64url"))
  return Buffer.concat([cipher.update(Buffer.from(data, "base64url")), cipher.final()]).toString("utf8")
}
export const opaqueToken = () => randomBytes(32).toString("base64url")
export const authTokenHash = (token: string) => createHash("sha256").update(token).digest("hex")
export const recoveryHash = (code: string) => authTokenHash(code.replace(/[- ]/g, "").toUpperCase())
export const recoveryCodes = () => Array.from({ length: 8 }, () => randomBytes(6).toString("hex").toUpperCase().match(/.{4}/g)!.join("-"))
export function newTotp(email: string) {
  const secret = new OTPAuth.Secret({ size: 20 }).base32
  return { secret, uri: totp(secret, email).toString() }
}
export function totp(secret: string, email = "") { return new OTPAuth.TOTP({ issuer: "PalSys", label: email, algorithm: "SHA1", digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }) }
export function verifiedTotpCounter(secret: string, token: string, timestamp = Date.now()) {
  if (!/^\d{6}$/.test(token)) return null
  const delta = totp(secret).validate({ token, timestamp, window: 1 })
  return delta === null ? null : Math.floor(timestamp / 30000) + delta
}
