import test from "node:test"
import assert from "node:assert/strict"
import * as XLSX from "xlsx"
import { parseOfx, parseCsv, parseTable, suggestColumns, parsePdfStatement, statementEntries, importAmount, importDate, detectStatementAccount } from "../lib/financeiro/bank-import.ts"
import { parseInvoiceXml, lastImportedDps } from "../lib/financeiro/invoice-import.ts"
import { importedInvoiceSchema, emptyState, applyCommand, accountBalance, matchBankAccount } from "../lib/financeiro/model.ts"
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
registerHooks({ resolve(s,c,next) { const local=s.startsWith(".")&&c.parentURL?.startsWith("file:")?resolve(dirname(fileURLToPath(c.parentURL)),s):null; return next(local&&existsSync(local+".ts")?pathToFileURL(local+".ts").href:s,c) } })
const { invoicePrintHtml, nationalDanfseData } = await import("../lib/financeiro/invoice-print.ts")

const issuer = "33000167000101", recipient = "00000000000191"
function xml(number = "14", dps = "27", document = issuer) {
  return `<?xml version="1.0"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS123456789${number}"><nNFSe>${number}</nNFSe><dhProc>2026-12-18T12:35:06-03:00</dhProc><cStat>100</cStat><emit><CNPJ>${document}</CNPJ><xNome>Empresa de teste</xNome></emit><valores><vLiq>5500.00</vLiq></valores><DPS><infDPS><tpAmb>1</tpAmb><dhEmi>2026-12-18T12:32:37-03:00</dhEmi><serie>23</serie><nDPS>${dps}</nDPS><dCompet>2026-12-18</dCompet><prest><CNPJ>${document}</CNPJ></prest><toma><CNPJ>${recipient}</CNPJ><xNome>Cliente de teste</xNome><email>cliente@example.com</email></toma><serv><cServ><xDescServ>Assessoria &amp; apoio</xDescServ><cTribNac>170202</cTribNac></cServ></serv><valores><vServPrest><vServ>5500.00</vServ></vServPrest></valores></infDPS></DPS></infNFSe></NFSe>`
}
const doc = (number = "14", dps = "27") => importedInvoiceSchema.parse(parseInvoiceXml(xml(number, dps), `nota-${number}.xml`))
function bankState() {
  return applyCommand(emptyState("Teste", issuer), { type: "save", collection: "accounts", value: { id: "bank", name: "Banco", type: "banco", openingBalance: 0, openingDate: "2026-01-01" } })
}

test("OFX com tags fechadas ou SGML e OFC importam centavos, datas e identificadores", () => {
  for (const tag of ["STMTTRN", "STMT"]) {
    const preview = parseOfx(`<OFX><BANKID>260<ACCTID>123<${tag}><DTPOSTED>20261218120000[-3:BRT]<TRNAMT>-149.90<FITID>bank-1<MEMO>Pagamento</${tag}><${tag}><DTPOSTED>20261219</DTPOSTED><TRNAMT>200.01</TRNAMT><FITID>bank-2</FITID><NAME>Recebimento</NAME></${tag}></OFX>`)
    assert.deepEqual(preview.rows.map(r => [r.date, r.amount, r.externalId]), [["2026-12-18", -14990, "bank-1"], ["2026-12-19", 20001, "bank-2"]])
    assert.equal(preview.account.bankCode, "260")
    assert.equal(preview.account.number, "123")
  }
})

test("dados OFX vêm da conta de origem; arquivo com várias contas é recusado", () => {
  const movement = '<STMTTRN><DTPOSTED>20261105<TRNAMT>10.00<FITID>1<MEMO>Pix</STMTTRN>'
  const account = '<BANKACCTFROM><BANKID>0260<BRANCHID>0001<ACCTID>0012345-6</BANKACCTFROM>'
  const p = parseOfx(`<OFX><ORG>NU PAGAMENTOS S.A.</ORG>${account}<BANKACCTTO><BANKID>341<BRANCHID>123<ACCTID>other</BANKACCTTO>${movement}</OFX>`)
  assert.equal(p.account.bankCode, "0260"); assert.equal(p.account.agency, "0001"); assert.equal(p.account.number, "0012345-6")
  assert.throws(() => parseOfx(`<OFX>${account}${account.replace('0012345-6', '99999-9')}${movement}</OFX>`), /mais de uma conta/)
})

