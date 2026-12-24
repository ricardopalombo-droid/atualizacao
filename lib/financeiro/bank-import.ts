export type StatementRow = { date: string; description: string; amount: number | null; externalId: string; selected: boolean; issue: string }
export type StatementPreview = { rows: StatementRow[]; warnings: string[]; accountHint: string }
export type ColumnMap = { date: number; description: number; amount: number; debit: number; credit: number; id: number }

export function importDate(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 73050) {
    const day = Math.floor(value)
    if (day === 60) return "" // Excel's fictitious 29/02/1900.
    return new Date(Date.UTC(1899, 11, 31) + (day > 60 ? day - 1 : day) * 86400000).toISOString().slice(0, 10)
  }
  const raw = String(value ?? "").trim()
  const iso = raw.match(/^(\d{4})-?(\d{2})-?(\d{2})/)
  const br = raw.match(/^(\d{2})[/.](\d{2})[/.](\d{4})$/)
  const result = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : br ? `${br[3]}-${br[2]}-${br[1]}` : ""
  if (!result || Number.isNaN(Date.parse(result)) || new Date(result).toISOString().slice(0, 10) !== result) return ""
  return result
}

export function importAmount(value: unknown, decimal: "br" | "dot" = "br"): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value * 100) : null
  let raw = String(value ?? "").trim().replace(/R\$/gi, "").replace(/\s/g, "")
  if (!raw) return null
  const negative = raw.includes("-") || /D$/i.test(raw) || /^\(.*\)$/.test(raw)
  raw = raw.replace(/[CD]$/i, "").replace(/[()+-]/g, "")
  if (decimal === "br") { if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw)) return null; raw = raw.replace(/\./g, "").replace(",", ".") }
  else if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null
  const amount = Math.round(Number(raw) * 100) * (negative ? -1 : 1)
  return Number.isSafeInteger(amount) && Math.abs(amount) <= 100_000_000_000 ? amount : null
}

const normalize = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase()
function row(date: string, description: string, amount: number | null, externalId = ""): StatementRow {
  const issue = !date ? "Data não reconhecida" : !description ? "Descrição vazia" : amount === null || amount === 0 ? "Informe valor e sinal de entrada/saída" : ""
  return { date, description: description.slice(0, 500), amount, externalId: externalId.trim().slice(0, 100), selected: !issue, issue }
}

export function parseOfx(raw: string): StatementPreview {
  const get = (block: string, key: string) => block.match(new RegExp(`<${key}>([^<\\r\\n]+)`, "i"))?.[1]?.trim() ?? ""
  const blocks = raw.match(/<(?:STMTTRN|STMT)\b[^>]*>[\s\S]*?(?=<\/(?:STMTTRN|STMT)>|<(?:STMTTRN|STMT)\b|<\/(?:BANKTRANLIST|STMTRS|ACCTSTMT)>|$)/gi) ?? []
  const rows = blocks.map(b => row(importDate(get(b, "DTPOSTED") || get(b, "DTUSER")), get(b, "MEMO") || get(b, "NAME") || "Movimento bancário", importAmount(get(b, "TRNAMT"), "dot"), get(b, "FITID")))
  if (!rows.length) throw new Error("Nenhum movimento OFX/OFC reconhecido. Exporte o extrato com os lançamentos detalhados.")
  if (rows.length > 2000) throw new Error("Divida o extrato em até 2.000 movimentos por arquivo.")
  return { rows, warnings: rows.some(r => !r.externalId) ? ["Movimentos sem FITID serão identificados pelo conteúdo. Revise possíveis duplicidades."] : [], accountHint: [get(raw, "BANKID"), get(raw, "BRANCHID"), get(raw, "ACCTID")].filter(Boolean).join(" / ") }
}

export function suggestColumns(headers: unknown[]): ColumnMap {
  const names = headers.map(h => normalize(String(h ?? "")))
  const find = (pattern: RegExp) => names.findIndex(h => pattern.test(h))
  return { date: find(/^(data|date|data lancamento|data de lancamento|data movimento)$/), description: find(/^(descricao|historico|description|lancamento|movimentacao|transacao)$/), amount: find(/^(valor|amount|valor \(r\$\)|valor r\$)$/), debit: find(/^(debito|debitos|saida|saidas)$/), credit: find(/^(credito|creditos|entrada|entradas)$/), id: find(/^(id|identificador|fitid|documento|numero documento)$/) }
}

