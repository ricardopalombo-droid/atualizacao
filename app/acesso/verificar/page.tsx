import { MfaForm } from "@/components/mfa-form"
export const metadata = { title: "Verificar acesso | PalSys", robots: { index: false, follow: false } }
export default function VerifyPage() {
  return <main className="min-h-screen bg-slate-50 px-6 py-10"><div className="mx-auto max-w-lg"><MfaForm /></div></main>
}