test("cabeçalho de PDF Nubank identifica conta própria sem usar conta do destinatário", () => {
  const raw = `Empresa Exemplo\n00.000.000/0001-91 0001\tCNPJ Agência Conta\n123456789-0\na 01 DE NOVEMBRO DE 2026 30 DE NOVEMBRO DE\n2026 VALORES EM R$\nMovimentações\n05 NOV 2026 Total de entradas + 100,00\nTransferência recebida pelo Pix Cliente - OUTRO BANCO Agência: 9999 Conta: 987654-3\n100,00\nNu Pagamentos S.A. - Instituição de Pagamento\nCNPJ: 00.000.000/0001-91\nnubank.com.br/contatos#ouvidoria`
  const account = detectStatementAccount(raw)
  assert.deepEqual(account, { bank: "Nubank", bankCode: "260", agency: "0001", number: "123456789-0" })
  assert.equal(detectStatementAccount('Movimentações\n05 NOV 2026 Total de entradas + 100,00\nTransferência recebida Agência: 9999 Conta: 987654-3'), null)
})

test("PDF que continua em outra página preserva resumo e limpa rodapés das descrições", () => {
  const p = parsePdfStatement('Nubank\nAgência: 0001 Conta: 123456-7\n01 DE NOVEMBRO DE 2026\nSaldo inicial\nRendimento líquido\nTotal de entradas\nTotal de saídas\nSaldo final do período\n11,18\n+0,00\n+421,00\n-10,00\n422,18\nMovimentações\n23 NOV 2026 Total de entradas + 421,00\nTransferência recebida Cliente 21,00\nTem alguma dúvida? telefone do banco\nOuvidoria\nExtrato gerado dia teste 1 de 2\nEmpresa Exemplo\nCNPJ Agência Conta\n123456-7\n2026 VALORES EM R$\ncontinuação da identificação do cliente\nReembolso recebido pelo Pix Cliente 400,00\nTotal de saídas - 10,00\nPagamento Fornecedor 10,00')
  assert.equal(p.rows.length, 3); assert.equal(p.openingBalance, 1118); assert.equal(p.startDate, "2026-11-01")
  assert.ok(p.rows[0].description.includes('continuação'))
  assert.ok(p.rows.every(r => !/Ouvidoria|Extrato gerado|CNPJ Agência/.test(r.description)))
  assert.equal(p.rows[1].description, "Reembolso recebido pelo Pix Cliente")
})

test("contas são comparadas com máscara, zeros e código bancário, inclusive cadastros inativos", () => {
  const a = { bank: "Nubank", agency: "0001", number: "0012345-6" }
  assert.equal(matchBankAccount(a, { bank: "Nu Pagamentos S.A.", bankCode: "0260", agency: "1", number: "123456" }), "same")
  assert.equal(matchBankAccount(a, { bank: "260", agency: "", number: "123456" }), "possible")
  assert.equal(matchBankAccount(a, { bank: "341", agency: "1", number: "123456" }), "none")
  let s = applyCommand(emptyState("Teste"), { type: "save", collection: "accounts", value: { id: "old", name: "Conta", type: "banco", ...a, openingBalance: 0, openingDate: "2026-01-01", active: false } })
  assert.throws(() => applyCommand(s, { type: "save", collection: "accounts", value: { ...s.accounts[0], id: "new", bank: "Nu Pagamentos S.A.", bankCode: "260", agency: "1", number: "123456" } }), /Já existe uma conta/)
  assert.equal(applyCommand(s, { type: "save", collection: "accounts", value: { ...s.accounts[0], active: true } }).accounts.length, 1)
})

