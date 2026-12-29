import { z } from "zod"

const text = z.string().trim().max(500)
const id = z.string().min(1).max(100)
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Data inválida")
const money = z.number().int().min(0).max(100_000_000_000)
const optional = text.default("")
export const companySchema = z.object({ name: text.min(2), document: text.max(20), email: optional, phone: optional, address: optional, city: optional, state: text.max(2).default(""), municipalRegistration: optional, taxRegime: z.enum(["simples", "mei", "presumido", "real"]).default("simples"), issRate: z.number().min(0).max(100).default(0), series: text.max(20).default("1") })
export const contactSchema = z.object({ id, name: text.min(2), document: text.max(20), email: optional, phone: optional, address: optional, postalCode: optional, municipalCode: optional, street: optional, number: optional, district: optional, complement: optional, type: z.enum(["cliente", "fornecedor", "ambos"]), active: z.boolean().default(true) })
export const itemSchema = z.object({ id, kind: z.enum(["servico", "produto"]), name: text.min(2), code: optional, unit: text.max(20).default("UN"), price: money, cost: money.default(0), serviceCode: optional, lc116: optional, nbs: optional, cnae: optional, municipalCode: optional, issRate: z.number().min(0).max(100).default(0), ncm: optional, cfop: optional, barcode: optional, stock: z.number().min(0).default(0), minStock: z.number().min(0).default(0), active: z.boolean().default(true) })
export const categorySchema = z.object({ id, name: text.min(2), type: z.enum(["receber", "pagar"]), parentId: text.default("") })
export const centerSchema = z.object({ id, name: text.min(2), code: optional })
export const vendorSchema = z.object({ id, name: text.min(2), email: optional, phone: optional, commission: z.number().min(0).max(100).default(0), active: z.boolean().default(true) })
export const accountSchema = z.object({ id, name: text.min(2), type: z.enum(["banco", "caixa"]), bank: optional, bankCode: text.max(20).default(""), agency: optional, number: optional, openingBalance: z.number().int().min(-100_000_000_000).max(100_000_000_000), openingDate: date, active: z.boolean().default(true) })
export const billSchema = z.object({ id, type: z.enum(["receber", "pagar"]), contactId: optional, description: text.min(2), document: optional, issuedAt: date, dueAt: date, amount: money.refine(v => v > 0, "Informe um valor maior que zero"), categoryId: optional, centerId: optional, method: text.default("PIX"), saleId: optional, recurrenceKey: optional, invoiceId: id.optional() })
export const paymentSchema = z.object({ id, billId: id, accountId: id, amount: money.refine(v => v > 0), paidAt: date, reversed: z.boolean().default(false), settlementAdjustment: z.number().int().min(-100_000_000_000).max(100_000_000_000).default(0), adjustmentReason: optional })
const lineSchema = z.object({ itemId: id, description: text.min(2), quantity: z.number().positive().max(1_000_000), unitPrice: money, discount: money.default(0) })
export const saleSchema = z.object({ id, contactId: id, vendorId: optional, kind: z.enum(["servico", "produto"]), date, competence: date, dueAt: date, installments: z.number().int().min(1).max(60), method: text.default("PIX"), notes: optional, lines: z.array(lineSchema).min(1).max(100), discount: money.default(0), status: z.enum(["rascunho", "confirmada"]).default("rascunho"), total: money.default(0) })
export const recurrenceSchema = z.object({ id, type: z.enum(["receber", "pagar"]), contactId: optional, description: text.min(2), amount: money.refine(v => v > 0), categoryId: optional, centerId: optional, startAt: date, endAt: z.union([date, z.literal("")]).default(""), day: z.number().int().min(1).max(31), active: z.boolean().default(true) }).refine(v => !v.endAt || v.endAt >= v.startAt, "O término deve ser posterior ao início")
export const bankEntrySchema = z.object({ id, externalId: id, accountId: id, date, description: text.min(1), amount: z.number().int().min(-100_000_000_000).max(100_000_000_000).refine(v => v !== 0), paymentId: optional, archivedAt: z.union([z.string().datetime(), z.literal("")]).default("") })
export const invoicePartySchema = z.object({ document: text.max(20), name: text, email: optional, phone: optional, address: optional, city: optional, state: text.max(2).default(""), postalCode: optional, municipalCode: optional, municipalRegistration: optional })
export const importedInvoiceSchema = z.object({ id, externalKey: id, kind: z.enum(["nfse", "nfe"]), number: text.min(1).max(20), series: text.max(20).default(""), dpsNumber: text.max(20).default(""), dpsSeries: text.max(20).default(""), issuedAt: date, issuedTime: optional, competence: z.union([date, z.literal("")]).default(""), environment: z.enum(["producao", "homologacao", "desconhecido"]), issuer: invoicePartySchema, recipient: invoicePartySchema, amount: money, netAmount: money.nullable().default(null), description: z.string().max(10000), details: z.record(text).refine(v => Object.keys(v).length <= 80), xml: z.string().min(1).max(200000), fileName: text.max(200) })
export type ImportedInvoice = z.infer<typeof importedInvoiceSchema>
export const nfseDraftSchema = z.object({ id, source: z.literal("whatsapp"), conversationId: id, createdAt: z.string().datetime(), senderName: text, recipientName: text.min(2), recipientDocument: text.min(11).max(20), recipientEmail: z.string().max(500).nullable(), recipientAddress: z.string().max(500).nullable(), description: text.min(3), amountCents: money.refine(v => v > 0), competence: date, dueAt: date, saleId: optional })
export const fiscalSchema = z.object({ environment: z.enum(["homologacao", "producao"]).default("homologacao"), municipalCode: optional, notes: optional })
export const stateSchema = z.object({ company: companySchema, contacts: z.array(contactSchema).max(5000), items: z.array(itemSchema).max(5000), categories: z.array(categorySchema).max(500), centers: z.array(centerSchema).max(500), vendors: z.array(vendorSchema).max(500), accounts: z.array(accountSchema).max(500), bills: z.array(billSchema).max(10000), payments: z.array(paymentSchema).max(20000), sales: z.array(saleSchema).max(5000), recurrences: z.array(recurrenceSchema).max(1000), bankEntries: z.array(bankEntrySchema).max(20000), importedInvoices: z.array(importedInvoiceSchema).max(1000).default([]), invoiceDrafts: z.array(nfseDraftSchema).max(5000).default([]), fiscal: fiscalSchema })
export type FinanceState = z.infer<typeof stateSchema>
export type Bill = z.infer<typeof billSchema>
export type Sale = z.infer<typeof saleSchema>
export type Command = { type: string; collection?: string; value?: unknown; id?: string; month?: string }
export const moneyLabel = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })
export const uid = () => crypto.randomUUID()
type AccountIdentity = { bank: string; bankCode?: string; agency: string; number: string }
const accountPart = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+(?=.)/, "")
function bankIdentity(value: AccountIdentity) {
  const code = accountPart(value.bankCode || "")
  if (code) return code
  const name = value.bank.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^BANCO/, "")
  if (name === "NUBANK" || name.startsWith("NUPAGAMENTOS")) return "260"
  return accountPart(name)
}
export function matchBankAccount(a: AccountIdentity, b: AccountIdentity): "same" | "possible" | "none" {
  const numberA = accountPart(a.number), numberB = accountPart(b.number)
  if (!numberA || !numberB || numberA !== numberB) return "none"
  const bankA = bankIdentity(a), bankB = bankIdentity(b), agencyA = accountPart(a.agency), agencyB = accountPart(b.agency)
  if ((bankA && bankB && bankA !== bankB) || (agencyA && agencyB && agencyA !== agencyB)) return "none"
  return bankA && bankB && agencyA && agencyB ? "same" : "possible"
}
export function cents(value: string) { const n = Number(value.replace(/\./g, "").replace(",", ".")); if (!Number.isFinite(n)) throw new Error("Valor inválido"); return Math.round(n * 100) }
export function monthDate(month: string, day: number) { const [y, m] = month.split("-").map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${month}-${String(Math.min(day, last)).padStart(2, "0")}` }
export function addMonths(value: string, n: number) { const [y, m, d] = value.split("-").map(Number); const next = new Date(Date.UTC(y, m - 1 + n, 1)); return monthDate(next.toISOString().slice(0, 7), d) }
// A baixa usa o valor real do banco; o ajuste justificado afeta apenas a quitacao do titulo.
export function balance(state: FinanceState, bill: Bill) { return bill.amount - state.payments.filter(p => p.billId === bill.id && !p.reversed).reduce((a, p) => a + p.amount + (p.settlementAdjustment || 0), 0) }
export function accountBalance(state: FinanceState, accountId: string) { const account = state.accounts.find(a => a.id === accountId); return (account?.openingBalance ?? 0) + state.payments.filter(p => p.accountId === accountId && !p.reversed).reduce((sum, p) => sum + (state.bills.find(b => b.id === p.billId)?.type === "receber" ? p.amount : -p.amount), 0) }
export function saleTotal(sale: Pick<Sale, "lines" | "discount">) { const total = sale.lines.reduce((sum, l) => { const gross = Math.round(l.quantity * l.unitPrice); if (l.discount > gross) throw new Error("Desconto do item maior que seu valor"); return sum + gross - l.discount }, 0) - sale.discount; if (total <= 0) throw new Error("O total da venda deve ser maior que zero"); return money.parse(total) }
export function emptyState(name: string, document = ""): FinanceState { return { company: companySchema.parse({ name, document }), contacts: [], items: [], categories: [{ id: "servicos", name: "Prestação de serviços", type: "receber", parentId: "" }, { id: "despesas", name: "Despesas administrativas", type: "pagar", parentId: "" }], centers: [], vendors: [], accounts: [], bills: [], payments: [], sales: [], recurrences: [], bankEntries: [], importedInvoices: [], invoiceDrafts: [], fiscal: fiscalSchema.parse({}) } }

function exists<T extends { id: string }>(rows: T[], value: string, label: string) { if (value && !rows.some(r => r.id === value)) throw new Error(`${label} não encontrado nesta empresa`) }
function checkBill(state: FinanceState, bill: Bill) { exists(state.contacts, bill.contactId, "Cliente/fornecedor"); exists(state.categories, bill.categoryId, "Categoria"); exists(state.centers, bill.centerId, "Centro de custo"); const category = state.categories.find(c => c.id === bill.categoryId); if (category && category.type !== bill.type) throw new Error("Categoria incompatível com o lançamento") }
function pay(state: FinanceState, value: unknown, allowAdjustment = false) { const payment = paymentSchema.parse(value); if (payment.reversed || state.payments.some(p => p.id === payment.id)) throw new Error("Pagamento inválido ou já registrado"); const bill = state.bills.find(b => b.id === payment.billId); const account = state.accounts.find(a => a.id === payment.accountId && a.active); if (!bill || !account) throw new Error("Conta financeira ou lançamento não encontrado"); if (payment.paidAt < account.openingDate) throw new Error("A baixa não pode ser anterior ao saldo inicial da conta"); if (payment.settlementAdjustment && (!allowAdjustment || payment.adjustmentReason.length < 3)) throw new Error("Justifique o ajuste da diferença na conciliação"); if (payment.amount + payment.settlementAdjustment <= 0) throw new Error("Valor líquido da baixa inválido"); if (payment.amount + payment.settlementAdjustment > balance(state, bill)) throw new Error("A baixa excede o saldo em aberto"); state.payments.push(payment); return payment }

const documentKey = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "")
function invoiceReceivable(state: FinanceState, doc: ImportedInvoice, dueAt?: string, amount?: number, existingBillId?: string) {
  if (documentKey(doc.issuer.document) !== documentKey(state.company.document) || doc.environment !== "producao") throw new Error("Apenas notas de emissão própria em produção podem gerar contas a receber")
  if (state.bills.some(b => b.invoiceId === doc.id)) throw new Error("Esta nota já possui conta a receber vinculada")
  if (existingBillId) {
    const bill = state.bills.find(b => b.id === existingBillId && b.type === "receber" && !b.invoiceId)
    if (!bill) throw new Error("Conta a receber não encontrada ou já vinculada a outra nota")
    const contact = state.contacts.find(c => c.id === bill.contactId)
    if (contact?.document && doc.recipient.document && documentKey(contact.document) !== documentKey(doc.recipient.document)) throw new Error("O cliente do lançamento não corresponde ao tomador da nota")
    bill.invoiceId = doc.id
    return
  }
  if (!dueAt) throw new Error("Informe o vencimento da nova conta a receber")
  const value = money.refine(v => v > 0, "A nota não possui valor líquido a receber").parse(amount ?? doc.netAmount ?? doc.amount)
  const recipient = doc.recipient
  let contact = recipient.document ? state.contacts.find(c => documentKey(c.document) === documentKey(recipient.document)) : undefined
  if (!contact && recipient.document && recipient.name.length >= 2) {
    contact = contactSchema.parse({ id: uid(), name: recipient.name, document: recipient.document, email: recipient.email, phone: recipient.phone, address: [recipient.address, recipient.city, recipient.state, recipient.postalCode].filter(Boolean).join(" / ").slice(0, 500), type: "cliente" })
    state.contacts.push(contact)
  } else if (contact?.type === "fornecedor") contact.type = "ambos"
  const number = doc.number.replace(/^0+(?=.)/, "")
  const sameManual = state.bills.find(b => b.type === "receber" && !b.invoiceId && b.contactId === (contact?.id ?? "") && b.amount === value && b.document.toUpperCase().replace(/^NFS?-?E[\s:#-]*/, "").replace(/^0+(?=.)/, "") === number)
  if (sameManual) throw new Error(`Já existe um recebível com o número e valor desta nota. Use a opção de vincular o lançamento existente.`)
  state.bills.push(billSchema.parse({ id: uid(), invoiceId: doc.id, type: "receber", contactId: contact?.id ?? "", description: `${doc.kind === "nfse" ? "NFS-e" : "NF-e"} ${doc.number} · ${doc.recipient.name || doc.description || "Serviços / operação"}`.slice(0, 500), document: `${doc.kind === "nfse" ? "NFS-e" : "NF-e"} ${doc.number}`, issuedAt: doc.issuedAt, dueAt: date.parse(dueAt), amount: value, method: "" }))
}

export function applyCommand(source: FinanceState, command: Command): FinanceState {
  const s: FinanceState = stateSchema.parse(structuredClone(source))
  if (command.type === "company") s.company = companySchema.parse(command.value)
  else if (command.type === "fiscal") s.fiscal = fiscalSchema.parse(command.value)
  else if (command.type === "save") {
    const schemas = { contacts: contactSchema, items: itemSchema, vendors: vendorSchema, categories: categorySchema, centers: centerSchema, accounts: accountSchema }
    const key = command.collection as keyof typeof schemas
    if (!schemas[key]) throw new Error("Cadastro inválido")
    const value = schemas[key].parse(command.value)
    if (key === "accounts") {
      const account = accountSchema.parse(value)
      if (account.type === "banco" && s.accounts.some(a => a.id !== account.id && a.type === "banco" && matchBankAccount(a, account) !== "none")) throw new Error("Já existe uma conta com esses dados bancários. Selecione a conta cadastrada ou complete banco/agência para diferenciá-la.")
    }
    if (key === "accounts" && s.payments.some(p => p.accountId === value.id)) { const before = s.accounts.find(a => a.id === value.id)!; const after = accountSchema.parse(value); if (before.openingBalance !== after.openingBalance || before.openingDate !== after.openingDate) throw new Error("O saldo inicial de uma conta movimentada não pode ser alterado") }
    if (key === "categories") { const c = categorySchema.parse(value); exists(s.categories, c.parentId, "Categoria superior"); if (c.parentId === c.id) throw new Error("Categoria não pode ser sua própria superior"); let parent = s.categories.find(p => p.id === c.parentId); const visited = new Set([c.id]); while (parent) { if (visited.has(parent.id)) throw new Error("Hierarquia de categorias inválida"); visited.add(parent.id); if (parent.type !== c.type) throw new Error("Subcategoria deve ter o mesmo tipo da superior"); parent = s.categories.find(p => p.id === parent!.parentId) }; if (s.bills.some(b => b.categoryId === c.id && b.type !== c.type)) throw new Error("Categoria já utilizada em outro tipo de lançamento") }
    const rows = s[key] as { id: string }[]; const index = rows.findIndex(r => r.id === value.id); if (index < 0) rows.push(value); else rows[index] = value
  } else if (command.type === "delete") {
    const allowed = ["contacts", "items", "vendors", "categories", "centers", "accounts", "recurrences", "bills", "sales"] as const
    const key = command.collection as typeof allowed[number]
    if (!allowed.includes(key)) throw new Error("Cadastro inválido")
    const target = id.parse(command.id)
    const references = { contacts: [...s.bills.map(b => b.contactId), ...s.sales.map(b => b.contactId), ...s.recurrences.map(b => b.contactId)], items: s.sales.flatMap(b => b.lines.map(l => l.itemId)), vendors: s.sales.map(b => b.vendorId), categories: [...s.bills.map(b => b.categoryId), ...s.recurrences.map(b => b.categoryId), ...s.categories.map(b => b.parentId)], centers: [...s.bills.map(b => b.centerId), ...s.recurrences.map(b => b.centerId)], accounts: [...s.payments.map(p => p.accountId), ...s.bankEntries.map(b => b.accountId)], recurrences: [], bills: s.payments.map(p => p.billId), sales: s.bills.map(b => b.saleId) }
    if ((references[key] as string[]).includes(target)) throw new Error("Este registro possui movimentações vinculadas e não pode ser excluído")
    if (key === "bills" && s.bills.find(b => b.id === target)?.saleId) throw new Error("Lançamento vinculado a venda não pode ser excluído individualmente")
    ;(s[key] as { id: string }[]) = s[key].filter(r => r.id !== target)
  } else if (command.type === "bill") {
    const input = z.object({ bill: billSchema, count: z.number().int().min(1).max(60).default(1) }).parse(command.value)
    checkBill(s, input.bill)
    if (input.bill.saleId || input.bill.recurrenceKey) throw new Error("Vínculo de origem inválido")
    const old = s.bills.find(b => b.id === input.bill.id)
    if (input.bill.invoiceId !== old?.invoiceId) throw new Error("Use a opção de gerar ou vincular o recebível no histórico da nota")
    if (old) { if (input.count !== 1 || old.saleId || s.payments.some(p => p.billId === old.id)) throw new Error("Lançamento com venda ou baixas não pode ser alterado"); s.bills = s.bills.map(b => b.id === old.id ? input.bill : b) }
    else for (let i = 0; i < input.count; i++) s.bills.push({ ...input.bill, id: i === 0 ? input.bill.id : uid(), dueAt: addMonths(input.bill.dueAt, i), description: input.count > 1 ? `${input.bill.description} (${i + 1}/${input.count})` : input.bill.description })
  } else if (command.type === "pay") pay(s, command.value)
  else if (command.type === "reverse") { const p = s.payments.find(p => p.id === command.id); if (!p || p.reversed) throw new Error("Baixa não encontrada ou já estornada"); p.reversed = true; s.bankEntries.forEach(e => { if (e.paymentId === p.id) e.paymentId = "" }) }
  else if (command.type === "whatsapp-draft-sale") {
    const input = z.object({ draftId: id, contactId: id, itemId: id }).parse(command.value)
    const draft = s.invoiceDrafts.find(d => d.id === input.draftId)
    if (!draft || draft.saleId) throw new Error("Rascunho inexistente ou já preparado")
    const contact = s.contacts.find(c => c.id === input.contactId && c.active && c.type !== "fornecedor")
    if (!contact || documentKey(contact.document) !== documentKey(draft.recipientDocument)) throw new Error("Selecione o tomador correspondente ao CPF/CNPJ do rascunho")
    if (!s.items.some(i => i.id === input.itemId && i.active && i.kind === "servico")) throw new Error("Selecione um serviço ativo desta empresa")
    const sale = saleSchema.parse({ id: uid(), contactId: contact.id, kind: "servico", date: today(), competence: draft.competence, dueAt: draft.dueAt, installments: 1, method: "", notes: `Pedido WhatsApp ${draft.id}`, lines: [{ itemId: input.itemId, description: draft.description, quantity: 1, unitPrice: draft.amountCents }], status: "rascunho", total: draft.amountCents })
    s.sales.push(sale); draft.saleId = sale.id
  } else if (command.type === "sale") {
    const sale = saleSchema.parse(command.value); const old = s.sales.find(a => a.id === sale.id)
    if (old?.status === "confirmada") throw new Error("Venda confirmada não pode ser alterada")
    exists(s.contacts, sale.contactId, "Cliente"); exists(s.vendors, sale.vendorId, "Vendedor")
    sale.lines.forEach(l => { const item = s.items.find(i => i.id === l.itemId && i.kind === sale.kind && i.active); if (!item) throw new Error("Item inválido para esta venda") })
    sale.total = saleTotal(sale)
    if (sale.total < sale.installments) throw new Error("O valor da venda é insuficiente para o número de parcelas")
    s.sales = s.sales.filter(a => a.id !== sale.id); s.sales.push(sale)
    if (sale.status === "confirmada") { for (let i = 0; i < sale.installments; i++) { const amount = Math.floor(sale.total / sale.installments) + (i < sale.total % sale.installments ? 1 : 0); s.bills.push({ id: uid(), type: "receber", contactId: sale.contactId, description: `${sale.lines.map(l => l.description).join(", ").slice(0, 400)}${sale.installments > 1 ? ` (${i + 1}/${sale.installments})` : ""}`, document: `VEN-${sale.id.slice(0, 8)}`, issuedAt: sale.date, dueAt: addMonths(sale.dueAt, i), amount, categoryId: "", centerId: "", method: sale.method, saleId: sale.id, recurrenceKey: "" }) } }
  } else if (command.type === "recurrence") {
    const value = recurrenceSchema.parse(command.value); checkBill(s, { ...value, document: "", issuedAt: value.startAt, dueAt: value.startAt, method: "PIX", saleId: "", recurrenceKey: "" }); s.recurrences = s.recurrences.filter(r => r.id !== value.id); s.recurrences.push(value)
  } else if (command.type === "generate") {
    const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).parse(command.month)
    for (const r of s.recurrences.filter(r => r.active)) { const dueAt = monthDate(month, r.day); const key = `${r.id}:${month}`; if (dueAt < r.startAt || (r.endAt && dueAt > r.endAt) || s.bills.some(b => b.recurrenceKey === key)) continue; s.bills.push({ id: uid(), type: r.type, contactId: r.contactId, description: r.description, amount: r.amount, categoryId: r.categoryId, centerId: r.centerId, issuedAt: `${month}-01`, dueAt, document: "", method: "PIX", saleId: "", recurrenceKey: key }) }
  } else if (command.type === "import-bank") {
    const entries = z.array(bankEntrySchema).min(1).max(2000).parse(command.value)
    for (const e of entries) {
      if (e.paymentId) throw new Error("Importação não pode conter conciliação")
      if (e.archivedAt) throw new Error("Importação não pode conter arquivamento")
      if (!s.accounts.some(a => a.id === e.accountId && a.active)) throw new Error("Conta financeira não encontrada ou inativa")
      const before = s.bankEntries.find(old => old.externalId === e.externalId && old.accountId === e.accountId)
      if (before && (before.date !== e.date || before.amount !== e.amount || before.description !== e.description)) throw new Error("Identificador bancário repetido com dados diferentes. Revise o extrato.")
      if (!before) s.bankEntries.push(e)
    }
  } else if (command.type === "import-invoices") {
    const { documents: docs, importContacts, receivables } = z.object({ documents: z.array(importedInvoiceSchema).min(1).max(50), importContacts: z.boolean().default(false), receivables: z.object({ dueAt: date.optional(), dates: z.record(id, date).optional() }).optional() }).parse(command.value)
    const document = s.company.document.replace(/[^a-z0-9]/gi, "").toUpperCase()
    if (!document) throw new Error("Preencha o CPF/CNPJ da empresa antes de importar notas")
    for (const doc of docs) {
      if (![doc.issuer.document, doc.recipient.document].some(d => d.replace(/[^a-z0-9]/gi, "").toUpperCase() === document)) throw new Error("O XML não pertence à empresa selecionada")
      const existing = s.importedInvoices.find(old => old.externalKey === doc.externalKey)
      if (!existing) s.importedInvoices.push(doc)
      if (importContacts) {
        const issued = doc.issuer.document.replace(/[^a-z0-9]/gi, "").toUpperCase() === document
        const party = issued ? doc.recipient : doc.issuer
        const key = party.document.replace(/[^a-z0-9]/gi, "").toUpperCase()
        if (key && party.name.length >= 2 && key !== document) {
          const type = issued ? "cliente" : "fornecedor"
          const before = s.contacts.find(c => c.document.replace(/[^a-z0-9]/gi, "").toUpperCase() === key)
          const address = [party.address, party.city, party.state, party.postalCode].filter(Boolean).join(" / ").slice(0, 500)
          if (before) {
            before.name ||= party.name; before.email ||= party.email; before.phone ||= party.phone; before.address ||= address
            if (before.type !== type) before.type = "ambos"
          } else s.contacts.push(contactSchema.parse({ id: uid(), name: party.name, document: key, email: party.email, phone: party.phone, address, type }))
        }
      }
      const saved = existing ?? doc
      if (receivables && saved.environment === "producao" && documentKey(saved.issuer.document) === document && !s.bills.some(b => b.invoiceId === saved.id) && (saved.netAmount ?? saved.amount) > 0) invoiceReceivable(s, saved, receivables.dates?.[doc.id] ?? receivables.dueAt)
    }
  } else if (command.type === "invoice-receivable") {
    const v = z.object({ invoiceId: id, dueAt: date.optional(), amount: money.refine(v => v > 0).optional(), existingBillId: id.optional() }).parse(command.value)
    const doc = s.importedInvoices.find(d => d.id === v.invoiceId)
    if (!doc) throw new Error("Nota não encontrada nesta empresa")
    invoiceReceivable(s, doc, v.dueAt, v.amount, v.existingBillId)
  } else if (command.type === "archive-bank" || command.type === "restore-bank") {
    const entry = s.bankEntries.find(e => e.id === command.id)
    if (!entry || entry.paymentId) throw new Error("Somente movimentos pendentes podem ser arquivados ou restaurados")
    entry.archivedAt = command.type === "archive-bank" ? new Date().toISOString() : ""
  } else if (command.type === "reconcile-new") {
    const v = z.object({ entryId: id, description: text.min(2), contactId: optional, categoryId: optional, centerId: optional, document: optional }).parse(command.value)
    const entry = s.bankEntries.find(e => e.id === v.entryId)
    if (!entry || entry.paymentId || entry.archivedAt) throw new Error("Movimento indisponível para conciliar")
    const bill = billSchema.parse({ id: uid(), type: entry.amount > 0 ? "receber" : "pagar", description: v.description, contactId: v.contactId, categoryId: v.categoryId, centerId: v.centerId, document: v.document, amount: Math.abs(entry.amount), issuedAt: entry.date, dueAt: entry.date, method: "Extrato bancário" })
    checkBill(s, bill); s.bills.push(bill)
    entry.paymentId = pay(s, { id: uid(), billId: bill.id, accountId: entry.accountId, amount: Math.abs(entry.amount), paidAt: entry.date }).id
  } else if (command.type === "reconcile-batch") {
    const items = z.array(z.object({ entryId: id, billId: id, paymentId: optional })).min(1).max(50).parse(command.value)
    if (new Set(items.map(i => i.entryId)).size !== items.length || new Set(items.map(i => i.billId)).size !== items.length) throw new Error("Cada movimento e lançamento deve aparecer uma única vez no lote")
    return items.reduce((next, item) => {
      const entry = next.bankEntries.find(e => e.id === item.entryId), bill = next.bills.find(b => b.id === item.billId)
      if (!entry || !bill || entry.paymentId || entry.archivedAt || (!item.paymentId && balance(next, bill) !== Math.abs(entry.amount))) throw new Error("O lote aceita apenas pares de valores iguais ainda disponíveis. Revise a seleção")
      if (item.paymentId && !next.payments.some(p => p.id === item.paymentId && p.billId === item.billId)) throw new Error("Baixa incompatível com o lançamento selecionado")
      return applyCommand(next, { type: item.paymentId ? "reconcile-existing" : "reconcile", value: item })
    }, s)
  } else if (command.type === "unreconcile") {
    const entry = s.bankEntries.find(e => e.id === command.id)
    if (!entry?.paymentId) throw new Error("Movimento não conciliado")
    entry.paymentId = ""
  } else if (command.type === "reconcile-existing") {
    const v = z.object({ entryId: id, paymentId: id }).parse(command.value)
    const e = s.bankEntries.find(e => e.id === v.entryId), p = s.payments.find(p => p.id === v.paymentId && !p.reversed)
    const b = s.bills.find(b => b.id === p?.billId)
    if (!e || e.archivedAt || e.paymentId || !p || !b || p.accountId !== e.accountId || p.paidAt !== e.date || p.amount !== Math.abs(e.amount) || (e.amount > 0) !== (b.type === "receber") || s.bankEntries.some(e => e.paymentId === p.id)) throw new Error("A baixa existente não corresponde a este movimento ou já foi conciliada")
    e.paymentId = p.id
  } else if (command.type === "reconcile") {
    const v = z.object({ entryId: id, billId: id, differenceMode: z.enum(["partial", "settle"]).default("partial"), adjustmentReason: optional }).parse(command.value); const e = s.bankEntries.find(e => e.id === v.entryId); const b = s.bills.find(b => b.id === v.billId)
    if (!e || !b || e.archivedAt || e.paymentId) throw new Error("Movimento indisponível para conciliar"); if ((e.amount > 0) !== (b.type === "receber")) throw new Error("Tipo do movimento incompatível")
    const remaining = balance(s, b); if (remaining <= 0) throw new Error("Lançamento já quitado");
    const adjustment = v.differenceMode === "settle" ? remaining - Math.abs(e.amount) : 0;
    if (adjustment && v.adjustmentReason.length < 3) throw new Error("Justifique o ajuste da diferença na conciliação");
    e.paymentId = pay(s, { id: uid(), billId: b.id, accountId: e.accountId, amount: Math.abs(e.amount), paidAt: e.date, reversed: false, settlementAdjustment: adjustment, adjustmentReason: adjustment ? v.adjustmentReason : "" }, true).id
  } else throw new Error("Operação não reconhecida")
  return stateSchema.parse(s)
}

export function demoState(): FinanceState {
  const s = emptyState("Aurora Serviços · empresa de exemplo", "")
  const d = today(), month = d.slice(0, 7)
  s.contacts = [{ id: "c1", name: "Estúdio Horizonte", document: "", email: "", phone: "", address: "", postalCode: "", municipalCode: "", street: "", number: "", district: "", complement: "", type: "cliente", active: true }, { id: "c2", name: "Oficina do Bairro", document: "", email: "", phone: "", address: "", postalCode: "", municipalCode: "", street: "", number: "", district: "", complement: "", type: "ambos", active: true }, { id: "c3", name: "Nuvem Tecnologia", document: "", email: "", phone: "", address: "", postalCode: "", municipalCode: "", street: "", number: "", district: "", complement: "", type: "fornecedor", active: true }]
  s.accounts = [accountSchema.parse({ id: "a1", name: "Conta principal", type: "banco", openingBalance: 1245000, openingDate: `${month}-01` }), accountSchema.parse({ id: "a2", name: "Caixa", type: "caixa", openingBalance: 35000, openingDate: `${month}-01` })]
  s.items = [itemSchema.parse({ id: "s1", kind: "servico", name: "Consultoria administrativa", code: "SRV-001", unit: "H", price: 25000, cost: 8000 }), itemSchema.parse({ id: "s2", kind: "servico", name: "Assessoria mensal", code: "SRV-002", price: 180000 })]
  const examples = [{ description: "Assessoria administrativa", type: "receber", contactId: "c1", amount: 180000, day: 10 }, { description: "Consultoria de processos", type: "receber", contactId: "c2", amount: 275000, day: 27 }, { description: "Mensalidade de software", type: "pagar", contactId: "c3", amount: 24900, day: 25 }, { description: "Locação do escritório", type: "pagar", contactId: "", amount: 120000, day: 5 }]
  s.bills = examples.map((b, i) => billSchema.parse({ ...b, id: `b${i}`, issuedAt: `${month}-01`, dueAt: monthDate(month, b.day), categoryId: b.type === "receber" ? "servicos" : "despesas" }))
  s.payments = [{ id: "p1", billId: "b0", accountId: "a1", amount: 180000, paidAt: monthDate(month, 10), reversed: false, settlementAdjustment: 0, adjustmentReason: "" }]
  return s
}
