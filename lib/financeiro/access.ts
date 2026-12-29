import type { AppSession } from "@/lib/auth-session"

export class FinanceError extends Error {
  status: number
  constructor(message: string, status = 400) { super(message); this.status = status }
}

export function financeTenantKey(session: AppSession) {
  if (session.role === "palsys_admin") throw new FinanceError("Seu acesso PalSys permite gerenciar assinantes, sem acessar os dados financeiros das empresas.", 403)
  if (!["subscriber_admin", "client_user"].includes(session.role) || !session.subscriberId) throw new FinanceError("Este perfil não possui acesso ao financeiro.", 403)
  if (session.role === "client_user" && !session.clientId) throw new FinanceError("Empresa não vinculada ao seu acesso.", 403)
  if (!session.modules?.financeiro) throw new FinanceError("O módulo Financeiro não está contratado para este acesso.", 403)
  return `subscriber:${session.subscriberId}`
}