test("CSV com aspas e colunas mapeadas distingue débito, crédito e saldo", () => {
  const table = parseCsv('Data;Histórico;Débito;Crédito\n18/12/2026;"Pix; fornecedor";"1.234,56";\n19/12/2026;Cliente;;"100,01"\n19/12/2026;Saldo final;;"500,00"')
  const preview = parseTable(table, 0, suggestColumns(table[0]))
  assert.deepEqual(preview.rows.map(r => r.amount), [-123456, 10001])
  assert.equal(preview.rows[0].description, "Pix; fornecedor")
  assert.equal(preview.rows.length, 2)
})

test("planilhas XLS e XLSX geradas são lidas como linhas importáveis", () => {
  for (const bookType of ["xls", "xlsx"]) {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Data", "Descrição", "Valor"], ["2026-12-18", "Pagamento", -25.01]]), "Extrato")
    const bytes = XLSX.write(book, { type: "buffer", bookType })
    const read = XLSX.read(bytes, { type: "buffer" })
    const table = XLSX.utils.sheet_to_json(read.Sheets.Extrato, { header: 1, raw: true })
    assert.equal(parseTable(table, 0, suggestColumns(table[0])).rows[0].amount, -2501)
  }
})

test("PDF no padrão textual Nubank usa totais como contexto e não como transações", () => {
  const preview = parsePdfStatement("Extrato\n18 DEZ 2026 Total de entradas + 100,01\nTransferência recebida pelo Pix Cliente 100,01\nTotal de saídas - 25,90\nTransferência enviada pelo Pix Fornecedor 25,90\nSaldo do dia 74,11\n19 DEZ 2026\nPagamento sem direção 20,00")
  assert.equal(preview.rows.length, 3)
  assert.deepEqual(preview.rows.map(r => r.amount), [10001, -2590, null])
  assert.equal(preview.rows[2].selected, false, "movimentos ambíguos exigem revisão")
  assert.throws(() => parsePdfStatement("imagem sem movimentos"), /texto selecionável|movimentos/)
})

test("datas e valores ambíguos ou inválidos não são convertidos silenciosamente", () => {
  assert.equal(importDate("31/02/2026"), "")
  assert.equal(importAmount("1.234,56 D"), -123456)
  assert.equal(importAmount("1,234.56"), null)
  assert.equal(importAmount("abc"), null)
  assert.equal(importAmount("1.23", "dot"), 123)
  assert.equal(importDate(46374), "2026-12-18")
})

test("NF-e preserva chave e série sem inventar DPS", () => {
  const raw = `<nfeProc><NFe><infNFe Id="NFe123456789"><ide><nNF>1</nNF><serie>2</serie><dhEmi>2026-12-18T12:00:00-03:00</dhEmi><tpAmb>1</tpAmb></ide><emit><CNPJ>${issuer}</CNPJ><xNome>Emitente</xNome></emit><dest><CNPJ>${recipient}</CNPJ><xNome>Destinatario</xNome></dest><det><prod><xProd>Produto</xProd></prod></det><total><ICMSTot><vNF>123.45</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`
  const d = importedInvoiceSchema.parse(parseInvoiceXml(raw, "nfe.xml"))
  assert.equal(d.kind, "nfe"); assert.equal(d.series, "2"); assert.equal(d.dpsNumber, ""); assert.equal(d.amount, 12345)
})

