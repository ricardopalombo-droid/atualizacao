import { NextResponse } from "next/server"
import { z } from "zod"
import { getCurrentSession } from "@/lib/auth-session"
import { getSupabaseServerClient } from "@/lib/supabase-server"

const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "no-store, private" } })
export async function GET() {
  const session = await getCurrentSession({ allowFinanceOnly: true })
  if (!session) return json({ error: "Entre novamente." }, 401)
  const { data, error } = await getSupabaseServerClient().from("auth_trusted_devices").select("id,name,created_at,expires_at").eq("user_id", session.userId).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false })
  return error ? json({ error: "Não foi possível consultar os dispositivos." }, 503) : json({ devices: data, currentDeviceId: session.trustedDeviceId || null })
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
  const session = await getCurrentSession({ allowFinanceOnly: true })
  if (!session) return json({ error: "Entre novamente." }, 401)
  const body = z.object({ id: z.string().uuid().optional(), all: z.boolean().optional() }).safeParse(await request.json().catch(() => null))
  if (!body.success || (!body.data.id && body.data.all !== true)) return json({ error: "Dispositivo inválido." }, 400)
  let query = getSupabaseServerClient().from("auth_trusted_devices").update({ revoked_at: new Date().toISOString() }).eq("user_id", session.userId).is("revoked_at", null)
  if (body.data.id) query = query.eq("id", body.data.id)
  const { error } = await query
  return error ? json({ error: "Não foi possível remover a confiança." }, 503) : json({ ok: true, signInAgain: body.data.all || body.data.id === session.trustedDeviceId })
}
