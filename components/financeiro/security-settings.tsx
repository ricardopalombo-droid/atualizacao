"use client"
import { useEffect, useState } from "react"

export function SecuritySettings({ demo }: { demo: boolean }) {
  const [devices, setDevices] = useState<{ id: string; name: string; expires_at: string }[]>([]), [current, setCurrent] = useState<string | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false)
  useEffect(() => { if (demo) return; let live = true; void fetch("/api/auth/devices", { cache: "no-store" }).then(async r => { const data = await r.json(); if (!r.ok) throw new Error(data.error); if (live) { setDevices(data.devices); setCurrent(data.currentDeviceId) } }).catch(e => { if (live) setError(e.message) }); return () => { live = false } }, [demo])
  async function revoke(id?: string) {
    setBusy(true); setError("")
    try {
      const response = await fetch("/api/auth/devices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(id ? { id } : { all: true }) })
      const result = await response.json(); if (!response.ok) throw new Error(result.error)
      if (result.signInAgain) window.location.assign("/acesso")
      else setDevices(old => old.filter(d => d.id !== id))
    } catch (e) { setError(e instanceof Error ? e.message : "Tente novamente.") }
    finally { setBusy(false) }
  }
  return <section className="pf-card"><div className="pf-card-heading"><div><h2>Dispositivos de confiança</h2><p>Contas exclusivas do Financeiro usam senha e aplicativo autenticador.</p></div></div><div className="pf-whatsapp-body"><p>A confiança dura até 30 dias e pode ser removida antes. Trocar a senha revoga os dispositivos e as sessões anteriores. Guarde seus códigos de recuperação fora deste aparelho.</p>{error && <p role="alert" className="pf-form-error">{error}</p>}{!devices.length && <p>{demo ? "A demonstração não registra dispositivos." : "Nenhum dispositivo de confiança registrado."}</p>}{devices.map(d => <div className="pf-whatsapp-binding" key={d.id}><div><strong>{d.id === current ? "Este dispositivo" : "Dispositivo confirmado"}</strong><p>{d.name}</p><small>Válido até {new Date(d.expires_at).toLocaleString("pt-BR")}</small></div><button className="pf-button pf-secondary" disabled={busy} onClick={() => void revoke(d.id)}>Remover confiança</button></div>)}{!!devices.length && <button className="pf-button pf-secondary" disabled={busy} onClick={() => void revoke()}>Remover confiança de todos</button>}</div></section>
}
