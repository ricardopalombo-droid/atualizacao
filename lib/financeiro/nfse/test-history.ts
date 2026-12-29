import { NfseError } from "./types"

export type TestAttempt = { id: string; status: string; updated_at: string; summary: Record<string, unknown> }
export function planTestHistory(attempts: TestAttempt[], mode: "archive" | "restore", actor: string, now = new Date().toISOString()) {
  if (mode === "archive" && attempts.some(a => ["preparing", "submitting", "unknown"].includes(a.status))) throw new NfseError("Há uma DPS em processamento ou com resultado pendente. Consulte o resultado antes de limpar os testes.", 409)
  return attempts.map(a => {
    const summary = { ...a.summary }
    if (mode === "archive") { summary.archivedAt = now; summary.archivedBy = actor }
    else { delete summary.archivedAt; delete summary.archivedBy }
    return { id: a.id, previousStatus: a.status, previousUpdatedAt: a.updated_at, summary, status: mode === "archive" && a.status === "prepared" ? "superseded" : a.status }
  })
}
