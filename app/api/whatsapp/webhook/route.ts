import { NextResponse, after } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { incomingWhatsappMessages, incomingWhatsappStatuses, validMetaSignature, whatsappConfiguration, whatsappErrorHint } from "@/lib/financeiro/whatsapp"
import { receiveWhatsappMessage, dispatchWhatsappReplies } from "@/lib/financeiro/whatsapp-repository"

export const runtime = "nodejs"
export const maxDuration = 60
export async function GET(request: Request) {
  const { verifyToken } = whatsappConfiguration(), url = new URL(request.url)
  const token = url.searchParams.get("hub.verify_token") || "", challenge = url.searchParams.get("hub.challenge") || ""
  if (!verifyToken) return new Response("WhatsApp não configurado", { status: 503 })
  const received = Buffer.from(token), expected = Buffer.from(verifyToken)
  if (url.searchParams.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 1000 || received.length !== expected.length || !timingSafeEqual(received, expected)) return new Response("Verificação inválida", { status: 403 })
  return new Response(challenge, { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } })
}
export async function POST(request: Request) {
  const config = whatsappConfiguration()
  if (!config.configured) return NextResponse.json({ error: "WhatsApp não configurado" }, { status: 503 })
  if (Number(request.headers.get("content-length") || 0) > 1000000) return new Response(null, { status: 413 })
  const raw = await request.text()
  if (Buffer.byteLength(raw) > 1000000) return new Response(null, { status: 413 })
  if (!validMetaSignature(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) return new Response(null, { status: 403 })
  let messages, statuses
  try {
    messages = incomingWhatsappMessages(raw, config.phoneId, config.phone)
    statuses = incomingWhatsappStatuses(raw, config.phoneId, config.phone)
  } catch { return new Response(null, { status: 400 }) }
  for (const status of statuses) {
    const event = { mode: config.mode, status: status.status, errorCodes: status.errorCodes }
    if (status.status === "failed") console.error("[whatsapp] Falha de entrega", { ...event, hint: whatsappErrorHint(status.errorCodes[0]) })
    else console.info("[whatsapp] Status de entrega", event)
  }
  // Test traffic never binds users, creates requests or flushes production replies.
  if (config.mode === "test") {
    if (messages.length) console.info("[whatsapp] Teste recebido", { count: messages.length })
    return NextResponse.json({ received: true })
  }
  if (!config.ready && messages.length) return new Response(null, { status: 503 })
  if (!messages.length) return NextResponse.json({ received: true })
  try {
    for (const message of messages) await receiveWhatsappMessage(message)
    after(async () => { try { await dispatchWhatsappReplies() } catch { console.error("[whatsapp] Resposta pendente.") } })
    return NextResponse.json({ received: true })
  } catch {
    console.error("[whatsapp] Recebimento temporariamente indisponível.")
    return new Response(null, { status: 503 })
  }
}
