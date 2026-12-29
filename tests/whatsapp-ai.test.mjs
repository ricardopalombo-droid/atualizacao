import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { resolve, dirname } from "node:path"
registerHooks({ resolve(s,c,next) { const local=s.startsWith(".")&&c.parentURL?.startsWith("file:")?resolve(dirname(fileURLToPath(c.parentURL)),s):null; return next(local&&existsSync(local+".ts")?pathToFileURL(local+".ts").href:s,c) } })
const ai=await import("../lib/financeiro/whatsapp-ai.ts")
const model=await import("../lib/financeiro/model.ts")
const valid=()=>({recipientName:"Cliente Teste",recipientDocument:"11222333000181",recipientEmail:null,recipientAddress:null,description:"Consultoria administrativa",amountCents:550000,competence:"2026-12-28",dueAt:"2027-01-10"})
const job=()=>({id:"job-1",lease:"lease",bindingId:"binding-1",orderId:"order-1",workspaceId:"workspace-1",tenantKey:"subscriber:one",message:"Preciso de uma nota",senderName:"Pessoa Teste",companyName:"Emitente Teste",conversation:{...ai.initialConversation(),status:"collecting",orderId:"order-1"}})

test("IA coleta campos faltantes, muda código após correção e exige confirmação exata",async()=>{
 const j=job()
 const first=await ai.prepareAiTurn(j,[],async()=>({...ai.blankNote(),recipientName:"Cliente"}))
 assert.equal(first.draft,null);assert.equal(first.conversation.status,"collecting");assert.match(first.reply,/CPF ou CNPJ/)
 j.conversation=first.conversation
 const complete=await ai.prepareAiTurn(j,[],async()=>valid())
 assert.equal(complete.conversation.status,"awaiting");assert.match(complete.reply,/5.500,00/)
 j.conversation=complete.conversation;j.message="sim"
 assert.equal((await ai.prepareAiTurn(j,[],async()=>{throw new Error("Não deveria chamar IA")})).draft,null)
 j.message="Altere o valor para R$ 6.000"
 const corrected=await ai.prepareAiTurn(j,[],async()=>({...valid(),amountCents:600000}))
 assert.notEqual(corrected.conversation.token,complete.conversation.token)
 j.conversation=corrected.conversation;j.message="CONFIRMAR "+complete.conversation.token
 assert.equal((await ai.prepareAiTurn(j,[],async()=>{throw new Error("Não deveria chamar IA")})).draft,null)
 j.message="CONFIRMAR "+corrected.conversation.token
 const confirmed=await ai.prepareAiTurn(j,[],async()=>{throw new Error("Não deveria chamar IA")})
 assert.equal(confirmed.draft.amountCents,600000);assert.equal(confirmed.conversation.status,"confirmed");assert.equal(confirmed.draft.saleId,"")
 j.conversation=confirmed.conversation
 assert.equal((await ai.prepareAiTurn(j,[])).draft,null)
 j.message="PEDIR NOTA";j.orderId="order-2";assert.deepEqual((await ai.prepareAiTurn(j,[])).conversation.data,ai.blankNote())
})

test("cancelamento limpa dados; limite de etapas e CPF/CNPJ inválido não criam rascunho",async()=>{
 assert.equal(ai.validRecipientDocument("11222333000181"),true)
 assert.equal(ai.validRecipientDocument("52998224725"),true)
 for(const value of ["00000000000","11111111111111","11222333000182","52998224726",""]) assert.equal(ai.validRecipientDocument(value),false)
 const j=job();j.conversation={...ai.initialConversation(),status:"collecting",orderId:"order-1",data:valid()};j.message="CANCELAR"
 const cancelled=await ai.prepareAiTurn(j,[]);assert.equal(cancelled.conversation.status,"cancelled");assert.deepEqual(cancelled.conversation.data,ai.blankNote())
 j.message="CONFIRMAR QUALQUER";j.conversation=cancelled.conversation;assert.equal((await ai.prepareAiTurn(j,[])).draft,null)
 j.conversation={...ai.initialConversation(),status:"collecting",orderId:"order-1",turns:20};j.message="Mais dados"
 assert.match((await ai.prepareAiTurn(j,[],async()=>{throw new Error("Limite deve evitar custo")})).reply,/limite/)
 j.conversation={...ai.initialConversation(),status:"collecting",orderId:"order-1"}
 const invalid=await ai.prepareAiTurn(j,[],async()=>({...valid(),recipientDocument:"123"}));assert.equal(invalid.conversation.status,"collecting");assert.equal(invalid.draft,null)
})

test("contatos só completam correspondência exata e única da própria empresa",()=>{
 const c=model.contactSchema.parse({id:"one",name:"Cliente Teste",document:"11222333000181",email:"teste@example.invalid",type:"cliente"})
 const d={...ai.blankNote(),recipientName:"Cliente Teste"}
 assert.equal(ai.completeFromContacts(d,[c]).recipientDocument,c.document)
 assert.equal(ai.completeFromContacts(d,[c,{...c,id:"two"}]).recipientDocument,null)
 assert.equal(ai.completeFromContacts({...d,recipientName:"Outro"},[c]).recipientDocument,null)
 assert.equal(ai.completeFromContacts({...d,recipientDocument:"123"},[c]).recipientEmail,null)
})

