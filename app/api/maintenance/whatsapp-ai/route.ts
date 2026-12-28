import { after } from "next/server"
import { timingSafeEqual } from "node:crypto"
import { runWhatsappAutomation } from "@/lib/financeiro/whatsapp-repository"

export const runtime = "nodejs"
export const maxDuration = 60
export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET ? Buffer.from(`Bearer ${process.env.CRON_SECRET}`) : null
  const received = Buffer.from(request.headers.get("authorization") || "")
  if (!expected || expected.length !== received.length || !timingSafeEqual(expected, received)) return new Response(null, { status: 403 })
  after(async () => { try { await runWhatsappAutomation() } catch { console.error("[whatsapp-ai] Continuação temporariamente indisponível.") } })
  return Response.json({ accepted: true }, { headers: { "Cache-Control": "no-store" } })
}
