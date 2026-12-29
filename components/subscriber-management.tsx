"use client"

import { useEffect, useState } from "react"
import { Building2, Mail, Pencil, Plus, Shield, Trash2 } from "lucide-react"

type SubscriberType = "accounting_office" | "company" | "business_group"

type SubscriberRecord = {
  id: string
  name: string
  email: string | null
  subscriber_type: SubscriberType
  max_clients: number
  max_employees: number
  admin_name: string | null
  access_email: string | null
  updated_at: string
  access_status?: "pending" | "active"
  module_financeiro: boolean
  module_cadastros: boolean
  emailSent?: boolean
  message?: string
}

type FormState = {
  id: string | null
  name: string
  email: string
  subscriberType: SubscriberType
  maxClients: string
  maxEmployees: string
  adminName: string
  accessEmail: string
  moduleFinanceiro: boolean
  moduleCadastros: boolean
}

const initialForm: FormState = {
  id: null,
  name: "",
  email: "",
  subscriberType: "accounting_office",
  maxClients: "10",
  maxEmployees: "1000",
  adminName: "",
  accessEmail: "",
  moduleFinanceiro: false,
  moduleCadastros: false,
}

export function SubscriberManagement() {
  const [form, setForm] = useState<FormState>(initialForm)
  const [records, setRecords] = useState<SubscriberRecord[]>([])
  const [statusMessage, setStatusMessage] = useState("Cadastre os assinantes que vão operar a plataforma.")
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [isInvitingId, setIsInvitingId] = useState<string | null>(null)
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null)

  useEffect(() => {
    void loadSubscribers()
  }, [])

  async function loadSubscribers() {
    setIsLoading(true)

    try {
      const response = await fetch("/api/assinantes", {
        method: "GET",
        cache: "no-store",
      })
      const result = (await response.json()) as {
        ok: boolean
        records?: SubscriberRecord[]
        error?: string
      }

      if (!response.ok || !result.ok) {
        setStatusMessage(result.error ?? "Não foi possível carregar os assinantes.")
        return
      }

      setRecords(result.records ?? [])
      setStatusMessage("Assinantes carregados com sucesso.")
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Erro ao carregar assinantes.")
    } finally {
      setIsLoading(false)
    }
  }

  function updateField<Key extends keyof FormState>(key: Key, value: FormState[Key]) {
    setForm((previous) => ({
      ...previous,
      [key]: value,
    }))
  }

  function startEditing(record: SubscriberRecord) {
    setForm({
      id: record.id,
      name: record.name,
      email: record.email ?? "",
      subscriberType: record.subscriber_type,
      maxClients: String(record.max_clients),
      maxEmployees: String(record.max_employees),
      adminName: record.admin_name ?? "",
      accessEmail: record.access_email ?? "",
      moduleFinanceiro: record.module_financeiro,
      moduleCadastros: record.module_cadastros,
    })
    setStatusMessage(`Editando o assinante ${record.name}.`)
  }

  function cancelEditing() {
    setForm(initialForm)
    setStatusMessage("Edição cancelada.")
  }

  async function handleDelete(record: SubscriberRecord) {
    const confirmed = window.confirm(
      `Excluir o assinante ${record.name}? Isso também remove clientes, usuários e funcionários vinculados.`
    )

    if (!confirmed) {
      return
    }

    setIsDeletingId(record.id)

    try {
      const response = await fetch("/api/assinantes", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: record.id,
        }),
      })

      const result = (await response.json()) as { ok: boolean; error?: string }

      if (!response.ok || !result.ok) {
        setStatusMessage(result.error ?? "Não foi possível excluir o assinante.")
        return
      }

      setRecords((previous) => previous.filter((item) => item.id !== record.id))

      if (form.id === record.id) {
        setForm(initialForm)
      }

      setStatusMessage("Assinante excluido com sucesso.")
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Erro ao excluir assinante.")
    } finally {
      setIsDeletingId(null)
    }
  }

  async function handleInvite(record: SubscriberRecord) {
    if (isInvitingId) return
    setIsInvitingId(record.id)
    try {
      const response = await fetch("/api/assinantes", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: record.id }) })
      const result = await response.json()
      setStatusMessage(result.message || result.error || "Não foi possível enviar o convite.")
    } catch { setStatusMessage("Não foi possível enviar o convite. Tente novamente.") }
    finally { setIsInvitingId(null) }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)

    try {
      const isEditing = Boolean(form.id)
      const response = await fetch("/api/assinantes", {
        method: isEditing ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: form.id,
          name: form.name,
          email: form.email,
          subscriberType: form.subscriberType,
          maxClients: Number(form.maxClients),
          maxEmployees: Number(form.maxEmployees),
          adminName: form.adminName,
          accessEmail: form.accessEmail,
          moduleFinanceiro: form.moduleFinanceiro,
          moduleCadastros: form.moduleCadastros,
        }),
      })

      const result = (await response.json()) as {
        ok: boolean
        record?: SubscriberRecord
        error?: string
      }

      if (!response.ok || !result.ok || !result.record) {
        setStatusMessage(result.error ?? "Não foi possível salvar o assinante.")
        return
      }

      if (isEditing) {
        setRecords((previous) =>
          previous.map((item) => (item.id === result.record!.id ? { ...result.record!, access_status: item.access_status } : item))
        )
        setStatusMessage("Assinante atualizado com sucesso.")
      } else {
        setRecords((previous) => [result.record!, ...previous])
        setStatusMessage(result.record.message || "Assinante cadastrado. Confira o envio do convite.")
      }

      setForm(initialForm)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Erro ao salvar assinante.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-6 xl:grid-cols-[1.05fr_1.35fr]">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-yellow-100 text-yellow-700">
              <Building2 size={22} />
            </div>
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Cadastro de assinantes</h2>
              <p className="mt-2 leading-7 text-slate-600">
                Esta área pertence à equipe PalSys para criar escritórios, empresas e grupos empresariais, definir limites e organizar o acesso administrativo de cada conta.
              </p>
            </div>
          </div>

          <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
            <Field label="Nome do assinante" value={form.name} onChange={(value) => updateField("name", value)} placeholder="Ex.: Escritório X" />
            <Field label="E-mail comercial" type="email" value={form.email} onChange={(value) => updateField("email", value)} placeholder="contato@escritorio.com.br" />
            <SelectField
              label="Perfil do assinante"
              value={form.subscriberType}
              onChange={(value) => {
                updateField("subscriberType", value as SubscriberType)
                if (value === "company") updateField("maxClients", "1")
              }}
              options={[
                { value: "accounting_office", label: "Escritório contábil" },
                { value: "company", label: "Prestador direto / empresa" },
                { value: "business_group", label: "Grupo empresarial" },
              ]}
            />
            <Field label={form.subscriberType === "accounting_office" ? "Limite de clientes" : "Limite de empresas"} type="number" value={form.maxClients} onChange={(value) => updateField("maxClients", value)} placeholder="10" disabled={form.subscriberType === "company"} />
            <Field label="Limite de funcionários" type="number" value={form.maxEmployees} onChange={(value) => updateField("maxEmployees", value)} placeholder="1000" />
            <Field label="Responsável pelo assinante" value={form.adminName} onChange={(value) => updateField("adminName", value)} placeholder="Ex.: Maria Oliveira" />
            <Field label="E-mail de acesso do assinante" type="email" value={form.accessEmail} onChange={(value) => updateField("accessEmail", value)} placeholder="admin@escritorio.com.br" disabled={Boolean(form.id)} />
            <fieldset className="space-y-3 rounded-2xl border border-slate-200 p-4">
              <legend className="px-2 font-semibold text-slate-900">Módulos contratados</legend>
              <label className="flex items-center gap-3"><input type="checkbox" checked={form.moduleFinanceiro} onChange={e => updateField("moduleFinanceiro", e.target.checked)} />Financeiro — contas, conciliação e notas de serviço</label>
              <label className="flex items-center gap-3"><input type="checkbox" checked={form.moduleCadastros} onChange={e => updateField("moduleCadastros", e.target.checked)} />Cadastro de funcionários</label>
              <p className="text-sm text-slate-500">A seleção vale para o assinante e seus clientes. Você pode liberar os dois módulos. Desmarcar bloqueia o acesso e preserva os dados. O Financeiro exige autenticação em dois fatores.</p>
            </fieldset>
            <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">O login será o e-mail de acesso. Ao cadastrar, o responsável receberá um link para criar a própria senha, válido por 72 horas.</p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white hover:bg-slate-800"
              >
                <Plus size={18} />
                {isSaving ? "Salvando..." : form.id ? "Salvar alterações" : "Cadastrar e enviar convite"}
              </button>
              {form.id ? (
                <button
                  type="button"
                  onClick={cancelEditing}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-5 py-3 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Cancelar edicao
                </button>
              ) : null}
              <p className="text-sm text-slate-600" role="status">{statusMessage}</p>
            </div>
          </form>
        </div>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Assinantes cadastrados</h2>
              <p className="mt-2 text-slate-600">
                Esta visao pertence a PalSys e reune os assinantes que vao operar o sistema com as proprias carteiras.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700">
              <Shield size={16} />
              {records.length} assinante(s)
            </div>
          </div>

          {isLoading ? (
            <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-slate-600">
              Carregando assinantes...
            </div>
          ) : records.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-slate-600">
              Ainda não há assinantes cadastrados.
            </div>
          ) : (
            <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr className="text-left text-sm font-semibold text-slate-700">
                    <th className="px-4 py-3">Assinante</th>
                    <th className="px-4 py-3">Perfil</th>
                    <th className="px-4 py-3">Login</th>
                    <th className="px-4 py-3">Limite de empresas/clientes</th>
                    <th className="px-4 py-3">Limite de funcionários</th>
                    <th className="px-4 py-3">Atualizado</th>
                    <th className="px-4 py-3">Acao</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {records.map((record) => (
                    <tr key={record.id} className="text-sm text-slate-700">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>{record.name}</div>
                        <div className="mt-2 flex flex-wrap gap-1">{record.module_financeiro && <span className="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-700">Financeiro</span>}{record.module_cadastros && <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs text-emerald-700">Funcionários</span>}{!record.module_financeiro && !record.module_cadastros && <span className="text-xs text-slate-500">Sem módulo liberado</span>}</div>
                        <div className="text-xs text-slate-500">{record.admin_name || "Sem responsável"}</div>
                      </td>
                      <td className="px-4 py-3">{formatSubscriberType(record.subscriber_type)}</td>
                      <td className="px-4 py-3">{record.access_email || record.email || "Sem e-mail"}<small className="mt-1 block text-slate-500">{record.access_status === "active" ? "Senha definida" : "Aguardando ativação"}</small></td>
                      <td className="px-4 py-3">{record.max_clients}</td>
                      <td className="px-4 py-3">{record.max_employees}</td>
                      <td className="px-4 py-3">{formatDateTime(record.updated_at)}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          {record.access_status !== "active" && <button type="button" disabled={Boolean(isInvitingId)} onClick={() => void handleInvite(record)} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-700 disabled:opacity-60"><Mail size={16} />{isInvitingId === record.id ? "Enviando..." : "Reenviar convite"}</button>}
                          <button
                            type="button"
                            onClick={() => startEditing(record)}
                            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800"
                          >
                            <Pencil size={16} />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(record)}
                            disabled={isDeletingId === record.id}
                            className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-4 py-2 font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                          >
                            <Trash2 size={16} />
                            {isDeletingId === record.id ? "Excluindo..." : "Excluir"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </section>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  disabled = false,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  type?: "text" | "email" | "number" | "password"
  disabled?: boolean
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-semibold text-slate-700">{label}</label>
      <input
        aria-label={label}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-slate-900 outline-none transition focus:border-yellow-400 focus:ring-2 focus:ring-yellow-200 disabled:bg-slate-100 disabled:text-slate-500"
      />
    </div>
  )
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-semibold text-slate-700">{label}</label>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-slate-900 outline-none transition focus:border-yellow-400 focus:ring-2 focus:ring-yellow-200"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  )
}

function formatSubscriberType(value: SubscriberType) {
  if (value === "company") return "Prestador direto / empresa"
  if (value === "business_group") return "Grupo empresarial"
  return "Escritório contábil"
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value))
}
