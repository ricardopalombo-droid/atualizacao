import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { z } from "zod"

export const CENTRAL_WHATSAPP = "5512997952482"
export const CENTRAL_WHATSAPP_LABEL = "+55 12 99795-2482"
export const phoneDigits = (value: string) => value.replace(/\D/g, "")
export const challengeHash = (code: string) => createHash("sha256").update(code.replace(/[ -]/g, "").toUpperCase()).digest("hex")
export function newWhatsappChallenge() {
  const code = randomBytes(8).toString("hex").toUpperCase().match(/.{4}/g)!.join("-")
  return { code, hash: challengeHash(code), url: `https://wa.me/${CENTRAL_WHATSAPP}?text=${encodeURIComponent(`PALSYS ${code}`)}` }
}
export function validMetaSignature(raw: string, signature: string | null, secret: string) {
  if (!secret || !signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false
  const expected = createHmac("sha256", secret).update(raw).digest()
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"))
}
export function validDatafySignature(raw: string, signature: string | null, timestamp: string | null, secret: string, now = Date.now()) {
  if (!timestamp || !/^\d{10,11}$/.test(timestamp) || Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return false
  return validMetaSignature(`${timestamp}.${raw}`, signature, secret)
}
export function whatsappConfiguration() {
  const provider = process.env.WHATSAPP_PROVIDER || "meta"
  const datafy = provider === "datafy"
  const phoneId = String((datafy ? process.env.DATAFY_PHONE_NUMBER_ID : process.env.WHATSAPP_PHONE_NUMBER_ID) || "").trim()
  const accessToken = String((datafy ? process.env.DATAFY_ACCESS_TOKEN : process.env.WHATSAPP_ACCESS_TOKEN) || "").trim()
  const webhookSecret = String(process.env.DATAFY_WEBHOOK_SECRET || "").trim()
  const wabaId = String(process.env.DATAFY_WABA_ID || "").trim()
  const appSecret = String(process.env.WHATSAPP_APP_SECRET || "").trim()
  const verifyToken = String(process.env.WHATSAPP_VERIFY_TOKEN || "").trim()
  const version = String(process.env.WHATSAPP_GRAPH_VERSION || "").trim()
  const mode = process.env.WHATSAPP_MODE === "test" ? "test" : "production"
  const enabled = process.env.WHATSAPP_ENABLED === "true"
  const phone = mode === "test" ? phoneDigits(process.env.WHATSAPP_TEST_PHONE_NUMBER || "") : CENTRAL_WHATSAPP
  const transportConfigured = datafy ? !!webhookSecret && /^\d+$/.test(wabaId) : provider === "meta" && !!appSecret && !!verifyToken && /^v\d+\.\d+$/.test(version)
  const configured = /^\d+$/.test(phoneId) && /^\d{8,15}$/.test(phone) && !!accessToken && transportConfigured
  const ready = configured && enabled && mode === "production"
  return { provider, phoneId, accessToken, appSecret, verifyToken, webhookSecret, wabaId, version, mode, phone, enabled, configured, ready }
}

const contact = z.object({ wa_id: z.string().max(40).optional(), user_id: z.string().max(128).optional(), profile: z.object({ name: z.string().max(200) }).optional() })
const message = z.object({ id: z.string().min(1).max(300), from: z.string().max(40).optional(), from_user_id: z.string().max(128).optional(), type: z.string().max(40), text: z.object({ body: z.string().max(5000) }).optional() })
const payload = z.object({ object: z.literal("whatsapp_business_account"), entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.object({ metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }).optional(), contacts: z.array(contact).max(100).optional(), messages: z.array(message).max(100).optional() }) })).max(100) })).max(100) })
export type WhatsappMessage = { id: string; identity: string; phone: string; name: string; text: string; hash: string | null; document: string | null; supported: boolean }
export function incomingWhatsappMessages(raw: string, phoneId: string, expectedPhone = CENTRAL_WHATSAPP): WhatsappMessage[] {
  const parsed = payload.parse(JSON.parse(raw)), result: WhatsappMessage[] = []
  for (const entry of parsed.entry) for (const change of entry.changes) {
    const value = change.value
    if (change.field !== "messages" || value.metadata?.phone_number_id !== phoneId) continue
    if (value.metadata.display_phone_number && phoneDigits(value.metadata.display_phone_number) !== expectedPhone) continue
    for (const m of value.messages || []) {
      const phone = phoneDigits(m.from || "")
      const identity = m.from_user_id ? `bsuid:${m.from_user_id}` : phone ? `phone:${phone}` : ""
      if (!identity) continue
      const sender = value.contacts?.find(c => m.from_user_id ? c.user_id === m.from_user_id : c.wa_id === m.from)
      const text = (m.text?.body || "").trim()
      const match = text.match(/^PALSYS\s+([A-F0-9]{4}(?:[- ]?[A-F0-9]{4}){3})$/i)
      const company = text.match(/^EMPRESA\s+(\d{14})(?:\s+|$)/i)
      result.push({ id: m.id, identity, phone, name: (sender?.profile?.name || "").slice(0, 100), text: match ? "" : company ? text.slice(company[0].length).trim() : text, hash: match ? challengeHash(match[1]) : null, document: company?.[1] || null, supported: m.type === "text" })
      if (result.length > 100) throw new Error("Lote de mensagens muito grande")
    }
  }
  return result
}

