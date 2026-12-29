"use client"

import { useEffect, useRef, useState } from "react"
import { LoaderCircle, Search } from "lucide-react"
import { normalizeCnpj, validNumericCnpj } from "@/lib/financeiro/cnpj"

export function CnpjLookup({ demo, onBusy }: { demo: boolean; onBusy: (busy: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState(false)
  useEffect(() => () => { controller.current?.abort(); onBusy(false) }, [onBusy])

  async function lookup() {
    const form = ref.current?.closest("form")
    const document = form?.elements.namedItem("document") as HTMLInputElement | null
    if (!form || !document || busy) return
    const cnpj = normalizeCnpj(document.value)
    setError(false); setMessage("")
    if (!validNumericCnpj(cnpj)) {
      setError(true); setMessage("Informe um CNPJ numérico válido com 14 dígitos no campo CNPJ. A consulta atende somente CNPJ numérico."); document.focus(); return
    }
    const current = new AbortController()
    controller.current = current
    setBusy(true); onBusy(true)
    try {
      const response = await fetch(`/api/financeiro/cnpj?cnpj=${encodeURIComponent(cnpj)}`, { signal: current.signal, cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Não foi possível consultar o CNPJ.")
      if (normalizeCnpj(document.value) !== cnpj) throw new Error("O CNPJ foi alterado durante a consulta. Consulte novamente.")
      for (const [name, value] of Object.entries(data.company)) {
        const field = form.elements.namedItem(name)
        if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && typeof value === "string" && value) { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })) }
      }
      const municipality = form.elements.namedItem("municipalCode")
      setMessage(municipality && !data.company.municipalCode
        ? "Dados preenchidos. O município não foi identificado com segurança; use Buscar no campo Município para selecioná-lo. Revise antes de salvar."
        : "Dados preenchidos, incluindo o município quando identificado. Revise antes de salvar. Campos não retornados foram mantidos.")
    } catch (e) {
      if (current.signal.aborted) return
      setError(true); setMessage(e instanceof Error ? e.message : "Consulta indisponível. Preencha os dados manualmente.")
    } finally {
      if (!current.signal.aborted) { setBusy(false); onBusy(false) }
    }
  }

  return <div ref={ref} className="pf-cnpj-lookup">
    <button type="button" className="pf-button pf-secondary" disabled={busy || demo} onClick={() => void lookup()}>{busy ? <LoaderCircle size={17} className="pf-spin" /> : <Search size={17} />}{busy ? "Consultando CNPJ…" : "Buscar dados pelo CNPJ"}</button>
    <small>{demo ? "Entre na sua conta para consultar CNPJs." : "Digite o CNPJ e busque razão social, endereço e contatos disponíveis."}</small>
    {message && <p className={error ? "pf-cnpj-error" : ""} role={error ? "alert" : "status"}>{message}</p>}
  </div>
}
