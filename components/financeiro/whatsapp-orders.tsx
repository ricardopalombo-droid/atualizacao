"use client"

import { useEffect, useRef, useState } from "react"

export type WhatsappOrder = { id: string; bindingId: string; status: string; draftId: string | null; createdAt: string; updatedAt: string; recipientName: string; amountCents: number | null }
type Message = { id: string; message: string; sender_name: string; created_at: string; reviewed_at: string | null; assistant_reply?: string | null }
const labels: Record<string,string> = { collecting:"Coletando dados",awaiting:"Aguardando confirmação",confirmed:"Rascunho confirmado",cancelled:"Cancelado",human:"Atendimento humano · IA pausada",expired:"Encerrado por inatividade",legacy:"Histórico anterior" }
const date = (s:string) => new Date(s).toLocaleString("pt-BR")

function OrderMessages({ order, workspaceId, busy, onReview }: {order:WhatsappOrder;workspaceId:string;busy:boolean;onReview:(id:string)=>void}) {
  const [messages,setMessages]=useState<Message[]>([]),[next,setNext]=useState<{at:string;id:string}|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState("")
  const alive=useRef(true),request=useRef(0)
  async function load(older=false) {
    const serial=++request.current;setLoading(true);setError("")
    try {
      const cursor=older && next ? `&antes=${encodeURIComponent(next.at)}&antesId=${next.id}` : ""
      const r=await fetch(`/api/financeiro/whatsapp?empresa=${workspaceId}&pedido=${order.id}${cursor}`,{cache:"no-store"}),body=await r.json()
      if(!r.ok)throw new Error(body.error || "Falha ao carregar a conversa.")
      if(alive.current && serial===request.current){setMessages(old=>older?[...body.messages,...old]:body.messages);setNext(body.next)}
    }catch(e){if(alive.current && serial===request.current)setError(e instanceof Error?e.message:"Falha na conexão.")}
    finally{if(alive.current && serial===request.current)setLoading(false)}
  }
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;request.current++}},[order.id,order.updatedAt])
  return <div className="pf-wa-transcript">{error && <p className="pf-form-error" role="alert">{error}</p>}{next && <button className="pf-small-button" disabled={loading} onClick={()=>void load(true)}>Carregar mensagens anteriores</button>}{messages.map(m=><div key={m.id} className="pf-wa-turn"><article className="pf-wa-bubble customer"><small>{m.sender_name || "Cliente"} · {date(m.created_at)}</small><p>{m.message}</p>{m.reviewed_at ? <span className="pf-badge">Conferido</span> : <button className="pf-small-button" disabled={busy} onClick={()=>onReview(m.id)}>Marcar como conferido</button>}</article>{m.assistant_reply && <article className="pf-wa-bubble assistant"><small>Assistente PalSys · resposta registrada</small><p>{m.assistant_reply}</p></article>}</div>)}{loading && <p role="status">Carregando conversa…</p>}{!loading && !messages.length && <p>Nenhuma mensagem neste pedido.</p>}<button className="pf-small-button" disabled={loading} onClick={()=>void load()}>Atualizar conversa</button></div>
}

export function WhatsappOrders({orders,requests,bindings,workspaceId,busy,onReview,revision}:{revision:number;orders:WhatsappOrder[];requests:Message[];bindings:{id:string;sender_name:string;phone:string}[];workspaceId:string;busy:boolean;onReview:(id:string)=>void}) {
  const [opened,setOpened]=useState(""),[filter,setFilter]=useState("todos"),[query,setQuery]=useState("")
  const shown=orders.filter(o=>(filter==="todos" || (filter==="ativos" ? ["collecting","awaiting"].includes(o.status) : o.status===filter)) && `${o.id} ${o.recipientName} ${bindings.find(b=>b.id===o.bindingId)?.sender_name || ""}`.toLowerCase().includes(query.toLowerCase()))
  return <><div className="pf-wa-order-toolbar"><input aria-label="Pesquisar pedido" placeholder="Tomador, remetente ou número do pedido" value={query} onChange={e=>setQuery(e.target.value)} /><select aria-label="Filtrar situação do pedido" value={filter} onChange={e=>setFilter(e.target.value)}><option value="todos">Todas as situações</option><option value="ativos">Pedidos em andamento</option><option value="human">Atendimento humano</option><option value="confirmed">Rascunhos confirmados</option><option value="cancelled">Cancelados</option><option value="legacy">Histórico anterior</option></select></div>{!shown.length && <p>Nenhum pedido nesta seleção. O cliente inicia enviando PEDIR NOTA.</p>}{shown.map(o=>{const binding=bindings.find(b=>b.id===o.bindingId);return <article className="pf-wa-order" key={o.id}><header><div><small>{o.status==="legacy" ? "Mensagens anteriores à organização por pedido" : `Pedido ${o.id.slice(0,8).toUpperCase()}`} · {date(o.createdAt)}</small><h3>{o.recipientName || binding?.sender_name || "Conversa pelo WhatsApp"}</h3>{binding && <p>{binding.sender_name} · +{binding.phone}</p>}{o.amountCents!==null && <p>{(o.amountCents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>}</div><span className={`pf-badge ${o.status==="human" ? "warning" : ""}`}>{labels[o.status] || o.status}</span></header><button className="pf-button pf-secondary" aria-expanded={opened===o.id} onClick={()=>setOpened(v=>v===o.id?"":o.id)}>{opened===o.id?"Fechar conversa":"Abrir conversa do pedido"}</button>{opened===o.id && <OrderMessages key={`${o.id}:${revision}`} order={o} workspaceId={workspaceId} busy={busy} onReview={onReview}/>}</article>})}{orders.length===100 && <p className="pf-muted">Exibindo os 100 pedidos mais recentes.</p>}<details className="pf-wa-general"><summary>Mensagens fora de pedidos · IA em silêncio</summary><p className="pf-muted">Últimas 50 mensagens de conversa geral. PEDIR NOTA abre um pedido separado.</p>{requests.map(r=><article className="pf-whatsapp-request" key={r.id}><small>{r.sender_name} · {date(r.created_at)}</small><p>{r.message}</p>{r.reviewed_at?<span className="pf-badge">Conferido</span>:<button className="pf-small-button" disabled={busy} onClick={()=>onReview(r.id)}>Marcar como conferido</button>}</article>)}</details></>
}
