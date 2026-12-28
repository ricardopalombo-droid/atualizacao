import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
registerHooks({resolve(s,c,next){const local=s.startsWith('.')&&c.parentURL?.startsWith('file:')?resolve(dirname(fileURLToPath(c.parentURL)),s):null;return next(local&&existsSync(local+'.ts')?pathToFileURL(local+'.ts').href:s,c)}})
const {emptyState,applyCommand,balance,accountBalance,stateSchema}=await import('../lib/financeiro/model.ts')
const {reconciliationCandidates}=await import('../lib/financeiro/reconciliation.ts')
function fixture(amount=10000,type='receber'){
 let s=applyCommand(emptyState('Empresa teste'),{type:'save',collection:'accounts',value:{id:'bank',name:'Banco teste',type:'banco',openingBalance:0,openingDate:'2026-01-01'}})
 s=applyCommand(s,{type:'bill',value:{bill:{id:'bill',type,description:'Documento teste',amount,issuedAt:'2026-01-01',dueAt:'2026-12-10'}}})
 return applyCommand(s,{type:'import-bank',value:[{id:'entry',externalId:'bank-entry',accountId:'bank',date:'2026-12-12',description:'Movimento teste',amount:type==='receber'?10000:-10000}]})
}
test('sugestões separam crédito/débito e ordenam valor igual, próximo em ambas direções e demais',()=>{
 let s=fixture()
 for(const [id,type,amount,dueAt] of [['near-less','receber',9950,'2026-11-01'],['near-more','receber',10050,'2026-12-11'],['far','receber',15000,'2026-12-12'],['wrong-type','pagar',10000,'2026-12-12']])s=applyCommand(s,{type:'bill',value:{bill:{id,type,description:'Documento '+id,amount,issuedAt:'2026-01-01',dueAt}}})
 const rows=reconciliationCandidates(s,s.bankEntries[0],100)
 assert.deepEqual(rows.map(c=>[c.bill.id,c.match]),[['bill','exact'],['near-more','near'],['near-less','near'],['far','other']])
 assert.equal(reconciliationCandidates(s,s.bankEntries[0],0).find(c=>c.bill.id==='near-less').match,'other')
 assert.deepEqual(reconciliationCandidates(s,{...s.bankEntries[0],amount:-10000}).map(c=>c.bill.id),['wrong-type'])
})
test('conciliar quita o par uma única vez, remove das pendências e preserva extrato e histórico',()=>{
 const original=fixture(),s=applyCommand(original,{type:'reconcile',value:{entryId:'entry',billId:'bill'}})
 assert.equal(balance(s,s.bills[0]),0);assert.equal(s.payments.length,1);assert.equal(s.bankEntries.filter(e=>!e.paymentId).length,0)
 assert.equal(reconciliationCandidates(s,s.bankEntries[0]).length,0)
 assert.equal(accountBalance(s,'bank'),10000);assert.equal(original.payments.length,0)
 assert.throws(()=>applyCommand(s,{type:'reconcile',value:{entryId:'entry',billId:'bill'}}),/indisponível/)
 assert.throws(()=>applyCommand(fixture(10000,'pagar'),{type:'reconcile',value:{entryId:'entry',billId:'missing'}}),/indisponível/)
})
test('diferenças exigem escolha: parcial deixa saldo; quitação com motivo registra ajuste sem alterar caixa',()=>{
 for(const type of ['receber','pagar'])for(const amount of [9900,10100]){
  const initial=fixture(amount,type)
  assert.throws(()=>applyCommand(initial,{type:'reconcile',value:{entryId:'entry',billId:'bill',differenceMode:'settle'}}),/Justifique/)
  const s=applyCommand(initial,{type:'reconcile',value:{entryId:'entry',billId:'bill',differenceMode:'settle',adjustmentReason:'Diferença conferida: desconto ou juros'}})
  assert.equal(balance(s,s.bills[0]),0);assert.equal(s.bills[0].amount,amount)
  assert.equal(s.payments[0].amount,10000);assert.equal(s.payments[0].settlementAdjustment,amount-10000)
  assert.equal(accountBalance(s,'bank'),type==='receber'?10000:-10000)
  const reversed=applyCommand(s,{type:'reverse',id:s.payments[0].id});assert.equal(balance(reversed,reversed.bills[0]),amount);assert.equal(accountBalance(reversed,'bank'),0);assert.equal(reversed.bankEntries[0].paymentId,'')
 }
 const s=applyCommand(fixture(10100),{type:'reconcile',value:{entryId:'entry',billId:'bill'}})
 assert.equal(balance(s,s.bills[0]),100);assert.equal(s.payments[0].settlementAdjustment,0)
 assert.equal(reconciliationCandidates(s,{...s.bankEntries[0],id:'new',amount:100})[0].amount,100)
 assert.throws(()=>applyCommand(fixture(9900),{type:'reconcile',value:{entryId:'entry',billId:'bill'}}),/excede/)
 assert.throws(()=>applyCommand(fixture(),{type:'pay',value:{id:'forged',billId:'bill',accountId:'bank',amount:9900,settlementAdjustment:100,adjustmentReason:'Tentativa fora da conciliação',paidAt:'2026-12-12'}}),/Justifique/)
})
test('baixa já registrada é sugerida e vinculada sem duplicar pagamento; desfazer vínculo preserva baixa',()=>{
 let s=applyCommand(fixture(),{type:'pay',value:{id:'paid',billId:'bill',accountId:'bank',amount:10000,paidAt:'2026-12-12'}})
 assert.equal(reconciliationCandidates(s,s.bankEntries[0])[0].paymentId,'paid')
 s=applyCommand(s,{type:'reconcile-existing',value:{entryId:'entry',paymentId:'paid'}})
 assert.equal(s.payments.length,1);assert.equal(reconciliationCandidates(s,s.bankEntries[0]).length,0)
 s=applyCommand(s,{type:'unreconcile',id:'entry'});assert.equal(s.payments.length,1);assert.equal(balance(s,s.bills[0]),0)
 assert.equal(reconciliationCandidates(s,s.bankEntries[0])[0].match,'paid')
 const other={...s.bankEntries[0],accountId:'other'};assert.equal(reconciliationCandidates(s,other).length,0)
 const legacy=structuredClone(s);delete legacy.payments[0].settlementAdjustment;delete legacy.payments[0].adjustmentReason
 assert.equal(stateSchema.parse(legacy).payments[0].settlementAdjustment,0)
})
