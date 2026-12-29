import Link from "next/link"
import { redirect } from "next/navigation"
import { BarChart3, Building2, ClipboardList, Database, ReceiptText, Shield, Sparkles, Users } from "lucide-react"
import { listEmployeeRecords } from "@/lib/cadastro-repository"
import { workflowStatusLabels, type WorkflowStatus } from "@/lib/employee-form-config"
import { LogoutButton } from "@/components/logout-button"
import { getCurrentSession } from "@/lib/auth-session"
import { getPageAccessSummary, getSiteAccessSummary } from "@/lib/site-analytics"
import { getEventUserAdminSummary } from "@/lib/event-history"
import { getReceiptAnalysisAdminSummary } from "@/lib/receipt-access"
import { getSubscriberRecord } from "@/lib/subscriber-repository"

export default async function PainelPage() {
  const session = await getCurrentSession({ allowFinanceOnly: true })

  if (!session) {
    redirect("/acesso")
  }

  if (session.financeOnly) redirect("/financeiro")

  if (session.role === "event_user") {
    redirect("/painel/eventos")
  }

  const subscriber = session.role === "subscriber_admin" && session.subscriberId
    ? await getSubscriberRecord(session.subscriberId)
    : null
  const subscriberType = subscriber?.subscriber_type ?? "accounting_office"
  const companiesTitle = subscriberType === "accounting_office"
    ? "Carteira de clientes"
    : subscriberType === "business_group"
      ? "Empresas do grupo"
      : "Minha empresa"
  const companiesDescription = subscriberType === "accounting_office"
    ? "Cadastre e mantenha as empresas atendidas por este escritório."
    : subscriberType === "business_group"
      ? "Cadastre e mantenha a matriz, as filiais e as demais empresas do grupo."
      : "Mantenha os dados e o código Contmatic da sua empresa."

  const records =
    session.role === "palsys_admin" || !session.modules?.cadastros
      ? []
      : await listEmployeeRecords(20, {
          subscriberId: session.subscriberId,
          clientId: session.clientId,
        })

  const [accessSummary, eventUserSummary, receiptAnalysisSummary, blackNovemberSummary] = session.role === "palsys_admin"
    ? await Promise.all([
        getSiteAccessSummary(),
        getEventUserAdminSummary(),
        getReceiptAnalysisAdminSummary(),
        getPageAccessSummary("/black-november"),
      ])
    : [null, null, null, null]

  const funcoes =
    session.role === "palsys_admin"
      ? [
          {
            titulo: "Assinantes da plataforma",
            descricao: "Administre a base de escritórios e empresas assinantes da PalSys.",
            href: "/painel/assinantes",
            icone: Shield,
            acao: "Gerenciar assinantes",
          },
          {
            titulo: "Criador de eventos Contmatic",
            descricao: "Crie e revise eventos de folha para importar no Phoenix.",
            href: "/painel/eventos",
            icone: Sparkles,
            acao: "Criar evento",
          },
        ]
      : session.role === "subscriber_admin"
        ? [
            {
              titulo: companiesTitle,
              descricao: companiesDescription,
              href: "/painel/clientes",
              icone: Building2,
              acao: subscriberType === "accounting_office" ? "Gerenciar clientes" : "Gerenciar empresas",
            },
            {
              titulo: "Bases compartilhadas",
              descricao: "Importe uma vez os cargos, horários, sindicatos e demais referências do sistema da folha.",
              href: "/painel/referencias",
              icone: Database,
              acao: "Gerenciar bases",
            },
            {
              titulo: "Admissão de funcionários",
              descricao: "Envie convites, revise documentos e conclua os cadastros das empresas.",
              href: "/painel/cadastros",
              icone: ClipboardList,
              acao: "Abrir cadastros",
            },
          ]
        : [
            {
              titulo: "Consulta de funcionários",
              descricao: "Consulte cadastros e documentos encaminhados ao escritório.",
              href: "/painel/cadastros",
              icone: ClipboardList,
              acao: "Consultar",
            },
          ]

  if (session.role !== "palsys_admin" && !session.modules?.cadastros) funcoes.splice(0)
  if (session.modules?.financeiro) funcoes.unshift({
    titulo: "PalSys Financeiro",
    descricao: "Organize contas a pagar e receber, vendas e a preparação das notas de serviço.",
    href: "/financeiro",
    icone: ReceiptText,
    acao: "Abrir financeiro",
  })

  const badgeByRole =
    session.role === "palsys_admin"
      ? "Painel PalSys"
      : session.role === "subscriber_admin"
        ? subscriberType === "accounting_office" ? "Painel do escritório" : "Painel da empresa"
        : "Painel do cliente"

  const titleByRole =
    session.role === "palsys_admin"
        ? "Operação administrativa da plataforma"
      : session.role === "subscriber_admin"
        ? subscriberType === "accounting_office"
          ? "Operação da carteira do escritório"
          : subscriberType === "business_group"
            ? "Operação das empresas do grupo"
            : "Operação da empresa"
        : "Painel da empresa"

  const descriptionByRole =
    session.role === "palsys_admin"
      ? "Este acesso administra a plataforma, os assinantes e os limites contratados."
      : session.role === "subscriber_admin"
        ? subscriberType === "accounting_office"
          ? "Este acesso administra clientes, bases compartilhadas e cadastros do escritório."
          : subscriberType === "business_group"
            ? "Este acesso administra as empresas do grupo, as bases compartilhadas e seus cadastros."
            : "Este acesso administra a empresa, as bases compartilhadas e seus cadastros."
        : "Este acesso apresenta os módulos habilitados para sua empresa."

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-6 md:flex-row md:items-end md:justify-between">
          <div>
            <span className="inline-flex rounded-full bg-yellow-100 px-4 py-1 text-sm font-bold text-yellow-800">
              {badgeByRole}
            </span>
            <h1 className="mt-4 text-4xl font-bold text-slate-900">{titleByRole}</h1>
            <p className="mt-3 max-w-3xl text-slate-600">{descriptionByRole}</p>
            <p className="mt-2 text-sm font-semibold text-slate-500">
              Usuario logado: {session.displayName} ({session.email})
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700 hover:bg-slate-100"
            >
              Voltar ao site
            </Link>
            <LogoutButton />
          </div>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-6 py-10">
        {funcoes.length === 0 && <p className="rounded-2xl border border-slate-200 bg-white p-6 text-slate-600">Nenhum módulo está habilitado para sua assinatura. Entre em contato com a PalSys.</p>}
        <div className={`grid gap-6 ${funcoes.length === 1 ? "md:grid-cols-1 xl:grid-cols-1" : "md:grid-cols-2 xl:grid-cols-3"}`}>
          {funcoes.map((funcao) => {
            const Icone = funcao.icone

            return (
              <article
                key={funcao.titulo}
                className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm"
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-yellow-100 text-yellow-700">
                  <Icone size={24} />
                </div>
                <h2 className="mt-5 text-xl font-semibold text-slate-900">{funcao.titulo}</h2>
                <p className="mt-3 leading-7 text-slate-600">{funcao.descricao}</p>
                <Link
                  href={funcao.href}
                  className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white hover:bg-slate-800"
                >
                  {funcao.acao}
                </Link>
              </article>
            )
          })}
        </div>

        {session.role === "palsys_admin" && eventUserSummary ? (
          <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-yellow-100 text-yellow-700">
                <Users size={24} />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-slate-900">Uso do Criador de eventos</h2>
                <p className="mt-2 text-slate-600">
                  Acessos dos últimos 30 dias e resultados acumulados das contas cadastradas.
                </p>
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <AdminMetric label="Acessos hoje" value={eventUserSummary.accessesToday} />
              <AdminMetric label="Acessos em 7 dias" value={eventUserSummary.accesses7Days} />
              <AdminMetric label="Acessos em 30 dias" value={eventUserSummary.accesses30Days} />
              <AdminMetric label="Visitantes únicos" value={eventUserSummary.uniqueVisitors30Days} />
              <AdminMetric label="Pessoas cadastradas" value={eventUserSummary.totalUsers} />
              <AdminMetric label="E-mails confirmados" value={eventUserSummary.verifiedUsers} />
              <AdminMetric label="Pessoas que criaram eventos" value={eventUserSummary.usersWithEvents} />
              <AdminMetric label="Eventos concluídos" value={eventUserSummary.totalEvents} />
            </div>

            {eventUserSummary.users.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-slate-600">
                Ainda não há usuários cadastrados no criador de eventos.
              </div>
            ) : (
              <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50">
                    <tr className="text-left text-sm font-semibold text-slate-700">
                      <th className="px-4 py-3">Nome</th>
                      <th className="px-4 py-3">E-mail</th>
                      <th className="px-4 py-3 text-center">Confirmação</th>
                      <th className="px-4 py-3">Telefone</th>
                      <th className="px-4 py-3 text-center">Eventos criados</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {eventUserSummary.users.map((user) => (
                      <tr key={user.id} className="text-sm text-slate-700">
                        <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">{user.name}</td>
                        <td className="whitespace-nowrap px-4 py-3">{user.email}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-center">
                          <span
                            className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${
                              user.emailVerified
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {user.emailVerified ? "Confirmado" : "Pendente"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">{user.phone || "Não informado"}</td>
                        <td className="px-4 py-3 text-center">
                          <span className="inline-flex min-w-9 justify-center rounded-full bg-yellow-100 px-3 py-1 font-bold text-yellow-800">
                            {user.eventCount}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        {session.role !== "palsys_admin" && session.modules?.cadastros ? (
          <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="text-2xl font-bold text-slate-900">
                  {session.role === "subscriber_admin"
                    ? subscriberType === "accounting_office" ? "Cadastros da carteira" : "Cadastros das empresas"
                    : "Cadastros da empresa"}
                </h2>
                <p className="mt-2 text-slate-600">
                  {session.role === "subscriber_admin"
                    ? subscriberType === "accounting_office"
                      ? "Visão resumida dos registros vinculados aos clientes do escritório."
                      : "Visão resumida dos registros vinculados às empresas do assinante."
                    : "Visão resumida dos registros vinculados à empresa conectada."}
                </p>
              </div>
              {session.role === "client_user" ? (
                <Link
                  href="/painel/cadastros"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Novo cadastro
                </Link>
              ) : null}
            </div>

            {records.length === 0 ? (
              <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-slate-600">
                Ainda não há cadastros salvos neste escopo.
              </div>
            ) : (
              <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50">
                    <tr className="text-left text-sm font-semibold text-slate-700">
                      <th className="px-4 py-3">Funcionário</th>
                      <th className="px-4 py-3">E-mail</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Atualizado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {records.map((record) => (
                      <tr key={record.id} className="text-sm text-slate-700">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {record.employee_name || "Sem nome informado"}
                        </td>
                        <td className="px-4 py-3">
                          {record.employee_email || record.invite_email || "Sem e-mail"}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex rounded-full bg-yellow-100 px-3 py-1 text-xs font-bold text-yellow-800">
                            {workflowStatusLabels[record.workflow_status as WorkflowStatus] ?? record.workflow_status}
                          </span>
                        </td>
                        <td className="px-4 py-3">{formatDateTime(record.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        {session.role === "palsys_admin" && receiptAnalysisSummary ? (
          <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-100 text-blue-700">
                <BarChart3 size={24} />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-slate-900">Uso do Explicar recibo</h2>
                <p className="mt-2 text-slate-600">
                  Acessos e análises dos últimos 30 dias. Os documentos e os resultados não são armazenados.
                </p>
              </div>
            </div>

            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <AdminMetric label="Acessos hoje" value={receiptAnalysisSummary.accessesToday} />
              <AdminMetric label="Acessos em 7 dias" value={receiptAnalysisSummary.accesses7Days} />
              <AdminMetric label="Acessos em 30 dias" value={receiptAnalysisSummary.accesses30Days} />
              <AdminMetric label="Visitantes únicos" value={receiptAnalysisSummary.uniqueVisitors30Days} />
              <AdminMetric label="Análises iniciadas" value={receiptAnalysisSummary.requests30Days} />
              <AdminMetric label="Análises concluídas" value={receiptAnalysisSummary.completed30Days} />
              <AdminMetric label="Análises com falha" value={receiptAnalysisSummary.failed30Days} />
              <AdminMetric label="Taxa de conclusão" value={`${receiptAnalysisSummary.completionRate}%`} />
            </div>

            <article className="mt-6 rounded-2xl border border-slate-200 p-5">
              <h3 className="text-lg font-bold text-slate-900">Documentos analisados com sucesso</h3>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {receiptAnalysisSummary.documentTypes.length === 0 ? (
                  <p className="text-sm text-slate-500">Ainda não há análises concluídas neste período.</p>
                ) : (
                  receiptAnalysisSummary.documentTypes.map((item) => (
                    <div key={item.type} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                      <span className="font-medium text-slate-700">{formatDocumentType(item.type)}</span>
                      <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-800">
                        {item.count}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </article>
          </section>
        ) : null}

        {session.role === "palsys_admin" && accessSummary ? (
          <section className="mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-2">
              <h2 className="text-2xl font-bold text-slate-900">Resumo de acessos ao site</h2>
              <p className="text-slate-600">
                Visão simples para acompanhar o volume de acessos e as páginas mais visitadas.
              </p>
            </div>

            {blackNovemberSummary ? (
              <article className="mt-6 overflow-hidden rounded-2xl border border-yellow-300 bg-gradient-to-r from-yellow-50 to-orange-50">
                <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-orange-700">Campanha em destaque</p>
                    <h3 className="mt-1 text-xl font-bold text-slate-900">Black November</h3>
                    <p className="mt-1 text-sm text-slate-600">Dados acumulados desde a publicação da página.</p>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-xl bg-white px-4 py-3 text-center shadow-sm">
                      <p className="text-xs font-semibold text-slate-500">Acessos totais</p>
                      <p className="mt-1 text-2xl font-black text-slate-900">{blackNovemberSummary.totalAccesses}</p>
                    </div>
                    <div className="rounded-xl bg-white px-4 py-3 text-center shadow-sm">
                      <p className="text-xs font-semibold text-slate-500">Pessoas</p>
                      <p className="mt-1 text-2xl font-black text-slate-900">{blackNovemberSummary.uniqueVisitors}</p>
                    </div>
                    <div className="rounded-xl bg-white px-4 py-3 text-center shadow-sm">
                      <p className="text-xs font-semibold text-slate-500">Últimos 7 dias</p>
                      <p className="mt-1 text-2xl font-black text-slate-900">{blackNovemberSummary.accesses7Days}</p>
                    </div>
                  </div>
                  <Link
                    href="/black-november"
                    className="inline-flex items-center justify-center rounded-xl bg-slate-900 px-4 py-3 text-sm font-bold text-white transition hover:bg-slate-700"
                  >
                    Abrir página
                  </Link>
                </div>
              </article>
            ) : null}

            <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
              <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-sm font-semibold text-slate-500">Acessos hoje</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{accessSummary.totalToday}</p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-sm font-semibold text-slate-500">Últimos 7 dias</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{accessSummary.total7Days}</p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-sm font-semibold text-slate-500">Últimos 30 dias</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{accessSummary.total30Days}</p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-sm font-semibold text-slate-500">Home /</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{accessSummary.homepage30Days}</p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-sm font-semibold text-slate-500">Visitantes únicos</p>
                <p className="mt-2 text-3xl font-bold text-slate-900">{accessSummary.uniqueVisitors30Days}</p>
              </article>
            </div>

            <div className="mt-8 grid gap-6 lg:grid-cols-2">
              <article className="rounded-2xl border border-slate-200 p-5">
                <h3 className="text-lg font-bold text-slate-900">Páginas mais acessadas</h3>
                <div className="mt-4 space-y-3">
                  {accessSummary.topPages.length === 0 ? (
                    <p className="text-sm text-slate-500">Ainda não há acessos registrados.</p>
                  ) : (
                    accessSummary.topPages.map((item) => (
                      <div key={item.pathname} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                        <span className="font-medium text-slate-700">{item.pathname}</span>
                        <span className="rounded-full bg-yellow-100 px-3 py-1 text-xs font-bold text-yellow-800">
                          {item.count}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </article>

              <article className="rounded-2xl border border-slate-200 p-5">
                <h3 className="text-lg font-bold text-slate-900">Home x demais páginas</h3>
                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                    <span className="font-medium text-slate-700">Página inicial (/)</span>
                    <span className="rounded-full bg-yellow-100 px-3 py-1 text-xs font-bold text-yellow-800">
                      {accessSummary.homepage30Days}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                    <span className="font-medium text-slate-700">Demais páginas públicas</span>
                    <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-bold text-white">
                      {accessSummary.otherPages30Days}
                    </span>
                  </div>
                </div>
              </article>

              <article className="rounded-2xl border border-slate-200 p-5">
                <h3 className="text-lg font-bold text-slate-900">Acessos por perfil</h3>
                <div className="mt-4 space-y-3">
                  {accessSummary.byRole.length === 0 ? (
                    <p className="text-sm text-slate-500">Ainda não há acessos registrados.</p>
                  ) : (
                    accessSummary.byRole.map((item) => (
                      <div key={item.role} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                        <span className="font-medium text-slate-700">{formatRoleLabel(item.role)}</span>
                        <span className="rounded-full bg-slate-900 px-3 py-1 text-xs font-bold text-white">
                          {item.count}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </article>
            </div>
          </section>
        ) : null}
      </section>
    </main>
  )
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(new Date(value))
}

function formatRoleLabel(role: string) {
  if (role === "palsys_admin") return "PalSys"
  if (role === "subscriber_admin") return "Assinante"
  if (role === "client_user") return "Cliente"
  return "Visitante"
}

function formatDocumentType(type: string) {
  if (type === "holerite") return "Holerites"
  if (type === "ferias") return "Férias"
  if (type === "rescisao") return "Rescisões"
  return "Não identificados"
}

function AdminMetric({ label, value }: { label: string; value: number | string }) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
      <p className="text-sm font-semibold text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold text-slate-900">{value}</p>
    </article>
  )
}
