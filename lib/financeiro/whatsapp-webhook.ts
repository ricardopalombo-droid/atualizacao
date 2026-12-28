import { NextResponse, after } from "next/server"
import { incomingWhatsappMessages, incomingWhatsappStatuses, whatsappConfiguration, whatsappErrorHint } from "./whatsapp"
import { receiveWhatsappMessage, dispatchWhatsappReplies } from "./whatsapp-repository"

// Persist each incoming message before acknowledging it. The SQL transaction
// deduplicates by Meta message ID, including partial-batch retries.
export async function handleWhatsappPayload(raw: string, config: ReturnType<typeof whatsappConfiguration>) {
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
