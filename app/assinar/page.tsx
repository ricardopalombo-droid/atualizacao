"use client"

import { useState } from "react"
import Link from "next/link"
import Image from "next/image"
import { PRODUTOS, type ProdutoSite } from "@/lib/produtos"

const resumoPrivacidadeProduto =
  "Processamento local sempre que aplicável, sem armazenamento dos arquivos em servidores da PalSys."

type ProdutoAssinavel = {
  nome: string
  preco: number
  ref: string
}

export default function PalSysAssinaturaPage() {
  const [activeProduct, setActiveProduct] = useState<string | null>(null)
  const [nome, setNome] = useState("")
  const [email, setEmail] = useState("")
  // Para reativar os vídeos na página de assinatura no futuro:
  const [videoAberto, setVideoAberto] = useState<string | null>(null)

  function getVideoId(ref: string) {
    if (ref === "whats-001") return "lFXViQerYxQ"
    if (ref === "email-001") return "xAvIlFxByP8"
    if (ref === "central-documentos-001") return "McAZDftTzmM"
    if (ref === "buscador-xml-001") return "LCkGH_FFKvc"
    if (ref === "dre-001") return "EJy_oIlakBw"
    if (ref === "fgts-001") return "ZSXg0CbXK_A"
    if (ref === "conversor-ponto-001") return "OWP3Y7ZfnQE"
    if (ref === "dctfweb-integra-001") return "IkpKPZHazCk"
    if (ref === "pdf-monitor-001") return "PwCItzETcg4"
    if (ref === "consolida-impostos-001") return "fyY15r9nod0"
    if (ref === "consolidador-folhas-001") return "y0h8iqL7kFo"
    return null
  }

  const produtosAssinatura = PRODUTOS.filter(
    (produto): produto is ProdutoSite & { preco: number } =>
      produto.preco !== null &&
      !["dre-001", "extratos-001", "auditor-integrado-credits", "funcionarios-001"].includes(produto.ref),
  )
  // Para voltar a mostrar esses produtos em assinar, remova os refs acima:
  // "dre-001", "extratos-001", "auditor-integrado-credits", "funcionarios-001"

  async function assinarProduto(produto: ProdutoAssinavel) {
    try {
      const nomeLimpo = nome.trim()
      const emailLimpo = email.trim()

      if (!nomeLimpo) {
        alert("Informe seu nome.")
        return
      }

      if (!emailLimpo) {
        alert("Informe seu e-mail.")
        return
      }

      setActiveProduct(produto.ref)

      const response = await fetch("/api/mercadopago/create-subscription", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          nome: nomeLimpo,
          reason: produto.nome,
          price: produto.preco,
          email: emailLimpo,
          externalReference: produto.ref,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        alert(`Erro ao criar assinatura: ${JSON.stringify(data)}`)
        setActiveProduct(null)
        return
      }

      const url = data.init_point || data.sandbox_init_point

      if (!url) {
        alert("Não veio URL do Mercado Pago")
        setActiveProduct(null)
        return
      }

      window.location.href = url
    } catch (error) {
      alert("Erro ao iniciar assinatura")
      setActiveProduct(null)
    }
  }

  return (
    <div className="min-h-screen bg-white text-slate-800">
      <header className="sticky top-0 z-40 border-b bg-white/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center">
            <Image
              src="/logo-palsys.png"
              alt="PalSys"
              width={170}
              height={48}
              priority
            />
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <Link href="/" className="hover:text-yellow-600 transition">
              Início
            </Link>
            <Link href="/assinar" className="hover:text-yellow-600 transition">
              Assinar / Créditos
            </Link>
            <a
              href="mailto:ricardopalombo@bol.com.br"
              className="hover:text-yellow-600 transition"
            >
              E-mail
            </a>
            <a
              href="https://wa.me/5512997952482"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-yellow-600 transition"
            >
              WhatsApp
            </a>
            <Link href="/privacidade-dos-sistemas" className="hover:text-yellow-600 transition">
              Privacidade
            </Link>
          </nav>
        </div>
      </header>

      <div className="max-w-6xl mx-auto py-10 px-6">
        <div className="max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold mb-2">
            Assinaturas PalSys
          </h1>
          <p className="text-slate-600 mb-8">
            Preencha seus dados abaixo e escolha o produto que deseja assinar.
          </p>
        </div>

        <Link
          href="/creditos-auditor"
          className="mb-10 flex flex-col gap-4 rounded-3xl border-2 border-yellow-300 bg-gradient-to-r from-yellow-50 to-blue-50 p-6 shadow-lg shadow-yellow-100 transition hover:-translate-y-0.5 hover:shadow-xl sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <span className="inline-flex rounded-full bg-yellow-400 px-3 py-1 text-xs font-black uppercase tracking-wider text-slate-950">Novo</span>
            <h2 className="mt-3 text-2xl font-black text-slate-950">PalSys Auditor Integrado por créditos</h2>
            <p className="mt-2 leading-7 text-slate-600">R$ 5 por empresa/competência. Reprocessamentos já liberados não consomem novamente.</p>
          </div>
          <span className="shrink-0 rounded-xl bg-blue-700 px-6 py-3 text-center font-black text-white">Comprar créditos →</span>
        </Link>

        <div className="mb-10 rounded-2xl border border-slate-200 bg-slate-50 p-6 shadow-sm">
          <h2 className="text-xl font-bold text-slate-900">Seus dados</h2>
          <p className="mt-2 text-slate-600">
            Esses dados serão usados na assinatura e no envio da sua licença.
          </p>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div>
              <label
                htmlFor="nome"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                Nome completo
              </label>
              <input
                id="nome"
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Digite seu nome"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 outline-none transition focus:border-yellow-400 focus:ring-2 focus:ring-yellow-200"
              />
            </div>

            <div>
              <label
                htmlFor="email"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                E-mail
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Digite seu e-mail"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 outline-none transition focus:border-yellow-400 focus:ring-2 focus:ring-yellow-200"
              />
            </div>
          </div>
        </div>

        <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm leading-6 text-amber-900">
          Os valores informados são por licença mensal. Cada licença é
          destinada ao uso de 1 usuário.
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {produtosAssinatura.map((produto) => {
            const Icone = produto.icone
            const carregando = activeProduct === produto.ref
            const indisponivel = produto.status === "em_breve"
            const videoId = getVideoId(produto.ref)

            return (
              <div
                key={produto.ref}
                className="border border-slate-200 rounded-2xl p-6 shadow-sm bg-white transition hover:-translate-y-1 hover:shadow-md"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                    <Icone size={24} />
                  </div>

                  {indisponivel && (
                    <span className="inline-flex items-center rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">
                      Em breve
                    </span>
                  )}
                </div>

                <h2 className="mt-4 text-xl font-semibold leading-7">
                  {produto.nome}
                </h2>

                <p className="mt-3 text-slate-600 leading-7">
                  {produto.descricao}
                </p>

                <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-6 text-blue-900">
                  {resumoPrivacidadeProduto}
                </div>

                {videoId && (
                  <button
                    onClick={() => setVideoAberto(videoId)}
                    className="mt-4 w-full rounded-xl border border-slate-300 py-2 font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    ▶ Ver demonstração
                  </button>
                )}

                <p className="mt-5 text-orange-500 font-bold text-lg">
                  R$ {produto.preco.toFixed(2).replace(".", ",")}/mês
                </p>

                {indisponivel ? (
                  <>
                    <button
                      disabled
                      className="mt-5 w-full rounded-xl py-3 font-bold bg-slate-300 text-slate-600 cursor-not-allowed"
                    >
                      Em breve
                    </button>

                    <div className="mt-3 text-sm text-slate-500">
                      Este produto ainda não está liberado para assinatura.
                    </div>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() =>
                        assinarProduto({
                          nome: produto.nome,
                          preco: produto.preco,
                          ref: produto.ref,
                        })
                      }
                      disabled={!!activeProduct}
                      className="mt-5 w-full bg-yellow-400 rounded-xl py-3 font-bold hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      {carregando
                        ? "Iniciando assinatura..."
                        : "Assinar com Mercado Pago"}
                    </button>

                    {carregando && (
                      <div className="mt-3 text-green-600 text-sm">
                        Aguarde, você será redirecionado...
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>

        <div className="mt-12 rounded-2xl border bg-slate-50 p-6">
          <h2 className="text-xl font-bold">Contato</h2>

          <div className="mt-4 space-y-2 text-slate-700">
            <p>
              <span className="font-semibold">E-mail:</span>{" "}
              <a
                href="mailto:ricardopalombo@bol.com.br"
                className="hover:text-yellow-600"
              >
                ricardopalombo@bol.com.br
              </a>
            </p>

            <p>
              <span className="font-semibold">WhatsApp:</span>{" "}
              <a
                href="https://wa.me/5512997952482"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-yellow-600"
              >
                +55 12 99795-2482
              </a>
            </p>

            <p>
              <span className="font-semibold">Privacidade:</span>{" "}
              <Link href="/privacidade-dos-sistemas" className="hover:text-yellow-600">
                Como os arquivos e dados são tratados
              </Link>
            </p>
          </div>
        </div>
      </div>

      <a
        href="https://wa.me/5512997952482"
        target="_blank"
        rel="noopener noreferrer"
        className="fixed bottom-6 right-6 bg-green-500 text-white px-5 py-4 rounded-full shadow-lg hover:brightness-95"
      >
        WhatsApp
      </a>

      {videoAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
          <div className="relative w-full max-w-4xl overflow-hidden rounded-2xl bg-black shadow-2xl">
            <button
              onClick={() => setVideoAberto(null)}
              className="absolute right-3 top-2 z-10 text-3xl font-bold text-white hover:opacity-80"
            >
              ×
            </button>

            <div className="aspect-video">
              <iframe
                src={`https://www.youtube.com/embed/${videoAberto}`}
                title="Demonstração do produto"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
