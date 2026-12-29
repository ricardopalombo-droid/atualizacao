import test from "node:test"
import assert from "node:assert/strict"
import { emptyState, applyCommand, balance, accountBalance, addMonths, saleTotal, today, stateSchema } from "../lib/financeiro/model.ts"
import { normalizeCnpj, validNumericCnpj, companyFromCnpj, lookupCompanyByCnpj, municipalityFromCity } from "../lib/financeiro/cnpj.ts"

const lookupDocument = "33000167000101"
const fallbackCompany = { taxId: lookupDocument, company: { legalName: "Empresa alternativa" }, address: { street: "Rua de teste", number: "10", city: "São Paulo", state: "SP", postalCode: "01001000" }, phones: [{ number: "+551130000000" }], emails: [{ address: "contato@example.com" }] }

test("consulta troca automaticamente de fonte após erro ou resposta inválida", async t => {
  t.mock.method(console, "warn", () => {})
  for (const failed of [() => { throw new Error("network error") }, () => new Response("", { status: 503 }), () => new Response("", { status: 429 }), () => new Response("", { status: 404 }), () => Response.json({ cnpj: "00000000000191", razao_social: "Empresa errada" }), () => new Response("not json")]) {
    const urls = []
    const result = await lookupCompanyByCnpj(lookupDocument, async (url, options) => {
      urls.push(url)
      assert.equal(options.cache, "no-store")
      return urls.length === 1 ? failed() : Response.json(fallbackCompany)
    })
    assert.equal(urls.length, 2)
    assert.match(urls[1], /^https:\/\/api\.cnpja\.com\/v2\/establishments\//)
    assert.equal(result.source, "CNPJá")
    assert.equal(result.company.name, "Empresa alternativa")
    assert.equal(result.company.phone, "+551130000000")
    assert.equal(result.company.email, "contato@example.com")
    assert.equal(result.company.city, "São Paulo")
  }
})

test("consulta usa primeira fonte quando responde corretamente", async () => {
  let calls = 0
  const result = await lookupCompanyByCnpj(lookupDocument, async () => {
    calls++
    return Response.json({ cnpj: lookupDocument, razao_social: "Empresa principal" })
  })
  assert.equal(calls, 1)
  assert.equal(result.source, "BrasilAPI")
})

test("consulta avança para segunda fonte quando a primeira excede o prazo", async t => {
  t.mock.method(console, "warn", () => {})
  let calls = 0
  const result = await lookupCompanyByCnpj(lookupDocument, async (_, options) => {
    if (++calls === 2) return Response.json(fallbackCompany)
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true }))
  }, 10)
  assert.equal(calls, 2)
  assert.equal(result.source, "CNPJá")
})

test("consulta diferencia ausência, limite e falhas sem concluir que empresa inexiste", async t => {
  t.mock.method(console, "warn", () => {})
  for (const [statuses, expected] of [[[404, 404], 404], [[429, 429], 429], [[404, 503], 503], [[503, 404], 503]]) {
    let calls = 0
    await assert.rejects(lookupCompanyByCnpj(lookupDocument, async () => new Response("", { status: statuses[calls++] })), error => error.status === expected)
    assert.equal(calls, 2)
  }
})

test("consulta rejeita CNPJ inválido sem chamar serviços e não aceita empresa divergente", async t => {
  t.mock.method(console, "warn", () => {})
  let calls = 0
  await assert.rejects(lookupCompanyByCnpj("123", async () => { calls++; return Response.json({}) }), error => error.status === 400)
  assert.equal(calls, 0)
  await assert.rejects(lookupCompanyByCnpj(lookupDocument, async () => Response.json({ ...fallbackCompany, taxId: "00000000000191" })), error => error.status === 503)
})

test("consulta CNPJ aceita máscara e recusa dígitos inválidos antes de consultar", () => {
  assert.equal(normalizeCnpj("33.000.167/0001-01"), "33000167000101")
  assert.equal(validNumericCnpj("33.000.167/0001-01"), true)
  assert.equal(validNumericCnpj("00.000.000/0001-91"), true)
  for (const value of ["33000167000102", "11111111111111", "123", "33x000167000101", "12ABC345000100"]) assert.equal(validNumericCnpj(value), false, value)
})