test("NFS-e ABRASF básica lê tomador e não presume ambiente ou DPS", () => {
  const raw = `<CompNfse><Nfse><InfNfse><Numero>10</Numero><CodigoVerificacao>ABC123</CodigoVerificacao><DataEmissao>2026-12-18T12:00:00</DataEmissao><PrestadorServico><IdentificacaoPrestador><Cnpj>${issuer}</Cnpj></IdentificacaoPrestador><RazaoSocial>Emitente</RazaoSocial></PrestadorServico><TomadorServico><IdentificacaoTomador><CpfCnpj><Cnpj>${recipient}</Cnpj></CpfCnpj></IdentificacaoTomador><RazaoSocial>Tomador</RazaoSocial></TomadorServico><Servico><Valores><ValorServicos>99.90</ValorServicos></Valores><Discriminacao>Servico</Discriminacao></Servico></InfNfse></Nfse></CompNfse>`
  const d = importedInvoiceSchema.parse(parseInvoiceXml(raw, "municipal.xml"))
  assert.equal(d.recipient.document, recipient); assert.equal(d.amount, 9990); assert.equal(d.environment, "desconhecido"); assert.equal(d.dpsNumber, "")
})

test("identificadores derivados são estáveis e preservam duas transações idênticas", async () => {
  const rows = parseTable([["Data", "Descrição", "Valor"], ["18/12/2026", "Pix", "-10,00"], ["18/12/2026", "Pix", "-10,00"]], 0, { date: 0, description: 1, amount: 2, debit: -1, credit: -1, id: -1 }).rows
  const entries = await statementEntries(rows, "bank"), again = await statementEntries(rows, "bank")
  assert.notEqual(entries[0].externalId, entries[1].externalId)
  assert.deepEqual(entries.map(e => e.externalId), again.map(e => e.externalId))
  let state = applyCommand(bankState(), { type: "import-bank", value: entries })
  state = applyCommand(state, { type: "import-bank", value: again })
  assert.equal(state.bankEntries.length, 2)
  assert.equal(state.payments.length, 0)
  assert.equal(accountBalance(state, "bank"), 0, "importar não faz baixa")
  assert.throws(() => applyCommand(state, { type: "import-bank", value: [{ ...entries[0], amount: -2000 }] }), /dados diferentes/)
  assert.throws(() => applyCommand(state, { type: "import-bank", value: [{ ...entries[0], accountId: "other" }] }), /Conta financeira/)
})

test("concilia baixa existente sem duplicar saldo e permite desvincular", () => {
  let s = bankState()
  s = applyCommand(s, { type: "bill", value: { bill: { id: "bill", type: "pagar", description: "Pagamento", issuedAt: "2026-12-18", dueAt: "2026-12-18", amount: 1000 }, count: 1 } })
  s = applyCommand(s, { type: "pay", value: { id: "payment", billId: "bill", accountId: "bank", amount: 1000, paidAt: "2026-12-18" } })
  s = applyCommand(s, { type: "import-bank", value: [{ id: "entry", externalId: "fitid", accountId: "bank", date: "2026-12-18", description: "Pagamento", amount: -1000 }] })
  s = applyCommand(s, { type: "reconcile-existing", value: { entryId: "entry", paymentId: "payment" } })
  assert.equal(s.payments.length, 1); assert.equal(accountBalance(s, "bank"), -1000)
  s = applyCommand(s, { type: "unreconcile", id: "entry" })
  assert.equal(s.bankEntries[0].paymentId, ""); assert.equal(s.payments[0].reversed, false)
  assert.throws(() => applyCommand(s, { type: "reconcile-existing", value: { entryId: "entry", paymentId: "other" } }), /não corresponde/)
})

test("XML nacional preserva tomador, número, DPS e campos ausentes", () => {
  const d = doc()
  assert.equal(d.number, "14"); assert.equal(d.dpsNumber, "27"); assert.equal(d.dpsSeries, "23")
  assert.equal(d.amount, 550000); assert.equal(d.recipient.document, recipient); assert.equal(d.recipient.email, "cliente@example.com")
  assert.equal(d.description, "Assessoria & apoio")
  assert.equal(d.issuer.municipalRegistration, "", "não preencher informação que não está no XML")
})

