import { NextResponse } from "next/server"
import { z } from "zod"
import { getCurrentSession } from "@/lib/auth-session"
import { FinanceError } from "@/lib/financeiro/access"
import { parseInvoiceXml } from "@/lib/financeiro/invoice-import"
import { invoicePrintHtml } from "@/lib/financeiro/invoice-print"
import { nfseStatus, saveNfseSettings, prepareNfse, executeNfse, nfseXml, changeTestHistory } from "@/lib/financeiro/nfse/repository"
import { fiscalEnvironmentSchema, fiscalConfigSchema, nationalAddressSchema, NfseError } from "@/lib/financeiro/nfse/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers })
const common = { workspaceId: z.string().uuid() }
const input = z.discriminatedUnion("action", [
  z.object({ ...common, action: z.literal("settings"), config: fiscalConfigSchema, nextNumber: z.string().regex(/^[1-9]\d{0,14}$/), certificate: z.object({ base64: z.string().min(4).max(342000).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/), password: z.string().max(500) }).strict().optional(), removeCertificate: z.boolean().default(false) }).strict(),
  z.object({ ...common, action: z.literal("prepare"), environment: fiscalEnvironmentSchema.default("homologacao"), kind: z.enum(["sale", "draft"]), sourceId: z.string().min(1).max(100), address: nationalAddressSchema, requestId: z.string().uuid() }).strict(),
  z.object({ ...common, action: z.literal("transmit"), environment: fiscalEnvironmentSchema.default("homologacao"), attemptId: z.string().uuid(), confirmation: z.enum(["EMITIR EM HOMOLOGACAO","EMITIR EM PRODUCAO"]) }).strict(),
  z.object({ ...common, action: z.literal("consult"), environment: fiscalEnvironmentSchema.default("homologacao"), attemptId: z.string().uuid() }).strict(),
  z.object({ ...common, action: z.literal("test-history"), mode: z.enum(["archive", "restore"]), confirmation: z.literal("HISTORICO DE HOMOLOGACAO") }).strict(),
])
function failure(error: unknown) {
  if (error instanceof NfseError || error instanceof FinanceError) return json({ error: error.message }, error.status)
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: "Confira os campos fiscais, os códigos e o arquivo informado." }, 400)
  return json({ error: "Não foi possível concluir a operação fiscal. Atualize e consulte a DPS antes de outro envio." }, 503)
}
export async function GET(request: Request) {
  try {
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
    if (!session) return json({ error: "Entre novamente para acessar a configuração fiscal." }, 401)
    const params = new URL(request.url).searchParams, workspace = z.string().uuid().parse(params.get("empresa"))
    if (!params.has("xml")) return json(await nfseStatus(session, workspace, fiscalEnvironmentSchema.parse(params.get("environment") || "homologacao")))
    const id = z.string().uuid().parse(params.get("xml")), xml = await nfseXml(session, workspace, id)
    if (params.get("print") === "1") return new NextResponse(invoicePrintHtml(parseInvoiceXml(xml, "nfse.xml")), { headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'" } })
    return new NextResponse(xml, { headers: { ...headers, "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="nfse-${id}.xml"` } })
  } catch (error) { return failure(error) }
}
export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return json({ error: "Origem inválida." }, 403)
    if (!request.headers.get("content-type")?.includes("application/json")) return json({ error: "Formato inválido." }, 415)
    const session = await getCurrentSession({ allowFinanceOnly: true, requiredModule: "financeiro" })
    if (!session) return json({ error: "Sua sessão expirou. Entre novamente." }, 401)
    if (Number(request.headers.get("content-length")) > 400000) return json({ error: "Arquivo muito grande." }, 413)
    const reader = request.body?.getReader(); if (!reader) return json({ error: "Solicitação vazia." }, 400)
    const chunks: Uint8Array[] = []; let size = 0
    for (;;) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.byteLength; if (size > 400000) { await reader.cancel(); return json({ error: "Arquivo muito grande." }, 413) }; chunks.push(chunk.value) }
    const body = input.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")))
    if (body.action === "settings") {
      if (body.certificate && body.removeCertificate) return json({ error: "Escolha enviar ou remover o certificado." }, 400)
      return json(await saveNfseSettings(session, body.workspaceId, body.config, body.nextNumber, body.certificate, body.removeCertificate))
    }
    if (body.action === "prepare") return json(await prepareNfse(session, body.workspaceId, body.kind, body.sourceId, body.address, body.requestId, body.environment))
    if (body.action === "test-history") return json(await changeTestHistory(session, body.workspaceId, body.mode))
    if (body.action === "transmit" && body.confirmation !== (body.environment === "producao" ? "EMITIR EM PRODUCAO" : "EMITIR EM HOMOLOGACAO")) return json({error:"Confirme a emissão no ambiente selecionado."},400)
    return json(await executeNfse(session, body.workspaceId, body.attemptId, body.action, body.environment, body.action === "transmit" ? body.confirmation : ""))
  } catch (error) { return failure(error) }
}