test("consulta importa dados cadastrais sem inventar configurações fiscais", () => {
  const company = companyFromCnpj({ razao_social: " Empresa de exemplo ", descricao_tipo_de_logradouro: "RUA", logradouro: "DAS FLORES", numero: "20", complemento: null, bairro: "CENTRO", cep: "01001000", municipio: "SÃO PAULO", uf: "SP", email: null, ddd_telefone_1: null, ddd_telefone_2: "1130000000", opcao_pelo_simples: false, regime_tributario: "real" }, "33000167000101")
  assert.equal(company.name, "Empresa de exemplo")
  assert.equal(company.address, "RUA, DAS FLORES, 20, CENTRO, 01001000")
  assert.equal(company.phone, "1130000000")
  assert.equal(company.email, "")
  assert.equal("taxRegime" in company, false)
  assert.equal("issRate" in company, false)
  assert.equal("municipalRegistration" in company, false)
  const state = applyCommand(emptyState("Antes"), { type: "company", value: { ...company, taxRegime: "real", issRate: 5 } })
  assert.equal(state.company.city, "SÃO PAULO")
  assert.equal(state.company.taxRegime, "real")
  assert.equal(state.company.issRate, 5)
})

test("consulta trata dados ausentes e limita campos retornados pelo provedor", () => {
  const company = companyFromCnpj({ razao_social: "A".repeat(300), email: "email inválido", municipio: { unexpected: true }, uf: "SP-extra" }, "33000167000101")
  assert.equal(company.name.length, 200)
  assert.equal(company.email, "")
  assert.equal(company.city, "")
  assert.equal(company.address, "")
  assert.equal(company.state, "SP")
})

function fixture() {
  let s = emptyState("Empresa de teste")
  s = applyCommand(s, { type: "save", collection: "contacts", value: { id: "client", name: "Cliente de teste", document: "", type: "cliente" } })
  s = applyCommand(s, { type: "save", collection: "accounts", value: { id: "bank", name: "Banco de teste", type: "banco", openingBalance: 10000, openingDate: "2026-01-01" } })
  s = applyCommand(s, { type: "save", collection: "items", value: { id: "service", kind: "servico", name: "Assessoria", price: 10001 } })
  return s
}
const bill = { id: "bill", type: "receber", contactId: "client", description: "Assessoria mensal", document: "", issuedAt: "2026-01-01", dueAt: "2026-01-10", amount: 10001, categoryId: "servicos", centerId: "", method: "PIX", saleId: "", recurrenceKey: "" }
const sale = { id: "sale", contactId: "client", vendorId: "", kind: "servico", date: "2026-01-01", competence: "2026-01-01", dueAt: "2026-01-31", installments: 3, method: "PIX", notes: "", discount: 0, lines: [{ itemId: "service", description: "Assessoria", quantity: 1, unitPrice: 10001, discount: 0 }], status: "confirmada", total: 1 }

