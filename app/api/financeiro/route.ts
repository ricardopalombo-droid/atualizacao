import { NextResponse } from "next/server"
import { z } from "zod"
import { companySchema } from "@/lib/financeiro/model"
import { getCurrentSession } from "@/lib/auth-session"
import { createWorkspace, executeCommand, FinanceError, listWorkspaces, loadWorkspace } from "@/lib/financeiro/repository"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })
function failure(error: unknown) { if (error instanceof FinanceError) return json({ error: error.message }, error.status); if (error instanceof z.ZodError) return json({ error: error.issues.map(i => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join(" · ") }, 400); return json({ error: error instanceof Error && !error.message.includes("fetch") ? error.message.slice(0, 250) : "Não foi possível concluir a operação." }, 400) }
export async function GET(request: Request) {
  try { const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" }); if (!session) return json({ error: "Entre na sua conta para continuar." }, 401)
    const workspace = new URL(request.url).searchParams.get("empresa")
    return json(workspace ? await loadWorkspace(session, z.string().uuid().parse(workspace)) : { workspaces: await listWorkspaces(session) })
  } catch (error) { return failure(error) }
}
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin"); if (!origin || origin !== new URL(request.url).origin) return json({ error: "Origem da solicitação inválida." }, 403)
    if (!request.headers.get("content-type")?.includes("application/json")) return json({ error: "Formato inválido." }, 415)
    const raw = await request.text(); if (raw.length > 1_000_000) return json({ error: "Solicitação muito grande." }, 413)
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" }); if (!session) return json({ error: "Sua sessão expirou. Entre novamente." }, 401)
    const body = JSON.parse(raw)
    if (body.action === "create") { const v = z.object({ name: z.string().trim().min(2).max(200), document: z.string().trim().max(20).default(""), company: companySchema.optional() }).parse(body); return json(await createWorkspace(session, v.name, v.document, v.company), 201) }
    const v = z.object({ workspaceId: z.string().uuid(), version: z.number().int().nonnegative(), requestId: z.string().uuid(), command: z.object({ type: z.string().max(50), collection: z.string().max(50).optional(), value: z.unknown().optional(), id: z.string().max(100).optional(), month: z.string().max(10).optional() }) }).parse(body)
    return json(await executeCommand(session, v.workspaceId, v.version, v.command, v.requestId))
  } catch (error) { return failure(error) }
}
