import { NextResponse } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { validMetaSignature, whatsappConfiguration } from "@/lib/financeiro/whatsapp"
import { handleWhatsappPayload } from "@/lib/financeiro/whatsapp-webhook"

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
  if (config.provider !== "meta" || !config.configured) return NextResponse.json({ error: "WhatsApp não configurado" }, { status: 503 })
  if (Number(request.headers.get("content-length") || 0) > 1000000) return new Response(null, { status: 413 })
  const raw = await request.text()
  if (Buffer.byteLength(raw) > 1000000) return new Response(null, { status: 413 })
  if (!validMetaSignature(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) return new Response(null, { status: 403 })
  return handleWhatsappPayload(raw, config)
}
