"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { FinanceState } from "@/lib/financeiro/model"
import { fiscalConfigSchema, type FiscalConfig, type NationalAddress } from "@/lib/financeiro/nfse/types"
import { prepareWithoutIm } from "@/lib/financeiro/nfse/prepare-without-im"

type Attempt = { id: string; source_kind: "sale" | "draft"; source_id: string; dps_id: string; dps_number: number; series: string; status: string; created_at: string; errors: string[]; summary: { municipalRegistrationSent?: boolean; address?: NationalAddress; recipientName?: string; amount?: number; description?: string; competence?: string } }
type Status = { archivedCount?: number; config: FiscalConfig; nextNumber: string; secureStorageReady: boolean; certificate: null | { name: string; document: string; validUntil: string }; pendencies: string[]; attempts: Attempt[] }
const labels: Record<string, string> = { preparing: "Preparando", prepared: "Pronta para teste", submitting: "Processamento em andamento — consulte", authorized: "Autorizada em homologação", rejected: "Rejeitada", unknown: "Resultado pendente — consulte", invalid: "Preparação inválida", superseded: "Substituída por nova preparação" }
const blankAddress: NationalAddress = { municipalCode: "", postalCode: "", street: "", number: "", district: "", complement: "" }
const money = (v: number) => (v / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export function NfseSettings({ state, workspaceId, demo, onEditCompany }: { state: FinanceState; workspaceId: string; demo: boolean; onEditCompany: () => void }) {
  const [status, setStatus] = useState<Status | null>(null), [config, setConfig] = useState(() => fiscalConfigSchema.parse({})), [next, setNext] = useState("1")
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [file, setFile] = useState<File | null>(null), [password, setPassword] = useState(""), [remove, setRemove] = useState(false)
  const [source, setSource] = useState(""), [address, setAddress] = useState<NationalAddress>(blankAddress), [ack, setAck] = useState("")
  const mounted = useRef(true), lock = useRef(false), fileInput = useRef<HTMLInputElement>(null)
  const correctionLock = useRef(false)
  const apply = useCallback((data: Status) => { if (mounted.current) { setStatus(data); setConfig(data.config); setNext(data.nextNumber) } }, [])
  const refresh = useCallback(async () => {
    if (demo || !workspaceId) return
    try { const r = await fetch(`/api/financeiro/nfse?empresa=${encodeURIComponent(workspaceId)}`, { cache: "no-store" }), data = await r.json(); if (!r.ok) throw new Error(data.error || "Falha ao carregar a configuração fiscal."); apply(data) }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "Falha na conexão.") }
  }, [workspaceId, demo, apply])
  useEffect(() => { mounted.current = true; void refresh(); return () => { mounted.current = false } }, [refresh])
  async function action(body: Record<string, unknown>) {
    if (demo || lock.current) return false
    lock.current = true; setBusy(true); setError(""); setNotice("")
    try {
      const r = await fetch("/api/financeiro/nfse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId, ...body }) }), data = await r.json()
      if (!r.ok) throw new Error(data.error || "Não foi possível concluir a operação.")
      apply(data)
      if (mounted.current) { setAck(""); setNotice(body.action === "test-history" ? (body.mode === "archive" ? "Histórico de homologação limpo. Use Restaurar histórico para recuperar os registros." : "Histórico restaurado.") : body.action === "settings" ? "Configuração salva. O certificado e a senha não são devolvidos ao navegador." : "Operação registrada. Confira o resultado na lista de DPS abaixo.") }
      return true
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : "Falha na conexão."); return false }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (busy || lock.current) return
    let certificate: { base64: string; password: string } | undefined
    if (file) {
      if (file.size > 256000 || !/\.(pfx|p12)$/i.test(file.name)) { setError("Envie um arquivo A1 .pfx ou .p12 de até 256 KB."); return }
      try { const buffer = new Uint8Array(await file.arrayBuffer()); let binary = ""; for (const b of buffer) binary += String.fromCharCode(b); certificate = { base64: btoa(binary), password } }
      catch { setError("Não foi possível ler o arquivo do certificado."); return }
    }
    if (await action({ action: "settings", config, nextNumber: next, certificate, removeCertificate: remove })) { setFile(null); setPassword(""); setRemove(false); if (fileInput.current) fileInput.current.value = "" }
  }
  async function correctIm(attempt: Attempt) {
    if (busy || demo || !status || !attempt.summary.address || correctionLock.current || file || remove) return
    correctionLock.current = true
    try {
      await prepareWithoutIm(config, next, { kind: attempt.source_kind, sourceId: attempt.source_id, address: attempt.summary.address, requestId: crypto.randomUUID() }, action, () => mounted.current)
    } finally { correctionLock.current = false }
  }
  function choose(value: string) {
    setSource(value)
    const [kind, ...parts] = value.split(":"), id = parts.join(":")
    const sale = state.sales.find(s => kind === "sale" && s.id === id), draft = state.invoiceDrafts.find(d => kind === "draft" && d.id === id)
    const contact = sale ? state.contacts.find(c => c.id === sale.contactId) : state.contacts.find(c => c.document.replace(/\D/g, "") === draft?.recipientDocument.replace(/\D/g, ""))
    setAddress(contact ? { municipalCode: contact.municipalCode, postalCode: contact.postalCode, street: contact.street, number: contact.number, district: contact.district, complement: contact.complement } : { ...blankAddress })
  }
  function field(name: keyof FiscalConfig, label: string, options?: [string, string][]) {
    return <label key={name}>{label}{options ? <select value={String(config[name])} onChange={e => setConfig(c => ({ ...c, [name]: e.target.value }))}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select> : <input value={String(config[name])} onChange={e => setConfig(c => ({ ...c, [name]: e.target.value.replace(",", ".") }))} autoComplete="off" />}</label>
  }
  const selected = (() => { const [kind, ...id] = source.split(":"); if (kind === "draft") { const d = state.invoiceDrafts.find(d => d.id === id.join(":")); return d ? { name: d.recipientName, document: d.recipientDocument, amount: d.amountCents, description: d.description, competence: d.competence } : null }; const s = state.sales.find(s => s.id === id.join(":")), c = state.contacts.find(c => c.id === s?.contactId); return s && c ? { name: c.name, document: c.document, amount: s.total, description: s.lines.map(l => l.description).join("; "), competence: s.competence } : null })()
  return <div className="pf-nfse">
    <div className="pf-alert pf-alert-info"><div><strong>Homologação da NFS-e Nacional · sem valor fiscal</strong><p>Prepare e confira a DPS antes de enviar. Produção bloqueada. O conector inicial atende MEI e Simples Nacional, operação tributável sem regime especial, um serviço e sem descontos. A aceitação depende do certificado, do município e das regras da SEFIN.</p></div></div>
    {demo && <p className="pf-import-note">A demonstração não salva certificados nem transmite notas.</p>}
    {error && <p role="alert" className="pf-form-error">{error}</p>}{notice && <p role="status" className="pf-import-note">{notice}</p>}
    <section className="pf-card pf-pad"><h2>Emitente</h2><p><strong>{state.company.name}</strong><br />CNPJ: {state.company.document || "Não informado"} · Inscrição municipal: {state.company.municipalRegistration || "Não informada"} · Regime: {state.company.taxRegime}</p><button className="pf-button pf-secondary" onClick={onEditCompany}>Editar dados da empresa</button>{status && <p className="pf-muted">{status.pendencies.length ? `Pendências cadastrais: ${status.pendencies.join("; ")}.` : "Dados cadastrais básicos preenchidos. A preparação verificará o serviço, os tributos, o tomador e o certificado."}</p>}</section>
    <form onSubmit={e => void save(e)}><fieldset disabled={busy || demo || !status} className="pf-nfse-fieldset"><div className="pf-fiscal-grid">
      <section className="pf-card pf-pad"><h2>Configuração da DPS de teste</h2><p className="pf-muted">Numeração exclusiva da homologação; não altera a última DPS importada de produção. Confira os códigos com sua contabilidade.</p><div className="pf-nfse-fields">
        <label>Ambiente<input value="Homologação — produção restrita" readOnly /></label>
        {field("municipalCode", "Município emitente · código IBGE (7 dígitos)")}{field("serviceCityCode", "Município da prestação · código IBGE (7 dígitos)")}{field("series", "Série DPS de teste (0 a 89999)")}
        <label>Próxima DPS de teste<input value={next} inputMode="numeric" onChange={e => setNext(e.target.value)} required /></label>
        {field("nationalServiceCode", "Tributação nacional do serviço (6 dígitos)")}{field("municipalServiceCode", "Tributação municipal (3 dígitos, se exigida)")}{field("nbs", "Código NBS (9 dígitos, se aplicável)")}
        {field("simplesRegime", "Apuração do Simples Nacional", [["", "Selecione"], ["1", "Tributos federais e ISS no Simples"], ["2", "ISS fora do Simples"], ["3", "Tributos federais e ISS fora do Simples"]])}
        {field("specialRegime", "Regime especial de tributação", [["", "Selecione"], ["0", "Nenhum"]])}{field("issTaxation", "Tributação do ISSQN", [["", "Selecione"], ["1", "Operação tributável"]])}{field("issRetention", "Retenção do ISSQN", [["", "Selecione"], ["1", "Não retido"], ["2", "Retido pelo tomador"], ["3", "Retido pelo intermediário (não disponível neste teste)"]])}{field("issRate", "Alíquota ISS (%) · quando exigida")}
        {field("totalTaxMode", "Tributos aproximados", [["none", "Não informar estimativa"], ["simples", "Percentual total do Simples"]])}{config.totalTaxMode === "simples" && field("totalTaxRate", "Percentual total de tributos (%)")}
      </div><label className="pf-nfse-check"><input type="checkbox" checked={config.sendMunicipalRegistration} onChange={e => setConfig(c => ({ ...c, sendMunicipalRegistration: e.target.checked }))} />Enviar inscrição municipal do prestador na DPS</label><p className="pf-muted">Se a SEFIN retornar E0120, desmarque esta opção, salve e prepare uma nova tentativa. A inscrição municipal permanece no cadastro da empresa; somente a tag IM do XML deixa de ser enviada.</p><details><summary>IBS e CBS</summary><p className="pf-muted">Para competências a partir de 2027, preencha o enquadramento conforme orientação fiscal.</p><label className="pf-nfse-check"><input type="checkbox" checked={config.ibsCbsEnabled} onChange={e => setConfig(c => ({ ...c, ibsCbsEnabled: e.target.checked }))} />Incluir IBS/CBS</label>{config.ibsCbsEnabled && <div className="pf-nfse-fields">{field("ibsCbsCst", "CST (3 dígitos)")}{field("ibsCbsClass", "Classificação tributária (6 dígitos)")}{field("operationIndicator", "Indicador de operação (6 dígitos)")}{field("personalUse", "Consumo pessoal", [["0", "Não"], ["1", "Sim"]])}</div>}</details></section>
      <section className="pf-card pf-pad"><h2>Certificado digital A1</h2><p>Envie o e-CNPJ A1 do emitente ou da mesma raiz do CNPJ, em arquivo .pfx ou .p12, de até 256 KB.</p>{status?.certificate && <div className="pf-import-note"><strong>{status.certificate.name}</strong><p>CNPJ: {status.certificate.document}<br />Validade: {new Date(status.certificate.validUntil).toLocaleDateString("pt-BR")}</p></div>}
        {status && !status.secureStorageReady && <p role="alert" className="pf-form-error">O armazenamento criptografado ainda precisa ser configurado pela PalSys no servidor.</p>}
        <div className="pf-nfse-fields"><label>{status?.certificate ? "Substituir certificado (opcional)" : "Arquivo do certificado"}<input ref={fileInput} type="file" accept=".pfx,.p12" disabled={remove || !status?.secureStorageReady} onChange={e => setFile(e.target.files?.[0] || null)} /></label><label>Senha do arquivo A1<input type="password" value={password} autoComplete="new-password" disabled={remove || !file} onChange={e => setPassword(e.target.value)} /></label></div>
        <p className="pf-muted">Arquivo e senha ficam criptografados no servidor, separados por empresa. Não são exibidos novamente. A conferência local verifica arquivo, chave, titular e validade; a cadeia ICP-Brasil e a revogação são verificadas pela SEFIN no envio. A3, e-CPF e procuração ainda não disponíveis.</p>
        {status?.certificate && <label className="pf-nfse-check"><input type="checkbox" checked={remove} onChange={e => { setRemove(e.target.checked); setFile(null); setPassword(""); if (fileInput.current) fileInput.current.value = "" }} />Remover o certificado salvo ao salvar</label>}
      </section></div><button className="pf-button pf-primary" type="submit">{busy ? "Aguarde…" : "Salvar configuração fiscal"}</button></fieldset></form>
    <section className="pf-card pf-pad"><h2>Preparar emissão em homologação</h2><p>Salve a configuração acima. Selecione uma venda de serviço ou um pedido confirmado do WhatsApp e confira o endereço nacional do tomador.</p><fieldset className="pf-nfse-fieldset" disabled={busy || demo || !status?.certificate}><label>Origem da nota<select value={source} onChange={e => choose(e.target.value)}><option value="">Selecione</option>{state.invoiceDrafts.filter(d => !d.saleId).map(d => <option key={d.id} value={`draft:${d.id}`}>WhatsApp · {d.recipientName} · {money(d.amountCents)}</option>)}{state.sales.filter(s => s.kind === "servico").map(s => <option key={s.id} value={`sale:${s.id}`}>Venda · {state.contacts.find(c => c.id === s.contactId)?.name || "Tomador"} · {money(s.total)}</option>)}</select></label>
    {selected && <div className="pf-import-note"><strong>{selected.name} · {selected.document}</strong><p>{selected.description}<br />Valor: {money(selected.amount)} · Competência: {selected.competence}</p></div>}
    <div className="pf-nfse-fields">{([["municipalCode", "Município do tomador · código IBGE"], ["postalCode", "CEP · apenas números"], ["street", "Logradouro"], ["number", "Número"], ["district", "Bairro"], ["complement", "Complemento (opcional)"]] as [keyof NationalAddress, string][]).map(([key, label]) => <label key={key}>{label}<input value={address[key]} onChange={e => setAddress(a => ({ ...a, [key]: e.target.value }))} /></label>)}</div>
    <button className="pf-button pf-primary" disabled={!selected} onClick={() => { const [kind, ...id] = source.split(":"); void action({ action: "prepare", kind, sourceId: id.join(":"), address, requestId: crypto.randomUUID() }) }}>Preparar e validar DPS</button></fieldset></section>
    <section className="pf-card pf-pad"><div className="pf-card-heading"><h2>DPS e resultados de homologação</h2><div className="pf-row-actions"><button className="pf-button pf-secondary" disabled={busy || demo || !status?.attempts.length} onClick={() => void action({ action: "test-history", mode: "archive", confirmation: "HISTORICO DE HOMOLOGACAO" })}>Limpar testes de homologação</button>{!!status?.archivedCount && <button className="pf-button pf-secondary" disabled={busy || demo} onClick={() => void action({ action: "test-history", mode: "restore", confirmation: "HISTORICO DE HOMOLOGACAO" })}>Restaurar histórico ({status.archivedCount})</button>}<button className="pf-button pf-secondary" disabled={busy || demo} onClick={() => void refresh()}>Atualizar</button></div></div><p className="pf-muted">Limpar remove os testes desta lista de forma reversível. Cadastros, certificado, notas reais e numeração permanecem preservados.</p>{!status?.attempts.length && <p>Nenhuma DPS de teste preparada.</p>}{status?.attempts.map(a => <article className="pf-nfse-attempt" key={a.id}><strong>DPS {a.dps_number} · série {a.series} · {labels[a.status] || a.status}</strong><p>{a.summary.recipientName} · {money(a.summary.amount || 0)} · competência {a.summary.competence}<br />{a.summary.description}</p>{typeof a.summary.municipalRegistrationSent === "boolean" && <p><strong>IM na DPS: {a.summary.municipalRegistrationSent ? "enviada" : "omitida"}</strong></p>}{a.errors?.map((e, i) => <p key={i} role="status" className="pf-form-error">{e}</p>)}{a.status === "rejected" && a.summary.address && <>{a.errors?.some(e => /^E0120\b/i.test(e.trim())) && <div className="pf-import-note"><p>Para esta rejeição, salve a configuração sem enviar a IM e prepare outra DPS em uma única etapa. A inscrição no cadastro e o certificado serão preservados.</p><button className="pf-button pf-primary" disabled={busy || demo || !!file || remove} onClick={() => void correctIm(a)}>Salvar sem IM e preparar nova tentativa</button>{(!!file || remove) && <p>Conclua primeiro a alteração pendente do certificado.</p>}</div>}<p>Revise a rejeição. Uma nova preparação usará o horário de Brasília e outro número de DPS, preservando esta tentativa no histórico. O envio continuará dependendo da sua confirmação.</p><button className="pf-button pf-secondary" disabled={busy || demo} onClick={() => void action({ action: "prepare", kind: a.source_kind, sourceId: a.source_id, address: a.summary.address, requestId: crypto.randomUUID() })}>Preparar nova tentativa</button></>}{a.status === "prepared" && <><label className="pf-nfse-check"><input type="checkbox" checked={ack === a.id} onChange={e => setAck(e.target.checked ? a.id : "")} />Conferi emitente, tomador, serviço, valor e tributos. Autorizo somente este teste, sem valor fiscal.</label><button className="pf-button pf-primary" disabled={busy || ack !== a.id} onClick={() => void action({ action: "transmit", attemptId: a.id, confirmation: "EMITIR EM HOMOLOGACAO" })}>Enviar em homologação</button></>}{["unknown", "submitting"].includes(a.status) && <><p>Consulte a DPS para confirmar se houve autorização antes de preparar outro envio. Não há reenvio automático.</p><button className="pf-button pf-secondary" disabled={busy} onClick={() => void action({ action: "consult", attemptId: a.id })}>Consultar DPS na SEFIN</button></>}{a.status === "authorized" && <div className="pf-row-actions"><a className="pf-button pf-secondary" href={`/api/financeiro/nfse?empresa=${workspaceId}&xml=${a.id}`}>Baixar XML de teste</a><a className="pf-button pf-secondary" target="_blank" rel="noopener noreferrer" href={`/api/financeiro/nfse?empresa=${workspaceId}&xml=${a.id}&print=1`}>Conferir / imprimir</a></div>}</article>)}</section>
  </div>
}
