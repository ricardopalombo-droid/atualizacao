import { NextResponse, after } from "next/server"
import { z } from "zod"
import { getCurrentSession } from "@/lib/auth-session"
import { FinanceError } from "@/lib/financeiro/access"
import { whatsappOrderMessages, whatsappAction, whatsappStatus, runWhatsappAutomation } from "@/lib/financeiro/whatsapp-repository"

export const runtime = "nodejs"
export const maxDuration = 60
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
function failure(error: unknown) {
  if (error instanceof FinanceError) return json({ error: error.message }, error.status)
  if (error instanceof z.ZodError) return json({ error: "Confira a empresa e a operação informadas." }, 400)
  return json({ error: "Não foi possível acessar a conexão WhatsApp agora." }, 503)
}
export async function GET(request: Request) {
  try {
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
    if (!session) return json({ error: "Entre na sua conta para continuar." }, 401)
    const params=new URL(request.url).searchParams
    const workspace = z.string().uuid().parse(params.get("empresa"))
    if(params.has("pedido")) {
      const order=z.string().uuid().parse(params.get("pedido"))
      const before=params.has("antes") ? {at:z.string().datetime({offset:true}).parse(params.get("antes")),id:z.string().uuid().parse(params.get("antesId"))} : undefined
      return json(await whatsappOrderMessages(session,workspace,order,before))
    }
    const status = await whatsappStatus(session, workspace)
    after(async () => { try { await runWhatsappAutomation() } catch { console.error("[whatsapp-ai] Processamento pendente.") } })
    return json(status)
  } catch (error) { return failure(error) }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
    if (!session) return json({ error: "Entre na sua conta para continuar." }, 401)
    const raw = await request.text()
    if (raw.length > 2000) return json({ error: "Solicitação muito grande." }, 413)
    const body = z.object({ workspaceId: z.string().uuid(), action: z.enum(["issue", "confirm", "revoke", "review"]), id: z.string().uuid().optional() }).refine(v => v.action === "issue" || !!v.id).parse(JSON.parse(raw))
    const result = await whatsappAction(session, body.workspaceId, body.action, body.id)
    after(async () => { try { await runWhatsappAutomation() } catch { console.error("[whatsapp] Envio temporariamente indisponível.") } })
    return json(result)
  } catch (error) { return failure(error) }
}