test("importação XML é isolada por empresa, deduplicada e completa contatos sem sobrescrever", () => {
  let s = emptyState("Empresa de teste", issuer)
  s = applyCommand(s, { type: "save", collection: "contacts", value: { id: "existing", name: "Nome revisado", type: "fornecedor", document: recipient, phone: "1133333333" } })
  const command = { type: "import-invoices", value: { documents: [doc("13", "26"), doc()], importContacts: true } }
  s = applyCommand(s, command); s = applyCommand(s, command)
  assert.equal(s.importedInvoices.length, 2); assert.equal(s.contacts.length, 1)
  assert.equal(s.contacts[0].name, "Nome revisado"); assert.equal(s.contacts[0].phone, "1133333333")
  assert.equal(s.contacts[0].email, "cliente@example.com"); assert.equal(s.contacts[0].type, "ambos")
  assert.equal(s.bills.length, 0); assert.equal(s.payments.length, 0)
  assert.deepEqual(lastImportedDps(s.importedInvoices, issuer), [{ series: "23", number: "27" }])
  assert.deepEqual(lastImportedDps(s.importedInvoices, recipient), [])
  assert.throws(() => applyCommand(emptyState("Outra", "123"), command), /não pertence/)
})

test("histórico recebido não define DPS própria; homologação também é ignorada", () => {
  const d = doc()
  assert.deepEqual(lastImportedDps([{ ...d, environment: "homologacao" }], issuer), [])
  let s = applyCommand(emptyState("Tomador", recipient), { type: "import-invoices", value: { documents: [d], importContacts: true } })
  assert.equal(s.contacts[0].type, "fornecedor")
  assert.equal(s.contacts[0].document, issuer)
  assert.deepEqual(lastImportedDps(s.importedInvoices, recipient), [])
})

test("importação gera recebíveis pelo valor líquido, sem baixa e sem repetir ao reimportar", () => {
  const documents = [doc("13", "26"), { ...doc(), netAmount: 530000 }]
  const command = { type: "import-invoices", value: { documents, importContacts: true, receivables: { dueAt: "2026-12-30" } } }
  let s = applyCommand(emptyState("Emitente", issuer), command)
  assert.equal(s.bills.length, 2); assert.equal(s.payments.length, 0)
  assert.deepEqual(s.bills.map(b => b.amount), [550000, 530000])
  assert.ok(s.bills.every(b => b.dueAt === "2026-12-30" && b.invoiceId))
  s = applyCommand(s, command)
  assert.equal(s.bills.length, 2)
  assert.equal(s.contacts.length, 1)
})

test("notas recebidas e de homologação não geram contas a receber na importação", () => {
  const d = doc()
  const received = applyCommand(emptyState("Tomador", recipient), { type: "import-invoices", value: { documents: [d], receivables: { dueAt: "2026-12-30" } } })
  assert.equal(received.bills.length, 0)
  const hml = applyCommand(emptyState("Emitente", issuer), { type: "import-invoices", value: { documents: [{ ...d, environment: "homologacao" }], receivables: { dueAt: "2026-12-30" } } })
  assert.equal(hml.bills.length, 0)
  assert.throws(() => applyCommand(received, { type: "invoice-receivable", value: { invoiceId: d.id, dueAt: "2026-12-30" } }), /emissão própria/)
})

test("nota já importada pode gerar recebível depois, com proteção contra vínculo repetido", () => {
  const d = doc()
  let s = applyCommand(emptyState("Emitente", issuer), { type: "import-invoices", value: { documents: [d] } })
  s = applyCommand(s, { type: "invoice-receivable", value: { invoiceId: d.id, dueAt: "2026-12-30", amount: 550000 } })
  assert.equal(s.bills.length, 1); assert.equal(s.contacts.length, 1)
  assert.throws(() => applyCommand(s, { type: "invoice-receivable", value: { invoiceId: d.id, dueAt: "2026-12-30" } }), /já possui/)
  assert.throws(() => applyCommand(s, { type: "invoice-receivable", value: { invoiceId: "another", dueAt: "2026-12-30" } }), /não encontrada/)
  assert.throws(() => applyCommand(s, { type: "bill", value: { bill: { ...s.bills[0], id: "forged" }, count: 1 } }), /gerar ou vincular/)
})