// Operational events contain no recipient, message content or credentials.
const deliveryPayload = z.object({ object: z.literal("whatsapp_business_account"), entry: z.array(z.object({ changes: z.array(z.object({ field: z.string(), value: z.object({ metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string().optional() }).optional(), statuses: z.array(z.object({ status: z.enum(["sent", "delivered", "read", "failed"]), errors: z.array(z.object({ code: z.number().int() })).max(20).optional() })).max(100).optional() }) })).max(100) })).max(100) })
export function incomingWhatsappStatuses(raw: string, phoneId: string, expectedPhone = CENTRAL_WHATSAPP) {
  const parsed = deliveryPayload.parse(JSON.parse(raw))
  return parsed.entry.flatMap(entry => entry.changes.flatMap(change => {
    const value = change.value
    if (change.field !== "messages" || value.metadata?.phone_number_id !== phoneId || (value.metadata.display_phone_number && phoneDigits(value.metadata.display_phone_number) !== expectedPhone)) return []
    return (value.statuses || []).map(item => ({ status: item.status, errorCodes: (item.errors || []).map(error => error.code) }))
  }))
}
export function whatsappErrorHint(code: number | undefined) {
  if (code === 130497) return "A Meta restringiu o envio desta conta ao país do destinatário. Verifique a conta no Gerenciador do WhatsApp."
  if (code === 190) return "O token da Meta expirou ou é inválido. Atualize a credencial no servidor."
  if (code === 131047) return "A janela de atendimento encerrou. Aguarde uma nova mensagem do usuário."
  return "Consulte o código de erro no suporte oficial da Meta."
}
export class WhatsappSendError extends Error {
  readonly code?: number
  constructor(code?: number) { super(whatsappErrorHint(code)); this.code = code }
}

export async function sendWhatsappText(identity: string, text: string, fetcher: typeof fetch = fetch) {
  const config = whatsappConfiguration()
  if (!config.ready) throw new Error("WhatsApp ainda não configurado")
  const recipient = identity.startsWith("bsuid:") ? { recipient: identity.slice(6) } : { to: identity.slice(6) }
  if (!/^(bsuid:.{1,128}|phone:\d{8,15})$/.test(identity)) throw new Error("Destinatário inválido")
  const endpoint = config.provider === "datafy" ? `https://cloud.datafyapi.com.br/v1/${config.phoneId}/messages` : `https://graph.facebook.com/${config.version}/${config.phoneId}/messages`
  const response = await fetcher(endpoint, {
    method: "POST", headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...recipient, type: "text", text: { body: text.slice(0, 4000), preview_url: false } }),
    signal: AbortSignal.timeout(8000), cache: "no-store",
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new WhatsappSendError(typeof result?.error?.code === "number" ? result.error.code : undefined)
  const id = result?.messages?.[0]?.id
  if (typeof id !== "string" || !id) throw new WhatsappSendError()
  // API acceptance is not delivery; the signed status webhook reports delivery/failure.
  return id
}