test("baixa parcial e estorno preservam centavos e saldo do banco", () => {
  const original = fixture()
  let s = applyCommand(original, { type: "bill", value: { bill, count: 1 } })
  s = applyCommand(s, { type: "pay", value: { id: "payment", billId: "bill", accountId: "bank", amount: 3333, paidAt: "2026-01-10" } })
  assert.equal(balance(s, s.bills[0]), 6668)
  assert.equal(accountBalance(s, "bank"), 13333)
  s = applyCommand(s, { type: "reverse", id: "payment" })
  assert.equal(balance(s, s.bills[0]), 10001)
  assert.equal(accountBalance(s, "bank"), 10000)
  assert.equal(original.bills.length, 0, "operações não podem alterar a versão anterior")
})
test("não aceita baixa maior que o saldo nem pagamento repetido", () => {
  let s = applyCommand(fixture(), { type: "bill", value: { bill } })
  assert.throws(() => applyCommand(s, { type: "pay", value: { id: "p1", billId: "bill", accountId: "bank", amount: 10002, paidAt: "2026-01-10" } }), /excede/)
  s = applyCommand(s, { type: "pay", value: { id: "p1", billId: "bill", accountId: "bank", amount: 100, paidAt: "2026-01-10" } })
  assert.throws(() => applyCommand(s, { type: "pay", value: { id: "p1", billId: "bill", accountId: "bank", amount: 100, paidAt: "2026-01-10" } }), /já registrado/)
  assert.throws(() => applyCommand(s, { type: "delete", collection: "bills", id: "bill" }), /vinculadas/)
})
test("confirmação da venda calcula total no servidor e distribui centavos", () => {
  const s = applyCommand(fixture(), { type: "sale", value: sale })
  assert.equal(s.sales[0].total, 10001)
  assert.deepEqual(s.bills.map(b => b.amount), [3334, 3334, 3333])
  assert.deepEqual(s.bills.map(b => b.dueAt), ["2026-01-31", "2026-02-28", "2026-03-31"])
  assert.equal(s.bills.reduce((a, b) => a + b.amount, 0), s.sales[0].total)
  assert.throws(() => applyCommand(s, { type: "sale", value: sale }), /confirmada/)
  assert.throws(() => applyCommand(s, { type: "delete", collection: "sales", id: "sale" }), /vinculadas/)
  assert.throws(() => applyCommand(s, { type: "delete", collection: "bills", id: s.bills[0].id }), /venda/)
})
test("rascunho não gera contas a receber nem nota fiscal", () => {
  const s = applyCommand(fixture(), { type: "sale", value: { ...sale, status: "rascunho" } })
  assert.equal(s.bills.length, 0)
  assert.equal(s.sales[0].status, "rascunho")
  assert.equal("fiscalNumber" in s.sales[0], false)
})
test("referências de outra empresa são rejeitadas", () => {
  assert.throws(() => applyCommand(fixture(), { type: "bill", value: { bill: { ...bill, contactId: "other-tenant" } } }), /nesta empresa/)
  assert.throws(() => applyCommand(fixture(), { type: "sale", value: { ...sale, lines: [{ ...sale.lines[0], itemId: "other-tenant" }] } }), /Item inválido/)
})
test("recorrência é idempotente e respeita término e último dia do mês", () => {
  let s = applyCommand(fixture(), { type: "recurrence", value: { id: "monthly", type: "pagar", contactId: "", description: "Aluguel", amount: 12000, startAt: "2026-01-01", endAt: "2026-03-31", day: 31 } })
  s = applyCommand(s, { type: "generate", month: "2026-02" })
  s = applyCommand(s, { type: "generate", month: "2026-02" })
  assert.equal(s.bills.length, 1)
  assert.equal(s.bills[0].dueAt, "2026-02-28")
  s = applyCommand(s, { type: "generate", month: "2026-04" })
  assert.equal(s.bills.length, 1)
})
test("importação bancária deduplica por conta e identificador", () => {
  const entry = { id: "entry", externalId: "FITID-1", accountId: "bank", date: "2026-01-10", description: "Recebimento", amount: 10001, paymentId: "" }
  let s = applyCommand(fixture(), { type: "import-bank", value: [entry, { ...entry, id: "entry-2" }] })
  assert.equal(s.bankEntries.length, 1)
  assert.throws(() => applyCommand(s, { type: "import-bank", value: [{ ...entry, paymentId: "forged-payment" }] }), /conciliação/)
  s = applyCommand(s, { type: "bill", value: { bill } })
  s = applyCommand(s, { type: "reconcile", value: { entryId: "entry", billId: "bill" } })
  assert.equal(balance(s, s.bills[0]), 0)
  assert.equal(s.payments.length, 1)
  assert.throws(() => applyCommand(s, { type: "reconcile", value: { entryId: "entry", billId: "bill" } }), /indisponível/)
  s = applyCommand(s, { type: "reverse", id: s.payments[0].id })
  assert.equal(s.bankEntries[0].paymentId, "")
})
test("desconto inválido, datas inválidas e categorias incompatíveis falham", () => {
  assert.throws(() => saleTotal({ lines: [{ ...sale.lines[0], discount: 10002 }], discount: 0 }), /Desconto/)
  assert.throws(() => applyCommand(fixture(), { type: "bill", value: { bill: { ...bill, dueAt: "2026-02-30" } } }), /Data inválida/)
  assert.throws(() => applyCommand(fixture(), { type: "bill", value: { bill: { ...bill, categoryId: "despesas" } } }), /incompatível/)
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29")
})
test("conta movimentada e hierarquia de categorias são protegidas", () => {
  let s = applyCommand(fixture(), { type: "bill", value: { bill } })
  s = applyCommand(s, { type: "pay", value: { id: "p", billId: "bill", accountId: "bank", amount: 100, paidAt: "2026-01-10" } })
  assert.throws(() => applyCommand(s, { type: "save", collection: "accounts", value: { ...s.accounts[0], openingBalance: 99999 } }), /saldo inicial/)
  s = applyCommand(s, { type: "save", collection: "categories", value: { id: "child", name: "Subcategoria", type: "receber", parentId: "servicos" } })
  assert.throws(() => applyCommand(s, { type: "save", collection: "categories", value: { ...s.categories[0], parentId: "child" } }), /Hierarquia/)
})
test("esquema completo rejeita estado incompleto e hoje tem formato ISO", () => {
  assert.throws(() => stateSchema.parse({ company: {} }))
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/)
})


