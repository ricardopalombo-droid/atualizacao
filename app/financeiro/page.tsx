import Link from "next/link"
import { getCurrentSession } from "@/lib/auth-session"
import { LoginForm } from "@/components/login-form"
import { FinanceWorkspace } from "@/components/financeiro/workspace"
import { redirect } from "next/navigation"
export const dynamic = "force-dynamic"
export default async function FinancePage() {
  const session = await getCurrentSession({ allowFinanceOnly: true })
  if (session?.role === "palsys_admin") redirect("/painel/assinantes")
  if (!session) return <main className="pf-login"><section><Link href="/"><img src="/logo-palsys.png" alt="PalSys" width="170" /></Link><h1>Seu financeiro.<br />No mesmo ritmo<br />da sua empresa.</h1><p>Organize recebimentos, acompanhe despesas e prepare suas notas de serviço em um só lugar.</p><Link className="pf-demo-link" href="/financeiro/demonstracao">Conhecer a demonstração</Link><small>A demonstração utiliza dados fictícios, separados da sua empresa.</small></section><LoginForm redirectTo="/financeiro" /></main>
  if (session.role === "event_user") return <main className="pf-login"><section><h1>Financeiro PalSys</h1><p>Este acesso está vinculado ao Criador de Eventos. Solicite à PalSys a habilitação do perfil empresarial.</p><Link href="/painel">Voltar ao painel</Link><Link href="/financeiro/demonstracao">Conhecer a demonstração</Link></section></main>
  if (!session.modules?.financeiro) return <main className="pf-login"><section><h1>Módulo não habilitado</h1><p>O Financeiro não está liberado para sua assinatura. Entre em contato com a PalSys.</p><Link href="/painel">Voltar ao painel</Link></section></main>
  return <FinanceWorkspace displayName={session.displayName} financeOnly={!!session.financeOnly} />
}
