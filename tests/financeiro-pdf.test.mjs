import test from "node:test"
import assert from "node:assert/strict"
import { extractStatementPdf, StatementPdfError } from "../lib/financeiro/pdf-extract.ts"

function pdf(text = "Extrato bancario de teste com texto selecionavel", pages = 1) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${5 + i} 0 R`).join(" ")}] /Count ${pages} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
  const stream = `BT /F1 12 Tf 50 700 Td (${text}) Tj ET`
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  for (let i = 0; i < pages; i++) objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>")
  let body = "%PDF-1.7\n", offsets = [0]
  for (const [i, object] of objects.entries()) { offsets.push(body.length); body += `${i + 1} 0 obj\n${object}\nendobj\n` }
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Uint8Array(Buffer.from(body))
}

test("leitor inicializa worker e dependências nativas antes de extrair texto", async () => {
  assert.match(await extractStatementPdf(pdf()), /Extrato bancario de teste/)
})

test("leitor distingue PDF inválido, sem texto e acima do limite de páginas", async () => {
  for (const [bytes, message] of [[new Uint8Array(Buffer.from("not pdf")), /não corresponde/], [pdf(""), /não possui texto/], [pdf(undefined, 41), /40 páginas/]]) {
    await assert.rejects(extractStatementPdf(bytes), error => error instanceof StatementPdfError && error.status === 400 && message.test(error.message))
  }
})