test('consulta CNPJ preenche endereço estruturado e IBGE sem inferir tributação',()=>{
 const c=companyFromCnpj({razao_social:'Empresa teste',logradouro:'Rua das Flores',numero:'20',bairro:'Centro',cep:'12090-000',codigo_municipio_ibge:3554102,municipio:'Taubaté',uf:'SP'},'11222333000181')
 assert.equal(c.municipalCode,'3554102');assert.equal(c.postalCode,'12090000');assert.equal(c.street,'Rua das Flores');assert.equal(c.number,'20');assert.equal(c.district,'Centro');assert.equal(c.taxRegime,undefined)
})


test('catálogos oficiais contêm municípios e opções selecionáveis de serviço, LC116 e NBS',async()=>{
 const {readFile}=await import('node:fs/promises')
 const lists=JSON.parse(await readFile(new URL('../public/fiscal/catalogos-servicos.json',import.meta.url),'utf8'))
 assert.ok(lists.services.length>300);assert.ok(lists.nbs.length>900);assert.ok(lists.lc116.length>200)
 assert.equal(lists.services.find(r=>r.code==='170202').lc116,'17.02');assert.ok(lists.lc116.find(r=>r.code==='17.02'));assert.ok(lists.nbs.find(r=>r.code==='118065300'))
 for(const [key,size] of [['services',6],['nbs',9]]){assert.equal(new Set(lists[key].map(r=>r.code)).size,lists[key].length);assert.ok(lists[key].every(r=>new RegExp('^[0-9]{'+size+'}$').test(r.code) && r.label))}
 const cities=JSON.parse(await readFile(new URL('../public/fiscal/municipios-ibge.json',import.meta.url),'utf8'));assert.ok(Object.keys(cities).length>5000);assert.equal(cities['3554102'].name,'Taubaté');assert.equal(cities['3549904'].uf,'SP')
})


test('busca CNPJ resolve IBGE por cidade e UF quando o provedor não devolve o código',async()=>{
 const result=await lookupCompanyByCnpj(lookupDocument,async()=>Response.json({cnpj:lookupDocument,razao_social:'Tomador teste',municipio:'TAUBATE',uf:'SP',codigo_municipio:'7183'}))
 assert.equal(result.company.municipalCode,'3554102')
 const explicit=await lookupCompanyByCnpj(lookupDocument,async()=>Response.json({cnpj:lookupDocument,razao_social:'Tomador teste',municipio:'Taubaté',uf:'SP',codigo_municipio_ibge:'3554102'}))
 assert.equal(explicit.company.municipalCode,'3554102')
})
test('município exige correspondência única e UF correta, sem aproximação nem confundir código SIAFI',()=>{
 const rows={'3554102':{name:'Taubaté',uf:'SP'},'1234567':{name:'Taubaté',uf:'MG'}}
 assert.equal(municipalityFromCity('  taubate ','sp',rows),'3554102')
 assert.equal(municipalityFromCity('Taubaté','RJ',rows),'')
 assert.equal(municipalityFromCity('Taubat','SP',rows),'')
 assert.equal(municipalityFromCity('Taubaté','',rows),'')
 assert.equal(municipalityFromCity('Taubaté','SP',{...rows,'7654321':{name:'TAUBATÉ',uf:'SP'}}),'')
})
