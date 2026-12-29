"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { WhatsappOrders, type WhatsappOrder } from "./whatsapp-orders"
import { MessageCircle, RefreshCw, ShieldCheck } from "lucide-react"

type Challenge = { id: string; status: string; phone: string | null; sender_name: string | null; expires_at: string }
type Status = { orders: WhatsappOrder[]; aiReady?: boolean; ready: boolean; mode: "test" | "production"; configured: boolean; bindings: { id: string; phone: string; sender_name: string; authorized_at: string }[]; challenge: Challenge | null; requests: { id: string; message: string; sender_name: string; created_at: string; reviewed_at: string | null }[] }
export function WhatsappSettings({ workspaceId, demo }: { workspaceId: string; demo: boolean }) {
  const [revision,setRevision]=useState(0)
  const [status, setStatus] = useState<Status | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false), [code, setCode] = useState<{ code: string; url: string; id: string } | null>(null)
  const alive = useRef(true), lock = useRef(false)
  const refresh = useCallback(async () => {
    if (demo || !workspaceId) return
    try {
      const response = await fetch(`/api/financeiro/whatsapp?empresa=${encodeURIComponent(workspaceId)}`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Não foi possível carregar o WhatsApp.")
      if (alive.current) { setStatus(data); setRevision(v=>v+1); setError("") }
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Erro na conexão.") }
  }, [workspaceId, demo])
  useEffect(() => { alive.current = true; void refresh(); return () => { alive.current = false } }, [refresh])
  useEffect(() => { if (!status?.challenge) return; const timer = setInterval(() => void refresh(), 5000); return () => clearInterval(timer) }, [status?.challenge?.id, refresh])
  async function action(action: string, id?: string) {
    if (lock.current || demo) return
    lock.current = true; setBusy(true); setError(""); setNotice("")
    try {
      const response = await fetch("/api/financeiro/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId, action, id }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Não foi possível concluir a operação.")
      if (!alive.current) return
      if (action === "issue") setCode(data)
      else { setCode(null); setNotice(action === "confirm" ? "WhatsApp autorizado para esta empresa." : action === "revoke" ? "Autorização removida." : "Mensagem marcada como conferida.") }
      await refresh()
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Erro na conexão.") }
    finally { lock.current = false; if (alive.current) setBusy(false) }
  }
  const pending = status?.challenge
  return <div className="pf-whatsapp"><section className="pf-card pf-whatsapp-card"><div className="pf-card-heading"><div><h2>WhatsApp da sua empresa</h2><p>Autorize quem pode enviar pedidos para a central PalSys.</p></div><MessageCircle size={25} /></div><div className="pf-whatsapp-body">
    <p><strong>Central PalSys: +55 12 99795-2482</strong></p>
    <p>Gere o código, envie pelo WhatsApp que deseja autorizar e volte aqui para confirmar a identidade recebida. O código expira em 10 minutos.</p>
    {demo && <p className="pf-import-note">A demonstração não cadastra números nem envia mensagens. Entre na sua conta para vincular o WhatsApp.</p>}
    {!demo && status && !status.ready && <p role="status" className="pf-import-note">{status.mode === "test" ? "Estamos testando a conexão com a Meta. O número de teste não vincula WhatsApps nem registra pedidos nas empresas." : status.configured ? "A conexão está preparada e aguarda ativação pela PalSys após a validação com a Meta. A geração de códigos permanece desabilitada." : "A conexão do número central com a Meta está em configuração. A geração de códigos será liberada após a validação e ativação pela PalSys."}</p>}
    {error && <p role="alert" className="pf-form-error">{error}</p>}{notice && <p role="status" className="pf-import-note">{notice}</p>}
    <div className="pf-row-actions"><button className="pf-button pf-primary" disabled={busy || demo || !status?.ready} onClick={() => void action("issue")}>Gerar código de vínculo</button><button className="pf-button pf-secondary" disabled={busy || demo} onClick={() => void refresh()}><RefreshCw size={16} />Atualizar</button></div>
    {code && pending?.id === code.id && pending.status === "pending" && <div className="pf-whatsapp-code"><strong>{code.code}</strong><p>Envie <b>PALSYS {code.code}</b> para a central usando o WhatsApp que deseja vincular. Não compartilhe este código com terceiros.</p><a className="pf-button pf-primary" href={code.url} target="_blank" rel="noopener noreferrer">Abrir WhatsApp com o código</a></div>}
    {pending?.status === "pending" && !code && <p className="pf-import-note">Existe um código pendente. Envie a mensagem que você abriu anteriormente ou gere outro código.</p>}
    {pending?.status === "received" && <div className="pf-whatsapp-code"><ShieldCheck size={23} /><h3>Confira o WhatsApp identificado</h3><p><strong>{pending.sender_name || "Remetente sem nome"}</strong><br />{pending.phone ? `+${pending.phone}` : "Identidade reconhecida pela Meta; número não compartilhado."}</p><p>Ao confirmar, você autoriza este WhatsApp a enviar pedidos para esta empresa. Confirme somente se foi você quem enviou o código por esse WhatsApp.</p><button className="pf-button pf-primary" disabled={busy} onClick={() => void action("confirm", pending.id)}>Confirmar autorização</button></div>}
    <h3>WhatsApps autorizados</h3>{!status?.bindings.length && <p>Nenhum WhatsApp autorizado para esta empresa.</p>}
    {status?.bindings.map(binding => <div className="pf-whatsapp-binding" key={binding.id}><div><strong>{binding.sender_name || "WhatsApp autorizado"}</strong><p>{binding.phone ? `+${binding.phone}` : "Identidade WhatsApp confirmada"}</p></div><button className="pf-button pf-secondary" disabled={busy} onClick={() => void action("revoke", binding.id)}>Remover autorização</button></div>)}
  </div></section><section className="pf-card"><div className="pf-card-heading"><div><h2>Conversas por pedido de nota</h2><p>Uma conversa organizada para cada pedido, com mensagens do cliente e respostas do assistente.</p></div></div><div className="pf-whatsapp-body"><div className="pf-wa-command-guide"><p><strong>PEDIR NOTA</strong> inicia o assistente. Envie os dados e confirme o código do resumo para salvar o rascunho.</p><p><strong>FALAR COM ATENDENTE</strong> pausa a IA. Após confirmar ou cancelar o pedido, ela fica em silêncio até outro PEDIR NOTA.</p><p>Se representar várias empresas, envie EMPRESA, CNPJ do emitente e PEDIR NOTA na mesma mensagem. Se houver vários pedidos abertos nesse número, identifique a empresa em cada mensagem.</p></div>{!status?.aiReady && <p className="pf-import-note">Assistente indisponível. As mensagens ficam para conferência manual.</p>}<p className="pf-muted">Dados dos pedidos ativos são enviados à OpenAI para interpretação. Revise o resumo. A confirmação salva um rascunho; nenhuma nota é transmitida automaticamente. Áudios e anexos ainda não são interpretados.</p><WhatsappOrders revision={revision} orders={status?.orders || []} requests={status?.requests || []} bindings={status?.bindings || []} workspaceId={workspaceId} busy={busy} onReview={id=>void action("review",id)} /></div></section></div>
}
