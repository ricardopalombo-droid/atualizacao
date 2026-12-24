"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { invoicePrintHtml, nationalDanfseData, type DanfseOptions } from "@/lib/financeiro/invoice-print"
import { balance, moneyLabel, type FinanceState, type ImportedInvoice } from "@/lib/financeiro/model"

export function InvoiceHistory({ state, month, issuedOnly = false, onGenerateReceivable }: { state: FinanceState; month: string; issuedOnly?: boolean; onGenerateReceivable?: (doc: ImportedInvoice) => void }) {
  const [allMonths, setAllMonths] = useState(true)
  const [doc, setDoc] = useState<ImportedInvoice | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [municipalities, setMunicipalities] = useState<DanfseOptions["municipalities"]>()
  const [loadedHtml, setLoadedHtml] = useState(""), [printError, setPrintError] = useState("")
  const national = useMemo(() => doc ? nationalDanfseData(doc) : null, [doc])
  const html = useMemo(() => doc ? invoicePrintHtml(doc, { municipalities }) : "", [doc, municipalities])
  const printReady = !!doc && !!html && loadedHtml === html
  useEffect(() => { if (doc) dialog.current?.showModal() }, [doc])
  useEffect(() => { setLoadedHtml(""); setPrintError("") }, [doc])
  useEffect(() => {
    if (!doc || !national || municipalities) return
    const controller = new AbortController()
    void fetch("/fiscal/municipios-ibge.json", { signal: controller.signal }).then(async r => {
      if (!r.ok) throw new Error("Tabela indisponível")
      setMunicipalities(await r.json())
    }).catch(() => { if (!controller.signal.aborted) setPrintError("Não foi possível carregar a tabela de municípios. Feche a visualização e tente novamente.") })
    return () => controller.abort()
  }, [doc, national, municipalities])
  const document = state.company.document.replace(/\W/g, "")
  const rows = state.importedInvoices.filter(d => (allMonths || d.issuedAt.startsWith(month)) && (!issuedOnly || d.issuer.document === document))
  function download(doc: ImportedInvoice) {
    const url = URL.createObjectURL(new Blob([doc.xml], { type: "application/xml;charset=utf-8" }))
    const link = window.document.createElement("a"); link.href = url; link.download = `${doc.kind}-${doc.number}.xml`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="pf-card"><div className="pf-card-heading"><div><h2>Notas importadas por XML</h2><p>{issuedOnly ? "Emissão própria" : "Emitidas e recebidas"} · Histórico importado, sem consulta de situação atual na Fazenda.</p></div><div><label className="pf-import-checkbox"><input type="checkbox" checked={allMonths} onChange={e => setAllMonths(e.target.checked)} />Mostrar todos os meses</label><span className="pf-badge">{rows.length} documentos · {allMonths ? "todos os meses" : month.split("-").reverse().join("/")}</span></div></div><div className="pf-table-wrap"><table><thead><tr><th>Documento</th><th>Emissão</th><th>Emitente / tomador</th><th>Valor</th><th>DPS / série</th><th>Ações</th></tr></thead><tbody>{rows.map(d => <tr key={d.id}><td><strong>{d.kind.toUpperCase()} {d.number}</strong><small>{d.environment} · {d.issuer.document === document ? "Emitida" : "Recebida"}</small></td><td>{d.issuedAt.split("-").reverse().join("/")}</td><td>{d.issuer.name}<small>{d.recipient.name || "Não informado"}</small></td><td>{moneyLabel(d.amount)}</td><td>{d.dpsNumber ? `${d.dpsNumber} / ${d.dpsSeries}` : "—"}</td><td><div className="pf-row-actions"><button className="pf-small-button" onClick={() => setDoc(d)}>Conferir / imprimir</button><button className="pf-text-button" onClick={() => download(d)}>XML</button>{d.issuer.document === document && d.environment === "producao" && onGenerateReceivable && (state.bills.some(b => b.invoiceId === d.id) ? <span className="pf-badge">{state.bills.filter(b => b.invoiceId === d.id).every(b => balance(state, b) === 0) ? "Recebido" : "Conta a receber gerada"}</span> : <button className="pf-small-button" onClick={() => onGenerateReceivable(d)}>Gerar conta a receber</button>)}</div></td></tr>)}</tbody></table>{!rows.length && <p className="pf-import-note">Nenhum XML encontrado neste período para esta empresa. Confira o filtro ou acesse Importações para adicionar notas.</p>}</div>
    {doc && <dialog ref={dialog} className="pf-invoice-overlay" onCancel={() => setDoc(null)} aria-label={`Visualização da nota ${doc.number}`}><div className="pf-invoice-toolbar"><strong>{national ? "DANFSe" : "Espelho do XML"} · {doc.number}</strong><button className="pf-button pf-secondary" disabled={!printReady || (!!national && !municipalities) || !!printError} onClick={() => frame.current?.contentWindow?.print()}>Imprimir / salvar PDF</button><button className="pf-button pf-secondary" onClick={() => { dialog.current?.close(); setDoc(null) }}>Fechar</button></div>{national && <small>A4 · escala 100% · desative cabeçalhos e rodapés do navegador.</small>}{printError && <p role="alert">{printError}</p>}<iframe ref={frame} title={national ? "DANFSe - Documento Auxiliar da NFS-e" : "Espelho de conferência do XML"} srcDoc={html} onLoad={() => {
      const content = frame.current?.contentDocument
      void content?.fonts.ready.then(() => {
        if (frame.current?.contentDocument !== content) return
        const logo = content.querySelector<HTMLImageElement>(".logo")
        if (logo && (!logo.complete || !logo.naturalWidth)) setPrintError("Não foi possível carregar a logo da NFS-e. Feche a visualização e tente novamente.")
        else {
          const paper = content.querySelector<HTMLElement>(".danfse")
          if (paper && paper.getBoundingClientRect().height > 294 * 96 / 25.4) setPrintError("O conteúdo ultrapassa uma página A4. A impressão foi bloqueada para evitar um DANFSe fora do padrão.")
          else setLoadedHtml(html)
        }
      })
    }} sandbox="allow-same-origin allow-modals" /></dialog>}
  </section>
}
