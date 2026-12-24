export class StatementPdfError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = "StatementPdfError"
    this.status = status
  }
}

// Load the native DOM shims before PDF.js; serverless tracing must include them.
async function pdfRuntime() {
  const { CanvasFactory, getData } = await import("pdf-parse/worker")
  const { PDFParse } = await import("pdf-parse")
  PDFParse.setWorker(getData())
  return { PDFParse, CanvasFactory }
}

export async function extractStatementPdf(bytes: Uint8Array): Promise<string> {
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new StatementPdfError("O conteúdo não corresponde a um PDF.")
  try {
    const { PDFParse, CanvasFactory } = await pdfRuntime()
    const parser = new PDFParse({ data: bytes, CanvasFactory, isEvalSupported: false })
    try {
      const info = await parser.getInfo()
      if (info.total > 40) throw new StatementPdfError("Divida o extrato em arquivos de até 40 páginas.")
      const result = await parser.getText({ lineEnforce: true, cellSeparator: "\t", pageJoiner: "\n" })
      if (result.text.length > 400000) throw new StatementPdfError("Divida o extrato em períodos menores.")
      if (result.text.trim().length < 30) throw new StatementPdfError("Este PDF não possui texto selecionável. Exporte em OFX ou planilha; PDF digitalizado ainda não tem OCR.")
      return result.text
    } finally { await parser.destroy() }
  } catch (error) {
    if (error instanceof StatementPdfError) throw error
    const name = error instanceof Error ? error.name : "UnknownError"
    if (name === "PasswordException") throw new StatementPdfError("Este PDF está protegido por senha. Exporte uma cópia sem senha ou utilize OFX ou planilha.")
    if (["InvalidPDFException", "FormatError"].includes(name)) throw new StatementPdfError("O PDF está inválido ou incompleto. Baixe o arquivo novamente ou exporte em OFX ou planilha.")
    // Do not log PDF contents, account identifiers or internal exception messages.
    console.error("[financeiro/extrato-pdf] Falha no leitor de PDF", { name })
    throw new StatementPdfError("O serviço de leitura de PDF está indisponível. Tente novamente mais tarde ou importe em OFX ou planilha.", 503)
  }
}