test("vincula recebível já pago à nota preservando baixa e saldo", () => {
  const d = doc()
  let s = applyCommand(bankState(), { type: "import-invoices", value: { documents: [d], importContacts: true } })
  s = applyCommand(s, { type: "bill", value: { bill: { id: "manual", type: "receber", contactId: s.contacts[0].id, description: "Recebível anterior", document: "14", issuedAt: d.issuedAt, dueAt: "2026-12-30", amount: d.amount }, count: 1 } })
  s = applyCommand(s, { type: "pay", value: { id: "paid", billId: "manual", accountId: "bank", paidAt: "2026-12-18", amount: d.amount } })
  assert.throws(() => applyCommand(s, { type: "invoice-receivable", value: { invoiceId: d.id, dueAt: "2026-12-30" } }), /Já existe um recebível/)
  const before = accountBalance(s, "bank")
  s = applyCommand(s, { type: "invoice-receivable", value: { invoiceId: d.id, existingBillId: "manual" } })
  assert.equal(s.bills.length, 1); assert.equal(s.payments.length, 1)
  assert.equal(s.bills[0].invoiceId, d.id); assert.equal(accountBalance(s, "bank"), before)
})

test("XML inválido, DTD, DPS isolada e excesso de profundidade são recusados", () => {
  for (const value of ["<NFSe>", '<!DOCTYPE a [<!ENTITY x "test">]><a/>', "<DPS><infDPS/></DPS>", "<x>".repeat(81) + "</x>".repeat(81)]) assert.throws(() => parseInvoiceXml(value, "teste.xml"))
})

test("impressão de conferência escapa conteúdo e não se apresenta como DANFSe oficial", () => {
  const html = invoicePrintHtml({ ...doc(), description: '<img src=x onerror="alert(1)">' })
  assert.match(html, /NÃO É O DANFSe/)
  assert.ok(!html.includes('<img src=x'))
  assert.ok(html.includes('&lt;img'))
})

function nationalDoc(transform = value => value) {
  const d = doc()
  const key = "35499042249794457000104000000000001426123538242262"
  return { ...d, externalKey: `nfse:${key}`, xml: transform(d.xml.replace('Id="NFS12345678914"', `Id="NFS${key}"`)) }
}

test("DANFSe nacional usa modelo v2.1, logo e QR local com URL oficial e chave integral", () => {
  const d = nationalDoc()
  const data = nationalDanfseData(d)
  assert.equal(data.key.length, 50)
  assert.equal(data.consultationUrl, `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${data.key}`)
  const html = invoicePrintHtml(d)
  assert.match(html, /DANFSe v2\.1/)
  assert.match(html, /logo-nfse-oficial\.png/)
  assert.match(html, /<svg /)
  assert.ok(!html.includes("NÃO É O DANFSe"))
  assert.ok(!html.includes("<div class=\"homologation\">"))
  assert.match(html, /margin:1\.5mm/)
})

test("DANFSe reinterpreta XML e não acrescenta cadastro atual nem metadados alterados", () => {
  const d = nationalDoc()
  const html = invoicePrintHtml({ ...d, number: "999999", amount: 1, issuer: { ...d.issuer, municipalRegistration: "888777" } })
  assert.ok(!html.includes("888777")); assert.ok(!html.includes("999999"))
  assert.match(html, /R\$ 5\.500,00/)
})

