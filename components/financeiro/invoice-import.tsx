"use client"

import { useRef, useState } from "react"
import { Download, FileText, LoaderCircle } from "lucide-react"
import { lastImportedDps, parseInvoiceXml } from "@/lib/financeiro/invoice-import"
import { importedInvoiceSchema, moneyLabel, today, type Command, type FinanceState, type ImportedInvoice } from "@/lib/financeiro/model"

const documentId = (v: string) => v.replace(/[^a-z0-9]/gi, "").toUpperCase()
export function InvoiceImport({ state, run, busy }: { state: FinanceState; run: (c: Command) => Promise<boolean>; busy: boolean }) {
  const [preview, setPreview] = useState<ImportedInvoice[]>([]), [selected, setSelected] = useState<string[]>([]), [errors, setErrors] = useState<string[]>([]), [reading, setReading] = useState(false), [notice, setNotice] = useState("")
  const lock = useRef(false)
  const [importContacts, setImportContacts] = useState(true)
  const [generateReceivables, setGenerateReceivables] = useState(true), [dueDates, setDueDates] = useState<Record<string, string>>({})
  async function read(files: File[]) {
    if (!files.length || lock.current || busy) return
    setErrors([]); setPreview([]); setSelected([]); setNotice(""); setGenerateReceivables(true); setImportContacts(true)
    lock.current = true; setReading(true)
    const problems: string[] = [], docs: ImportedInvoice[] = []
    try {
      if (!state.company.document) throw new Error("Informe o CNPJ/CPF da empresa antes de importar.")
      if (files.length > 50 || files.reduce((n, f) => n + f.size, 0) > 3_000_000) throw new Error("Envie até 50 arquivos somando no máximo 3 MB.")
      const xmlFiles: { name: string; raw: string }[] = []
      let total = 0
      for (const file of files) {
        if (/\.xml$/i.test(file.name)) {
          if (file.size > 200000) throw new Error(`${file.name}: XML acima de 200 KB.`)
          const raw = await file.text(); total += raw.length; xmlFiles.push({ name: file.name, raw })
        } else if (/\.zip$/i.test(file.name)) {
          const { default: JSZip } = await import("jszip")
          const zip = await JSZip.loadAsync(await file.arrayBuffer())
          const entries = Object.values(zip.files).filter(e => !e.dir)
          if (entries.length > 100) throw new Error("O ZIP possui mais de 100 arquivos. Divida o lote.")
          for (const entry of entries) {
            if (!/\.xml$/i.test(entry.name)) { problems.push(`${entry.name}: ignorado (não é XML).`); continue }
            const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize
            if (typeof size !== "number" || size > 200000 || total + size > 600000) throw new Error("O lote descompactado excede 600 KB ou possui XML acima de 200 KB. Divida o ZIP.")
            const raw = await entry.async("string"); total += raw.length; xmlFiles.push({ name: entry.name, raw })
          }
        } else problems.push(`${file.name}: envie XML ou ZIP.`)
        if (total > 600000 || xmlFiles.length > 50) throw new Error("Divida o lote em até 50 XMLs, somando no máximo 600 KB descompactados.")
      }
      for (const file of xmlFiles) {
        try {
          const doc = importedInvoiceSchema.parse(parseInvoiceXml(file.raw, file.name))
          if (![doc.issuer.document, doc.recipient.document].some(d => documentId(d) === documentId(state.company.document))) throw new Error("XML de outra empresa. Selecione a empresa correspondente.")
          if (docs.some(d => d.externalKey === doc.externalKey)) { problems.push(`${file.name}: repetido no lote.`); continue }
          docs.push(doc)
        } catch (e) { problems.push(`${file.name}: ${e instanceof Error ? e.message.slice(0, 200) : "XML não reconhecido."}`) }
      }
      setDueDates(Object.fromEntries(docs.map(d => [d.id, today()]))); setPreview(docs); setSelected(docs.filter(d => !state.importedInvoices.some(old => old.externalKey === d.externalKey)).map(d => d.id))
      if (!docs.length && !problems.length) problems.push("Nenhum XML encontrado.")
    } catch (e) { problems.push(e instanceof Error ? e.message : "Não foi possível ler o lote.") }
    finally { setErrors(problems); setReading(false); lock.current = false }
  }
  async function confirm() {
    const docs = preview.filter(d => selected.includes(d.id))
    if (lock.current || busy || !docs.length) return
    lock.current = true; setReading(true); setErrors([])
    try {
      if (JSON.stringify(docs).length > 850000) throw new Error("Lote muito grande. Importe menos XMLs por vez.")
      if (generateReceivables && docs.some(d => d.environment === "producao" && documentId(d.issuer.document) === documentId(state.company.document) && (d.netAmount ?? d.amount) > 0 && !dueDates[d.id])) throw new Error("Informe o vencimento de cada conta a receber.")
      if (!await run({ type: "import-invoices", value: { documents: docs, importContacts, ...(generateReceivables ? { receivables: { dates: Object.fromEntries(docs.filter(d => dueDates[d.id]).map(d => [d.id, dueDates[d.id]])) } } : {}) } })) return
      setNotice(`${docs.length} XMLs importados. ${generateReceivables ? "Contas a receber geradas para notas próprias de produção com valor positivo e sem recebível vinculado." : "Geração de contas a receber desmarcada."} Nenhuma baixa ou nova nota fiscal foi emitida.`)
      setPreview([]); setSelected([])
    } catch (e) { setErrors([e instanceof Error ? e.message : "Erro ao importar XML."]) }
    finally { lock.current = false; setReading(false) }
  }
  const last = lastImportedDps(state.importedInvoices, state.company.document)
  return <section className="pf-card pf-import-panel"><div className="pf-card-heading"><div><h2>Importar XML de NF-e / NFS-e</h2><p>Histórico de notas emitidas e recebidas, separado por empresa.</p></div><FileText size={23} /></div><div className="pf-import-controls"><label>XMLs ou ZIP com XMLs<input type="file" accept=".xml,.zip" multiple disabled={busy || reading} onChange={e => { void read(Array.from(e.target.files ?? [])); e.target.value = "" }} /></label>{reading && <span role="status"><LoaderCircle className="pf-spin" size={17} />Lendo documentos…</span>}</div><p className="pf-import-note">Layouts: NFS-e nacional, ABRASF básico e NF-e. A importação preserva o XML e lê a DPS quando existir. Não transmite documentos, não consulta cancelamentos e não valida assinatura ou autorização na Fazenda.</p>{last.length > 0 && <div className="pf-import-summary"><strong>Maior DPS importada de emissão própria em produção</strong>{last.map(d => <span key={d.series}>Série {d.series || "não informada"}: DPS {d.number}</span>)}<small>É o maior número encontrado nos arquivos importados. Confira emissões feitas fora do PalSys antes de definir a próxima DPS.</small></div>}
    {!!errors.length && <div className="pf-import-note pf-import-errors" role="alert"><strong>Arquivos que exigem atenção</strong><ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}{notice && <p className="pf-import-note" role="status">{notice}</p>}
    {!!preview.length && <><div className="pf-table-wrap pf-import-preview"><table><thead><tr><th>Importar</th><th>Documento</th><th>Emissão</th><th>Emitente / tomador</th><th>Valor</th><th>DPS</th>{generateReceivables && <th>Vencimento</th>}</tr></thead><tbody>{preview.map(d => { const duplicate = state.importedInvoices.some(old => old.externalKey === d.externalKey); return <tr key={d.id}><td><input type="checkbox" aria-label={`Importar nota ${d.number}`} checked={selected.includes(d.id)} disabled={busy || reading || duplicate} onChange={e => setSelected(old => e.target.checked ? [...old, d.id] : old.filter(id => id !== d.id))} /></td><td><strong>{d.kind.toUpperCase()} {d.number}</strong><small>{duplicate ? "Já importado" : d.environment} · {d.fileName}</small></td><td>{d.issuedAt.split("-").reverse().join("/")}</td><td>{d.issuer.name}<small>{d.recipient.name || "Tomador não identificado"}</small></td><td>{moneyLabel(d.amount)}</td><td>{d.dpsNumber ? `${d.dpsNumber} / série ${d.dpsSeries}` : "Não informada"}</td>{generateReceivables && <td>{!duplicate && d.environment === "producao" && documentId(d.issuer.document) === documentId(state.company.document) && (d.netAmount ?? d.amount) > 0 ? <input aria-label={`Vencimento da nota ${d.number}`} type="date" value={dueDates[d.id] || ""} required disabled={busy || reading || !selected.includes(d.id)} onChange={e => setDueDates(old => ({ ...old, [d.id]: e.target.value }))} /> : "—"}</td>}</tr> })}</tbody></table></div><label className="pf-import-checkbox"><input type="checkbox" checked={importContacts} disabled={busy || reading || generateReceivables} onChange={e => setImportContacts(e.target.checked)} />Cadastrar clientes e fornecedores encontrados nos XMLs (completar apenas campos vazios)</label><label className="pf-import-checkbox"><input type="checkbox" checked={generateReceivables} disabled={busy || reading} onChange={e => { setGenerateReceivables(e.target.checked); if (e.target.checked) setImportContacts(true) }} />Gerar contas a receber das notas de emissão própria em produção</label>{generateReceivables && <div className="pf-import-controls"><p className="pf-import-note">Confira o vencimento de cada documento na tabela. O valor líquido da nota será usado quando disponível. Notas recebidas, de homologação ou já vinculadas não geram novo recebível.</p></div>}<div className="pf-import-actions"><button className="pf-button pf-secondary" disabled={busy || reading} onClick={() => setPreview([])}>Descartar prévia</button><button className="pf-button pf-primary" disabled={busy || reading || !selected.length} onClick={() => void confirm()}><Download size={16} />Importar {selected.length} XMLs selecionados</button></div></>}
  </section>
}
