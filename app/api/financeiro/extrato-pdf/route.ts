import { NextResponse } from "next/server"
import { z } from "zod"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { getCurrentSession } from "@/lib/auth-session"
import { loadWorkspace, FinanceError } from "@/lib/financeiro/repository"

export const runtime = "nodejs"
export const maxDuration = 60
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } })

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
    const session = await getCurrentSession()
    if (!session) return json({ error: "Entre na sua conta para ler extratos PDF." }, 401)
    if (Number(request.headers.get("content-length") ?? 0) > 4_000_000) return json({ error: "Envie PDF de até 3 MB." }, 413)
    const form = await request.formData()
    await loadWorkspace(session, z.string().uuid().parse(form.get("workspaceId")))
    const file = form.get("file")
    if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || !file.size || file.size > 3_000_000) return json({ error: "Envie PDF de até 3 MB." }, 400)
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") return json({ error: "O conteúdo não corresponde a um PDF." }, 400)
    const { PDFParse } = await import("pdf-parse")
    PDFParse.setWorker(pathToFileURL(resolve(process.cwd(), "node_modules/pdf-parse/dist/pdf-parse/cjs/pdf.worker.mjs")).href)
    const parser = new PDFParse({ data: bytes, isEvalSupported: false })
    try {
      const info = await parser.getInfo()
      if (info.total > 40) return json({ error: "Divida o extrato em arquivos de até 40 páginas." }, 400)
      const result = await parser.getText({ lineEnforce: true, cellSeparator: "\t", pageJoiner: "\n" })
      if (result.text.length > 400000) return json({ error: "Divida o extrato em períodos menores." }, 400)
      if (result.text.trim().length < 30) return json({ error: "Este PDF não possui texto selecionável. Exporte em OFX ou planilha; PDF digitalizado ainda não tem OCR." }, 400)
      return json({ text: result.text })
    } finally { await parser.destroy() }
  } catch (error) {
    if (error instanceof FinanceError) return json({ error: error.message }, error.status)
    return json({ error: "Não foi possível ler o PDF. Verifique se o arquivo tem texto selecionável e não está protegido por senha." }, 400)
  }
}