export function parseTable(table: unknown[][], header: number, columns: ColumnMap): StatementPreview {
  if (columns.date < 0 || columns.description < 0 || (columns.amount < 0 && (columns.debit < 0 || columns.credit < 0))) throw new Error("Selecione as colunas de data, descrição e valor, ou débito e crédito.")
  const rows: StatementRow[] = []
  for (const cells of table.slice(header + 1)) {
    if (!cells.some(c => String(c ?? "").trim())) continue
    const description = String(cells[columns.description] ?? "").trim()
    if (/^(saldo|total)(\b|\s)/i.test(normalize(description))) continue
    let amount = columns.amount >= 0 ? importAmount(cells[columns.amount]) : null
    if (columns.amount < 0) {
      const debit = importAmount(cells[columns.debit] ?? "0"), credit = importAmount(cells[columns.credit] ?? "0")
      const d = debit ?? (String(cells[columns.debit] ?? "").trim() ? null : 0), c = credit ?? (String(cells[columns.credit] ?? "").trim() ? null : 0)
      amount = d === null || c === null || (d !== 0 && c !== 0) ? null : Math.abs(c) - Math.abs(d)
    }
    rows.push(row(importDate(cells[columns.date]), description, amount, columns.id >= 0 ? String(cells[columns.id] ?? "") : ""))
  }
  return { rows, warnings: ["Confira as colunas e os sinais: positivo é entrada; negativo é saída. Linhas identificadas como saldo ou total não são movimentos."], accountHint: "" }
}

export function parseCsv(raw: string): string[][] {
  const first = raw.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]
  const delimiter = first.includes(";") ? ";" : first.includes("\t") ? "\t" : ","
  const rows: string[][] = []; let cells: string[] = [], value = "", quoted = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '"') { if (quoted && raw[i + 1] === '"') { value += '"'; i++ } else quoted = !quoted }
    else if (!quoted && c === delimiter) { cells.push(value); value = "" }
    else if (!quoted && c === "\n") { cells.push(value.replace(/\r$/, "")); rows.push(cells); cells = []; value = "" }
    else value += c
  }
  if (quoted) throw new Error("CSV com aspas sem fechamento.")
  if (value || cells.length) rows.push([...cells, value.replace(/\r$/, "")])
  if (rows[0]?.[0]) rows[0][0] = rows[0][0].replace(/^\uFEFF/, "")
  return rows
}

export function parsePdfStatement(text: string): StatementPreview {
  const months: Record<string, string> = { jan: "01", fev: "02", mar: "03", abr: "04", mai: "05", jun: "06", jul: "07", ago: "08", set: "09", out: "10", nov: "11", dez: "12" }
  const rows: StatementRow[] = [], warnings = ["PDF: confira cada movimento com o extrato original. Saldos e totais são ignorados. Valores sem direção reconhecida precisam de revisão."]
  let currentDate = "", direction = 0, description = ""
  for (const original of text.split(/\r?\n/)) {
    let line = original.trim(); if (!line) continue
    const plain = normalize(line)
    const fullDate = line.match(/^(\d{2}[/.]\d{2}[/.]\d{4}|\d{4}-\d{2}-\d{2})\b/)
    const namedDate = plain.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]{3})(?:[a-z]*)\s+(?:de\s+)?(\d{4})\b/)
    if (fullDate || namedDate) {
      currentDate = fullDate ? importDate(fullDate[0]) : importDate(`${namedDate![3]}-${months[namedDate![2]] ?? "00"}-${namedDate![1].padStart(2, "0")}`)
      direction = 0; description = ""; line = line.slice((fullDate?.[0] ?? namedDate![0]).length).trim()
    }
    if (/total de entradas|total de creditos/.test(plain)) { direction = 1; description = ""; continue }
    if (/total de saidas|total de debitos/.test(plain)) { direction = -1; description = ""; continue }
    if (/^(saldo|total|resumo|rendimento liquido|pagina)\b/.test(normalize(line)) || !currentDate) continue
    const amounts = [...line.matchAll(/(?:R\$\s*)?[+\-]?\s*(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\s*[CD]?/gi)]
    if (!amounts.length) { if (line && !/^(data|movimentacao|valor|extrato|nu pagamentos)/i.test(line)) description = `${description} ${line}`.trim().slice(0, 500); continue }
    const first = amounts[0]
    const detail = `${description} ${line.slice(0, first.index)}`.trim()
    let amount = importAmount(first[0])
    if (!/[+\-CD]/i.test(first[0])) amount = direction && amount !== null ? Math.abs(amount) * direction : null
    rows.push(row(currentDate, detail, amount))
    description = ""
  }
  if (!rows.length) throw new Error("Não consegui identificar movimentos neste PDF. Use PDF com texto selecionável, OFX ou planilha. PDF digitalizado requer OCR e ainda não é reconhecido.")
  if (rows.length > 2000) throw new Error("Divida o PDF em até 2.000 movimentos por arquivo.")
  return { rows, warnings, accountHint: "" }
}

export async function statementEntries(rows: StatementRow[], accountId: string) {
  const occurrence = new Map<string, number>()
  return Promise.all(rows.map(async r => {
    if (!importDate(r.date) || !r.description.trim() || r.amount === null || r.amount === 0) throw new Error("Revise a data, descrição e valor dos movimentos selecionados.")
    const key = JSON.stringify([r.date, r.amount, r.description.trim().replace(/\s+/g, " ").toUpperCase()])
    const n = (occurrence.get(key) ?? 0) + 1; occurrence.set(key, n)
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${key}:${n}`))
    const externalId = r.externalId || `auto-${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")}`
    return { id: crypto.randomUUID(), accountId, externalId, date: r.date, description: r.description.trim(), amount: r.amount, paymentId: "" }
  }))
}