test("Responses usa segredo existente, saída estruturada e store false; recusa incompletos e conteúdo inválido",async()=>{
 const old=Object.fromEntries(["OPENAI_API_KEY","OPENAI_MODEL","OPENAI_WHATSAPP_MODEL","WHATSAPP_AI_ENABLED"].map(k=>[k,process.env[k]]))
 Object.assign(process.env,{OPENAI_API_KEY:"unit-test-secret",OPENAI_MODEL:"configured-model",OPENAI_WHATSAPP_MODEL:"",WHATSAPP_AI_ENABLED:"true"})
 const result=text=>Response.json({status:"completed",output:[{content:[{type:"output_text",text}]}]})
 try {
  let sent
  const data=await ai.extractNoteData(job(),async(url,o)=>{sent=JSON.parse(o.body);assert.equal(url,"https://api.openai.com/v1/responses");assert.equal(o.headers.Authorization,"Bearer unit-test-secret");return result(JSON.stringify(valid()))})
  assert.equal(data.amountCents,550000);assert.equal(sent.store,false);assert.equal(sent.model,"configured-model");assert.equal(sent.text.format.strict,true);assert.equal(sent.tools,undefined)
  assert.doesNotMatch(sent.input,/unit-test-secret|workspace-1|subscriber:one|binding-1/)
  await assert.rejects(ai.extractNoteData(job(),async()=>Response.json({status:"incomplete",output:[]})),/incomplete/)
  await assert.rejects(ai.extractNoteData(job(),async()=>result(JSON.stringify({...valid(),dueAt:"2027-02-31"}))));
  await assert.rejects(ai.extractNoteData(job(),async()=>result(JSON.stringify({...valid(),status:"confirmed"}))));
  await assert.rejects(ai.extractNoteData(job(),async()=>Response.json({status:"completed",output:[{content:[{type:"refusal"}]}]})),/refusal/)
  await assert.rejects(ai.extractNoteData(job(),async()=>new Response("private vendor error",{status:429})),/http_429/)
 } finally {for(const [k,v] of Object.entries(old)) {if(v===undefined)delete process.env[k];else process.env[k]=v}}
})

test("preparar venda usa rascunho confirmado e catálogo local, sem gerar contas ou nota",()=>{
 const s=model.emptyState("Emitente","11222333000181")
 s.contacts.push(model.contactSchema.parse({id:"client",name:"Cliente Teste",document:"11222333000181",type:"cliente"}))
 s.items.push(model.itemSchema.parse({id:"service",name:"Serviço",kind:"servico",price:1}))
 s.invoiceDrafts.push(model.nfseDraftSchema.parse({id:"draft",source:"whatsapp",conversationId:"binding",createdAt:new Date().toISOString(),senderName:"Teste",...valid()}))
 const command={type:"whatsapp-draft-sale",value:{draftId:"draft",contactId:"client",itemId:"service"}}
 const next=model.applyCommand(s,command)
 assert.equal(next.sales[0].status,"rascunho");assert.equal(next.sales[0].total,550000);assert.equal(next.bills.length,0);assert.equal(next.importedInvoices.length,0)
 assert.throws(()=>model.applyCommand(next,command),/já preparado/)
 assert.throws(()=>model.applyCommand(s,{...command,value:{...command.value,contactId:"outside"}}),/tomador/)
 assert.throws(()=>model.applyCommand(s,{...command,value:{...command.value,itemId:"outside"}}),/serviço/)
})

test('IA fica em silêncio sem PEDIR NOTA, após confirmação/cancelamento e durante atendimento humano',async()=>{
 const j=job();let calls=0;const never=async()=>{calls++;throw new Error('Não chamar OpenAI')}
 for(const status of ['idle','human','confirmed','cancelled']){
  j.conversation={...ai.initialConversation(),status};j.message='Olá, quero conversar sobre outro assunto'
  const r=await ai.prepareAiTurn(j,[],never);assert.equal(r.reply,'');assert.equal(r.draft,null)
 }
 j.conversation=ai.initialConversation();j.message='NOVA NOTA';assert.equal((await ai.prepareAiTurn(j,[],never)).reply,'')
 j.message='pedir   nota';const started=await ai.prepareAiTurn(j,[],never);assert.equal(started.conversation.status,'collecting');assert.equal(started.conversation.orderId,'order-1')
 j.conversation={...started.conversation,data:valid(),status:'awaiting',token:'ABC123'};j.message='FALAR COM ATENDENTE'
 const paused=await ai.prepareAiTurn(j,[],never);assert.equal(paused.conversation.status,'human');assert.equal(paused.conversation.token,null)
 j.conversation=paused.conversation;j.message='CONFIRMAR ABC123';assert.equal((await ai.prepareAiTurn(j,[],never)).draft,null);assert.equal(calls,0)
 j.message='PEDIR NOTA';j.orderId='order-2';const other=await ai.prepareAiTurn(j,[],never);assert.equal(other.conversation.orderId,'order-2');assert.deepEqual(other.conversation.data,ai.blankNote())
})
