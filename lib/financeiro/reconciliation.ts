import type { FinanceState } from "./model"

export function reconciliationCandidates(state: FinanceState, entry: FinanceState["bankEntries"][number], tolerance = 1000) {
  const amount = Math.abs(entry.amount), type = entry.amount > 0 ? "receber" : "pagar"
  const linked = new Set(state.bankEntries.filter(e => e.paymentId).map(e => e.paymentId))
  const settled = new Map<string, number>(), eligible = new Map<string, FinanceState["payments"]>()
  for (const payment of state.payments) {
    if (payment.reversed) continue
    settled.set(payment.billId, (settled.get(payment.billId) || 0) + payment.amount + (payment.settlementAdjustment || 0))
    if (!linked.has(payment.id) && payment.accountId === entry.accountId && payment.paidAt === entry.date && payment.amount === amount) eligible.set(payment.billId, [...(eligible.get(payment.billId) || []), payment])
  }
  const candidates = state.bills.filter(b => b.type === type).flatMap(bill => {
    const open = bill.amount - (settled.get(bill.id) || 0)
    const paid = eligible.get(bill.id) || []
    return [
      ...paid.map(p => ({ id: `payment:${p.id}`, bill, paymentId: p.id, amount: p.amount, difference: 0, match: "paid" as const, date: p.paidAt })),
      ...(open > 0 ? [{ id: `bill:${bill.id}`, bill, paymentId: "", amount: open, difference: open - amount, match: open === amount ? "exact" as const : Math.abs(open - amount) <= Math.max(0, tolerance) ? "near" as const : "other" as const, date: bill.dueAt }] : []),
    ]
  })
  const rank = { paid: 0, exact: 1, near: 2, other: 3 }
  return candidates.sort((a, b) => rank[a.match] - rank[b.match] || Math.abs(a.difference) - Math.abs(b.difference) || Math.abs(Date.parse(a.date) - Date.parse(entry.date)) - Math.abs(Date.parse(b.date) - Date.parse(entry.date)) || a.bill.id.localeCompare(b.bill.id))
}

export function unambiguousSuggestion(candidates: ReturnType<typeof reconciliationCandidates>) {
  const exact = candidates.filter(c => c.difference === 0)
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return undefined
  const near = candidates.filter(c => c.match === "near")
  return near.length === 1 ? near[0] : undefined
}
