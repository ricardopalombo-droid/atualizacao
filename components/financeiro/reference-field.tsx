"use client"

import { useEffect, useId, useRef, useState } from "react"

export type ReferenceKind = "municipios" | "services" | "lc116" | "nbs"
type Entry = { code: string; label: string; lc116?: string }
const cache = new Map<string, Promise<unknown>>()
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
function load(kind: ReferenceKind) {
  const key = kind === "municipios" ? kind : "services"
  if (!cache.has(key)) cache.set(key, fetch(`/fiscal/${key === "municipios" ? "municipios-ibge" : "catalogos-servicos"}.json`).then(async r => {
    if (!r.ok) throw new Error("Lista indisponível")
    return r.json()
  }).catch(e => { cache.delete(key); throw e }))
  return cache.get(key)!.then((data: unknown) => kind === "municipios"
    ? Object.entries(data as Record<string, { name: string; uf: string }>).map(([code, city]) => ({ code, label: `${city.name} / ${city.uf}` }))
    : (data as Record<string, Entry[]>)[kind])
}

export function ReferenceField({ kind, name, value, defaultValue = "", required, onChange }: { kind: ReferenceKind; name?: string; value?: string; defaultValue?: string; required?: boolean; onChange?: (code: string) => void }) {
  const id = useId(), input = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState(value ?? defaultValue), [entries, setEntries] = useState<Entry[]>([])
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [error, setError] = useState("")
  useEffect(() => { let live = true; load(kind).then(rows => { if (live) setEntries(rows) }).catch(() => { if (live) setError("Lista indisponível. Você pode preencher o código manualmente.") }); return () => { live = false } }, [kind])
  useEffect(() => { if (value !== undefined) { setCode(value); if (input.current) input.current.value = value } }, [value])
  useEffect(() => { const field = input.current; const update = () => setCode(field?.value || ""); field?.addEventListener("input", update); return () => field?.removeEventListener("input", update) }, [])
  const selected = entries.find(e => e.code === code)
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const matches = entries.filter(e => terms.every(t => normalize(`${e.code} ${e.label}`).includes(t)))
  function select(entry: Entry) {
    if (!input.current) return
    input.current.value = entry.code; setCode(entry.code); onChange?.(entry.code)
    input.current.dispatchEvent(new Event("input", { bubbles: true }))
    if (entry.lc116) {
      const related = input.current.form?.elements.namedItem("lc116")
      if (related instanceof HTMLInputElement) { related.value = entry.lc116; related.dispatchEvent(new Event("input", { bubbles: true })) }
    }
    setOpen(false); input.current.focus()
  }
  return <span className="pf-reference" onKeyDown={e => { if (open && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); input.current?.focus() } }}>
    <span className="pf-reference-control"><input ref={input} name={name} defaultValue={defaultValue || value || ""} required={required} autoComplete="off" inputMode={kind === "lc116" ? "text" : "numeric"} aria-describedby={`${id}-description`} onChange={e => { setCode(e.target.value); onChange?.(e.target.value) }} /><button type="button" aria-expanded={open} aria-controls={`${id}-list`} onClick={() => { setQuery(""); setOpen(v => !v) }}>Buscar</button></span>
    <small id={`${id}-description`}>{selected?.label || error || "Digite o código ou busque pelo nome na lista."}</small>
    {open && <span className="pf-reference-picker" id={`${id}-list`}><input aria-label="Pesquisar código ou descrição" onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}} placeholder={kind === "municipios" ? "Município, UF ou código IBGE" : "Código ou descrição do serviço"} value={query} autoFocus onChange={e => setQuery(e.target.value)} /><span className="pf-reference-options">{matches.slice(0, 60).map(e => <button type="button" key={e.code} onClick={() => select(e)}><strong>{e.code}</strong><span>{e.label}</span></button>)}{!matches.length && <small>{error || "Nenhum resultado para esta pesquisa."}</small>}</span><small>{matches.length > 60 ? `${matches.length} resultados. Refine a pesquisa para encontrar o código desejado.` : `${matches.length} resultados.`}</small><button type="button" className="pf-reference-close" onClick={() => setOpen(false)}>Fechar lista</button></span>}
  </span>
}
