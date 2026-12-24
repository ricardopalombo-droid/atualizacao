"use client"

import { useRef, useState, type FormEvent } from "react"
import { Download, LoaderCircle, X } from "lucide-react"
import { importAmount, importDate, parseCsv, parseOfx, parsePdfStatement, parseTable, statementEntries, suggestColumns, type ColumnMap, type StatementPreview, type StatementRow } from "@/lib/financeiro/bank-import"
import { matchBankAccount, moneyLabel, today, uid, type Command, type FinanceState } from "@/lib/financeiro/model"

type AccountDraft = { id: string; name: string; bank: string; bankCode: string; agency: string; number: string; openingBalance: string; openingDate: string }

export function BankImport({ state, accountId, setAccountId, workspaceId, run, busy, afterImport }: { state: FinanceState; accountId: string; setAccountId: (id: string) => void; workspaceId: string; run: (c: Command) => Promise<boolean>; busy: boolean; afterImport: (month: string) => void }) {
  const [preview, setPreview] = useState<StatementPreview | null>(null)
  const [table, setTable] = useState<unknown[][] | null>(null)
  const [columns, setColumns] = useState<ColumnMap>(suggestColumns([]))
  const [header, setHeader] = useState(0), [reading, setReading] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState(""), [fileName, setFileName] = useState("")
  const [preparedAccount, setPreparedAccount] = useState("")
  const [accountDraft, setAccountDraft] = useState<AccountDraft | null>(null), [accountConfirmed, setAccountConfirmed] = useState(false)
  const lock = useRef(false)
  const unavailable = busy || reading

  async function read(file?: File) {
    if (!file || unavailable || lock.current) return
    setError(""); setNotice(""); setPreview(null); setTable(null); setAccountDraft(null); setAccountConfirmed(false)
    try {
      if (!file.size || file.size > 3_000_000) throw new Error("Envie arquivos de até 3 MB.")
      lock.current = true; setReading(true); setPreparedAccount(accountId); setFileName(file.name)
      if (/\.(ofx|ofc)$/i.test(file.name)) setPreview(parseOfx(await file.text()))
      else if (/\.pdf$/i.test(file.name)) {
        if (!workspaceId) throw new Error("Para ler PDF, entre no ambiente real e cadastre uma empresa. Na demonstração, utilize OFX ou planilha.")
        const form = new FormData(); form.set("workspaceId", workspaceId); form.set("file", file)
        const response = await fetch("/api/financeiro/extrato-pdf", { method: "POST", body: form })
        const data = await response.json(); if (!response.ok) throw new Error(data.error || "Erro ao ler PDF.")
        setPreview(parsePdfStatement(data.text))
      } else if (/\.(xlsx?|csv)$/i.test(file.name)) {
        let rows: unknown[][]
        if (/\.csv$/i.test(file.name)) rows = parseCsv(await file.text())
        else {
          const XLSX = await import("xlsx")
          const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true, sheetRows: 2100 })
          if (workbook.SheetNames.length > 1) setNotice(`Lendo a primeira aba: ${workbook.SheetNames[0]}. Exporte outras abas separadamente.`)
          const sheet = workbook.Sheets[workbook.SheetNames[0]]
          rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "", blankrows: false }).map(r => r.map(c => c instanceof Date ? `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, "0")}-${String(c.getDate()).padStart(2, "0")}` : c))
        }
        if (rows.length > 2001) throw new Error("Divida a planilha em até 2.000 movimentos por arquivo.")
        if (rows.some(r => r.length > 60)) throw new Error("A planilha deve ter no máximo 60 colunas.")
        const found = rows.slice(0, 30).findIndex(r => { const c = suggestColumns(r); return c.date >= 0 && c.description >= 0 })
        const h = Math.max(0, found), map = suggestColumns(rows[h] ?? [])
        setTable(rows); setHeader(h); setColumns(map)
      } else throw new Error("Formatos aceitos: OFX, OFC, XLS, XLSX, CSV e PDF.")
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível ler o arquivo.") }
    finally { lock.current = false; setReading(false) }
  }
  function update(index: number, change: Partial<StatementRow>) { setPreview(p => p ? { ...p, rows: p.rows.map((r, i) => i === index ? { ...r, ...change, issue: "" } : r) } : p) }
  function chooseAccount(id: string) { setAccountId(id); setPreparedAccount(id); setAccountConfirmed(false); setAccountDraft(null); setError("") }
  function newAccount() {
    const found = preview?.account
    const firstDate = preview?.rows.map(r => r.date).filter(Boolean).sort()[0] || today()
    setAccountDraft({ id: uid(), name: [found?.bank || found?.bankCode || "Conta do extrato", found?.number].filter(Boolean).join(" · "), bank: found?.bank || "", bankCode: found?.bankCode || "", agency: found?.agency || "", number: found?.number || "", openingBalance: ((preview?.openingBalance ?? 0) / 100).toFixed(2), openingDate: preview?.startDate || firstDate })
    setError("")
  }
  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!accountDraft || unavailable || lock.current) return
    setError(""); setNotice("")
    try {
      if (!accountDraft.bank.trim() && !accountDraft.bankCode.trim()) throw new Error("Informe o banco ou seu código.")
      if (!accountDraft.number.trim()) throw new Error("Informe o número da conta.")
      if (state.accounts.some(a => a.type === "banco" && matchBankAccount(a, accountDraft) !== "none")) throw new Error("Essa conta já está cadastrada ou possui dados semelhantes. Use o cadastro existente ou revise banco e agência.")
      const openingBalance = importAmount(Number(accountDraft.openingBalance.replace(",", ".")))
      if (openingBalance === null || !importDate(accountDraft.openingDate)) throw new Error("Confira o saldo e a data inicial da conta.")
      const firstDate = preview?.rows.map(r => r.date).filter(Boolean).sort()[0]
      if (firstDate && accountDraft.openingDate > firstDate) throw new Error("A data do saldo inicial deve ser anterior ou igual ao primeiro movimento.")
      lock.current = true; setReading(true)
      const account = { ...accountDraft, type: "banco", openingBalance, active: true }
      if (!await run({ type: "save", collection: "accounts", value: account })) return
      chooseAccount(account.id)
      setAccountConfirmed(true)
      setNotice("Conta cadastrada e selecionada. Confira os movimentos e confirme a importação abaixo.")
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível cadastrar a conta.") }
    finally { lock.current = false; setReading(false) }
  }
  async function confirm() {
    if (!preview || unavailable || lock.current) return
    setError(""); setNotice("")
    try {
      if (!accountId) throw new Error("Selecione uma conta cadastrada ou cadastre a conta identificada no extrato.")
      if (accountConflict && !accountConfirmed) throw new Error("Confirme os dados da conta selecionada antes de importar.")
      if (preparedAccount !== accountId) throw new Error("A conta selecionada mudou. Leia o extrato novamente.")
      const rows = preview.rows.filter(r => r.selected)
      if (!rows.length || rows.length > 2000) throw new Error("Selecione de 1 a 2.000 movimentos.")
      lock.current = true; setReading(true)
      const candidates = preview.rows.filter(r => r.selected || (importDate(r.date) && r.description.trim() && r.amount !== null && r.amount !== 0))
      const prepared = await statementEntries(candidates, accountId)
      const entries = prepared.filter((_, i) => candidates[i].selected)
      if (JSON.stringify(entries).length > 850000) throw new Error("Lote muito grande. Divida o extrato em períodos menores.")
      const seen = new Set(state.bankEntries.filter(e => e.accountId === accountId).map(e => e.externalId))
      const fresh = entries.filter(e => { if (seen.has(e.externalId)) return false; seen.add(e.externalId); return true })
      if (!await run({ type: "import-bank", value: entries })) return
      setNotice(`${fresh.length} movimentos importados; ${entries.length - fresh.length} repetidos ignorados. Nenhuma baixa foi feita automaticamente.`)
      if (fresh.length) afterImport(fresh[0].date.slice(0, 7))
      setPreview(null); setTable(null)
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível importar.") }
    finally { lock.current = false; setReading(false) }
  }
  const selected = preview?.rows.filter(r => r.selected) ?? []
  const detected = preview?.account
  const matches = detected?.number ? state.accounts.filter(a => a.type === "banco" && matchBankAccount(a, detected) !== "none") : []
  const selectedAccount = state.accounts.find(a => a.id === accountId)
  const accountConflict = !!(detected?.number && selectedAccount?.number && matchBankAccount(selectedAccount, detected) === "none")
  const draftMatches = accountDraft ? state.accounts.filter(a => a.type === "banco" && matchBankAccount(a, accountDraft) !== "none") : []
  return <section className="pf-card pf-import-panel">
    <div className="pf-card-heading"><div><h2>Importar extrato bancário</h2><p>Confira os movimentos e depois vincule cada um na conciliação.</p></div><Download size={23} /></div>
    <div className="pf-import-controls"><label>Banco / conta do extrato<select aria-label="Banco / conta do extrato" value={accountId} disabled={unavailable} onChange={e => chooseAccount(e.target.value)}><option value="">Selecione ou identifique pelo arquivo</option>{state.accounts.filter(a => a.active).map(a => <option key={a.id} value={a.id}>{a.name}{a.number ? ` · ${a.number}` : ""}</option>)}</select></label><label>Arquivo OFX, OFC, XLS, XLSX, CSV ou PDF<input type="file" accept=".ofx,.ofc,.xls,.xlsx,.csv,.pdf" disabled={unavailable} onChange={e => { void read(e.target.files?.[0]); e.target.value = "" }} /></label>{reading && <span role="status"><LoaderCircle className="pf-spin" size={17} />Processando…</span>}</div>
    {!state.accounts.some(a => a.active) && <p className="pf-import-note">Você pode escolher o arquivo primeiro e cadastrar a conta pela prévia do extrato.</p>}
    <p className="pf-import-note">PDF com texto selecionável: leitura inicial para Nubank e linhas com data, descrição e valor. Confira cada linha; outros layouts podem exigir revisão. OFX é o formato preferido. Até 3 MB, 2.000 movimentos e 40 páginas de PDF.</p>
    {error && <p className="pf-form-error" role="alert">{error}</p>}{notice && <p className="pf-import-note" role="status">{notice}</p>}
    {table && <div className="pf-column-mapping"><h3>Mapear colunas da planilha</h3><label>Linha do cabeçalho<select value={header} onChange={e => { const h = Number(e.target.value); setHeader(h); setColumns(suggestColumns(table[h])) }}>{table.slice(0, 30).map((r, i) => <option key={i} value={i}>{i + 1} · {r.map(c => String(c)).join(" / ").slice(0, 110)}</option>)}</select></label><div className="pf-mapping-grid">{Object.entries({ date: "Data", description: "Descrição / histórico", amount: "Valor com sinal", debit: "Débito / saída (se separado)", credit: "Crédito / entrada (se separado)", id: "Identificador (opcional)" }).map(([key, label]) => <label key={key}>{label}<select value={columns[key as keyof ColumnMap]} onChange={e => setColumns(c => ({ ...c, [key]: Number(e.target.value) }))}><option value={-1}>Não usar</option>{(table[header] ?? []).map((h, i) => <option key={i} value={i}>{i + 1} · {String(h || "Sem título")}</option>)}</select></label>)}</div><button className="pf-button pf-secondary" disabled={unavailable} onClick={() => { try { setError(""); setPreview(parseTable(table, header, columns)) } catch (e) { setError(e instanceof Error ? e.message : "Revise as colunas.") } }}>Gerar prévia</button></div>}
    {preview && <><div className="pf-import-summary"><strong>{fileName} · {preview.rows.length} movimentos</strong>{preview.accountHint && <span>Conta no arquivo: {preview.accountHint} — confira com a conta selecionada.</span>}{preview.warnings.map(w => <p key={w}>{w}</p>)}<span>{selected.length} selecionados · Entradas {moneyLabel(selected.reduce((s, r) => s + Math.max(0, r.amount ?? 0), 0))} · Saídas {moneyLabel(selected.reduce((s, r) => s + Math.max(0, -(r.amount ?? 0)), 0))}</span></div>
      <div className="pf-statement-account"><h3>{detected ? "Conta identificada no extrato" : "Conta para este extrato"}</h3>{detected ? <p>Banco: <strong>{detected.bank || detected.bankCode || "Não identificado"}</strong> · Agência: <strong>{detected.agency || "Não identificada"}</strong> · Conta: <strong>{detected.number || "Não identificada"}</strong></p> : <p>O arquivo não trouxe dados suficientes da conta. Selecione uma conta existente ou complete o cadastro abaixo.</p>}{matches.map(a => <div key={a.id} className="pf-account-match"><span>Cadastro encontrado: <strong>{a.name}</strong>{!a.active && " (inativo — reative em Caixa e bancos)"}</span><button type="button" className="pf-button pf-secondary" disabled={unavailable || !a.active} onClick={() => chooseAccount(a.id)}>Usar conta cadastrada</button></div>)}{!accountDraft && <button type="button" className="pf-button pf-secondary" disabled={unavailable} onClick={newAccount}>{detected ? "Cadastrar conta identificada" : "Cadastrar nova conta"}</button>}
      {accountDraft && <form className="pf-account-draft" onSubmit={e => void saveAccount(e)}><h4>Revise e confirme o cadastro da conta</h4><div className="pf-mapping-grid">{Object.entries({ name: "Nome da conta", bank: "Banco", bankCode: "Código do banco (opcional)", agency: "Agência", number: "Número da conta", openingBalance: "Saldo anterior aos movimentos (R$)", openingDate: "Data do saldo inicial" }).map(([key, label]) => <label key={key}>{label}<input name={key} aria-label={label} type={key === "openingDate" ? "date" : key === "openingBalance" ? "number" : "text"} step={key === "openingBalance" ? "0.01" : undefined} required={["name", "number", "openingBalance", "openingDate"].includes(key)} maxLength={key === "bankCode" ? 20 : 100} value={accountDraft[key as keyof AccountDraft]} disabled={unavailable} onChange={e => { const value = e.target.value; setAccountDraft(d => d ? { ...d, [key]: value } : d) }} /></label>)}</div><p>{preview.openingBalance !== null && preview.openingBalance !== undefined ? "O saldo inicial foi lido do resumo do extrato. Confira esse valor antes de salvar." : "Confira o saldo anterior ao primeiro movimento. Quando ele não consta no arquivo, o cadastro começa com zero editável."}</p>{draftMatches.length > 0 && <p role="alert">Já há uma conta com esses dados bancários. Utilize o cadastro existente ou revise os campos.</p>}<div className="pf-import-actions"><button type="button" className="pf-button pf-secondary" disabled={unavailable} onClick={() => setAccountDraft(null)}>Cancelar cadastro</button><button className="pf-button pf-primary" disabled={unavailable || !!draftMatches.length}>Salvar e usar esta conta</button></div></form>}
      {accountConflict && <label className="pf-import-checkbox"><input type="checkbox" checked={accountConfirmed} disabled={unavailable} onChange={e => setAccountConfirmed(e.target.checked)} />Os dados selecionados diferem do arquivo. Conferi e confirmo que o extrato pertence a esta conta.</label>}</div>
      <div className="pf-table-wrap pf-import-preview"><table><thead><tr><th>Importar</th><th>Data</th><th>Descrição</th><th>Valor (R$)</th><th>Revisão</th></tr></thead><tbody>{preview.rows.map((r, i) => <tr key={i}><td><input type="checkbox" aria-label={`Importar movimento ${i + 1}`} checked={r.selected} disabled={unavailable} onChange={e => update(i, { selected: e.target.checked })} /></td><td><input aria-label={`Data ${i + 1}`} type="date" value={r.date} disabled={unavailable} onChange={e => update(i, { date: e.target.value })} /></td><td><input aria-label={`Descrição ${i + 1}`} value={r.description} maxLength={500} disabled={unavailable} onChange={e => update(i, { description: e.target.value })} /></td><td><input aria-label={`Valor ${i + 1}`} type="number" step="0.01" defaultValue={r.amount === null ? "" : (r.amount / 100).toFixed(2)} disabled={unavailable} onChange={e => update(i, { amount: e.target.value === "" ? null : importAmount(Number(e.target.value)) })} /></td><td>{r.issue || (r.externalId && state.bankEntries.some(old => old.accountId === accountId && old.externalId === r.externalId) ? "Já importado" : "Conferir")}</td></tr>)}</tbody></table></div><div className="pf-import-actions"><button className="pf-button pf-secondary" disabled={unavailable} onClick={() => { setPreview(null); setTable(null); setAccountDraft(null) }}><X size={16} />Descartar prévia</button><button className="pf-button pf-primary" disabled={unavailable || !selected.length || !accountId || !!accountDraft || (accountConflict && !accountConfirmed)} onClick={() => void confirm()}>Confirmar importação de {selected.length} movimentos</button></div></>}
  </section>
}
