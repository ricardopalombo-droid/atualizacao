import { NextResponse } from "next/server"
import { validDatafySignature, whatsappConfiguration } from "@/lib/financeiro/whatsapp"
import { handleWhatsappPayload } from "@/lib/financeiro/whatsapp-webhook"

export const runtime = "nodejs"
export const maxDuration = 60

// Connectivity check only: does not create bindings, requests or replies.
export async function GET() {
  const config = whatsappConfiguration()
  return NextResponse.json({ configured: config.provider === "datafy" && config.configured }, {
    status: config.provider === "datafy" && config.configured ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  })
}
export async function POST(request: Request) {
  const config = whatsappConfiguration()
  if (config.provider !== "datafy" || !config.configured) return new Response(null, { status: 503 })
  if (Number(request.headers.get("content-length") || 0) > 1000000) return new Response(null, { status: 413 })
  const raw = await request.text()
  if (Buffer.byteLength(raw) > 1000000) return new Response(null, { status: 413 })
  if (!validDatafySignature(raw, request.headers.get("x-datafy-signature-256"), request.headers.get("x-datafy-timestamp"), config.webhookSecret)) return new Response(null, { status: 403 })
  try {
    const envelope = JSON.parse(raw)
    if (!Array.isArray(envelope.entry) || envelope.entry.some((entry: { id?: string } | null) => entry?.id !== config.wabaId)) return new Response(null, { status: 400 })
  } catch { return new Response(null, { status: 400 }) }
  return handleWhatsappPayload(raw, config)
}
