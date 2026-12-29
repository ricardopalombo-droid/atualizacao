import { NextResponse } from "next/server"
import { z } from "zod"
import { getCurrentSession } from "@/lib/auth-session"
import { loadWorkspace, FinanceError } from "@/lib/financeiro/repository"
import { extractStatementPdf, StatementPdfError } from "@/lib/financeiro/pdf-extract"

export const runtime = "nodejs"
export const maxDuration = 60
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
    if (!session) return json({ error: "Entre na sua conta para ler extratos PDF." }, 401)
    if (Number(request.headers.get("content-length") ?? 0) > 4_000_000) return json({ error: "Envie PDF de até 3 MB." }, 413)
    const form = await request.formData()
    await loadWorkspace(session, z.string().uuid().parse(form.get("workspaceId")))
    const file = form.get("file")
    if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || !file.size || file.size > 3_000_000) return json({ error: "Envie PDF de até 3 MB." }, 400)
    const bytes = new Uint8Array(await file.arrayBuffer())
    return json({ text: await extractStatementPdf(bytes) })
  } catch (error) {
    if (error instanceof FinanceError) return json({ error: error.message }, error.status)
    if (error instanceof StatementPdfError) return json({ error: error.message }, error.status)
    if (error instanceof z.ZodError) return json({ error: "Selecione uma empresa válida para importar o extrato." }, 400)
    console.error("[financeiro/extrato-pdf] Falha na solicitação", { name: error instanceof Error ? error.name : "UnknownError" })
    return json({ error: "Não foi possível processar o extrato agora. Tente novamente mais tarde." }, 503)
  }
}