test("homologação tem alerta; decisão judicial não recebe marca de cancelada/substituída", () => {
  const hml = invoicePrintHtml(nationalDoc(s => s.replace("<tpAmb>1</tpAmb>", "<tpAmb>2</tpAmb>")))
  assert.match(hml, /<div class="homologation">NFS-e SEM VALIDADE JURÍDICA/)
  const judicial = invoicePrintHtml(nationalDoc(s => s.replace("<cStat>100</cStat>", "<cStat>102</cStat>")))
  assert.match(judicial, /NFS-e de Decisão Judicial/)
  assert.ok(!judicial.includes('<div class="watermark">'))
  assert.match(invoicePrintHtml(nationalDoc(), { eventStatus: "cancelada" }), /<div class="watermark">CANCELADA/)
})

test("DANFSe usa municípios IBGE e respeita ausência e presença do Simples", () => {
  const d = nationalDoc(s => s.replace("</emit>", "<enderNac><cMun>3549904</cMun><CEP>12211470</CEP></enderNac></emit>").replace("</prest>", "<regTrib><opSimpNac>3</opSimpNac><regApTribSN>1</regApTribSN><regApIBSCBSSN>2</regApIBSCBSSN></regTrib></prest>"))
  const html = invoicePrintHtml(d, { municipalities: { "3549904": { name: "São José dos Campos", uf: "SP" } } })
  assert.match(html, /São José dos Campos \/ SP/)
  assert.match(html, /CBS apurada pelo SN e IBS apurado pelo regime regular/)
  assert.match(html, /<h2>SIMPLES NACIONAL<\/h2>/)
  assert.ok(!invoicePrintHtml(nationalDoc()).includes('<h2>SIMPLES NACIONAL</h2>'))
})

test("DANFSe calcula ajustes ISSQN corrigidos e tributos com centavos exatos", () => {
  const d = nationalDoc(s => s.replace("<valores><vLiq>", "<valores><vBC>123456789012345.67</vBC><vCalcAjusteBCISSQN>2.20</vCalcAjusteBCISSQN><vLiq>").replace("<vServPrest>", "<vAjusteBC><vAjusteBCISSQN>1.10</vAjusteBCISSQN></vAjusteBC><trib><tribFed><vRetCSLL>3.45</vRetCSLL><piscofins><vPis>1.23</vPis><vCofins>2.34</vCofins><tpRetPisCofins>1</tpRetPisCofins></piscofins></tribFed></trib><vServPrest>"))
  const html = invoicePrintHtml(d)
  assert.match(html, /R\$ 123\.456\.789\.012\.345,67/)
  assert.match(html, /Total De Ajustes \(Deduções\/Reduções\)<\/b><span>R\$ 3,30/)
  assert.match(html, /Contribuições Sociais - Retidas<\/b><span>R\$ 7,02/)
  assert.match(html, /PIS - Débito Apuração Própria<\/b><span>R\$ 0,00/)
  const newer = invoicePrintHtml({ ...d, xml: d.xml.replace("<dCompet>2026-12-18</dCompet>", "<dCompet>2027-01-18</dCompet>") })
  assert.ok(!newer.includes("PIS - Débito Apuração Própria"))
})


test("lote de quatro notas preserva vencimentos individuais e recusa data ausente", () => {
  const documents = [doc("11", "24"), doc("12", "25"), doc("13", "26"), doc("14", "27")]
  const dueDates = ["2026-12-20", "2026-12-28", "2027-01-05", "2027-02-10"]
  const dates = Object.fromEntries(documents.map((d, i) => [d.id, dueDates[i]]))
  const initial = emptyState("Emitente", issuer)
  const command = { type: "import-invoices", value: { documents, receivables: { dates } } }
  const result = applyCommand(initial, command)
  assert.equal(result.importedInvoices.length, 4)
  assert.deepEqual(documents.map(d => result.bills.find(b => b.invoiceId === d.id).dueAt), dueDates)
  assert.equal(applyCommand(result, command).bills.length, 4)
  assert.throws(() => applyCommand(initial, { ...command, value: { ...command.value, receivables: { dates: { [documents[0].id]: dueDates[0] } } } }), /vencimento/)
  assert.equal(initial.bills.length, 0)
})
