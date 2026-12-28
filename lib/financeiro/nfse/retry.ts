type AttemptIdentity = { id: string; request_id: string; status: string }

// A fresh, explicit prepare request may replace a definitive rejection. Replay
// of the same request stays idempotent; uncertain/authorized attempts stay put.
export async function reserveFreshAttempt<T extends AttemptIdentity>(requestId: string, reserve: () => Promise<T>, supersedeRejected: (id: string) => Promise<void>): Promise<T> {
  const attempt = await reserve()
  if (attempt.status !== "rejected" || attempt.request_id === requestId) return attempt
  await supersedeRejected(attempt.id)
  return reserve()
}
