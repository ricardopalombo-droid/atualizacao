import type { Metadata } from "next"
import "./financeiro.css"
export const metadata: Metadata = { title: "PalSys Financeiro", description: "Notas de serviço, contas a pagar e receber em uma só rotina.", robots: { index: false, follow: false } }
export default function FinanceLayout({ children }: { children: React.ReactNode }) { return children }
