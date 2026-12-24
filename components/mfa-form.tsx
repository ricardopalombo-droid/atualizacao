"use client"
import Link from "next/link"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"

export function MfaForm() {
  const router = useRouter()
  const [data, setData] = useState<{ setup: boolean; secret?: string; qr?: string } | null>(null)
  const [code, setCode] = useState(""), [remember, setRemember] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("")
  const [recovery, setRecovery] = useState<string[]>([]), [destination, setDestination] = useState("/financeiro")
  useEffect(() => { const controller = new AbortController(); void fetch("/api/auth/mfa", { cache: "no-store", signal: controller.signal }).then(async r => { const v = await r.json(); if (!r.ok) throw new Error(v.error); setData(v) }).catch(e => { if (!controller.signal.aborted) setError(e.message || "Entre novamente.") }); return () => controller.abort() }, [])
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setError("")
    try {
      const response = await fetch("/api/auth/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code.trim(), remember }) })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || "Não foi possível validar o código.")
      const target = result.redirectTo === "/painel" ? "/painel" : "/financeiro"
      if (result.recoveryCodes?.length) { setData(null); setRecovery(result.recoveryCodes); setDestination(target) }
      else { router.replace(target); router.refresh() }
    } catch (e) { setError(e instanceof Error ? e.message : "Tente novamente.") }
    finally { setBusy(false) }
  }
  return <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm"><h1 className="text-2xl font-bold text-slate-900">{recovery.length ? "Guarde seus códigos de recuperação" : data?.setup ? "Ativar autenticador" : "Verificação em dois fatores"}</h1>
    {recovery.length ? <><p className="my-4 text-slate-600">Guarde estes códigos em um lugar seguro, separado deste dispositivo. Cada um funciona uma única vez se você perder o acesso ao aplicativo. Eles não serão mostrados novamente.</p><div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 font-mono">{recovery.map(v => <span key={v}>{v}</span>)}</div><button onClick={() => { router.replace(destination); router.refresh() }} className="mt-6 w-full rounded-xl bg-yellow-400 p-3 font-bold text-slate-900">Guardei os códigos. Continuar</button></> : <>
      {data?.setup && <><p className="mt-4 text-slate-600">No Google Authenticator, Microsoft Authenticator ou outro aplicativo compatível, adicione uma conta lendo o QR Code.</p><img className="mx-auto my-5 h-56 w-56" src={data.qr} alt="QR Code para configurar seu autenticador PalSys" /><details className="my-4 break-all text-sm"><summary>Configurar manualmente</summary><p className="mt-3 font-mono">{data.secret}</p><p>Conta PalSys · código de 6 dígitos · troca a cada 30 segundos.</p></details></>}
      {data && <form onSubmit={submit} className="mt-6 grid gap-4"><label className="text-sm font-semibold text-slate-700">{data.setup ? "Código de 6 dígitos do aplicativo" : "Código do autenticador ou de recuperação"}<input value={code} onChange={e => setCode(e.target.value)} autoComplete="one-time-code" autoFocus maxLength={20} required className="mt-2 w-full rounded-xl border border-slate-300 p-3 text-lg" /></label><label className="flex items-start gap-3 text-sm text-slate-700"><input className="mt-1" type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />Confiar neste dispositivo por 30 dias</label><p className="text-sm text-slate-500">Use essa opção somente em aparelhos particulares. A senha continua sendo exigida no login.</p><button disabled={busy} className="rounded-xl bg-yellow-400 p-3 font-bold text-slate-900 disabled:opacity-50">{busy ? "Verificando..." : data.setup ? "Ativar e entrar" : "Confirmar e entrar"}</button></form>}
      {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}<Link href="/acesso" className="mt-6 block text-sm text-slate-600 underline">Voltar para o login</Link>
    </>}
  </section>
}
