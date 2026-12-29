import { z } from "zod"
import { createInviteToken, sha256Hex } from "@/lib/auth-crypto"
import { getSupabaseServerClient } from "@/lib/supabase-server"
import { sendSubscriberInvite, type SubscriberInvite } from "@/lib/email-subscriber"

export const subscriberTypeSchema = z.enum(["accounting_office", "company", "business_group"])
export type SubscriberType = z.infer<typeof subscriberTypeSchema>

export const subscriberPayloadSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do assinante."),
  email: z.string().trim().toLowerCase().email("Informe um e-mail válido."),
  subscriberType: subscriberTypeSchema,
  maxClients: z.coerce.number().int().positive().max(10000),
  maxEmployees: z.coerce.number().int().positive().max(1000000),
  adminName: z.string().trim().min(2, "Informe o nome do responsável pelo assinante."),
  accessEmail: z.string().trim().toLowerCase().email("Informe um e-mail de acesso válido."),
  temporaryPassword: z.never().optional(),
  moduleFinanceiro: z.boolean(),
  moduleCadastros: z.boolean(),
})

export type SubscriberPayload = z.infer<typeof subscriberPayloadSchema>

export type SubscriberRecordListItem = {
  id: string
  name: string
  email: string | null
  subscriber_type: SubscriberType
  max_clients: number
  max_employees: number
  admin_name: string | null
  access_email: string | null
  module_financeiro: boolean
  module_cadastros: boolean
  finance_only: boolean
  access_status: "pending" | "active"
  updated_at: string
}

type EnsurePurchasedSubscriberAccessResult = {
  created: boolean
  accessEmail: string
  setupPasswordUrl: string | null
  subscriberId: string
}

const DEFAULT_PURCHASED_SUBSCRIBER_LIMITS = {
  maxClients: 100,
  maxEmployees: 10000,
}

type OnboardingDependencies = { db?: ReturnType<typeof getSupabaseServerClient>; sendInvite?: (input: SubscriberInvite) => Promise<void> }

function invitation() {
  const token = createInviteToken()
  const url = new URL("/acesso/definir-senha", process.env.NEXT_PUBLIC_SITE_URL || "https://www.palsys.com.br")
  url.searchParams.set("token", token)
  return { hash: sha256Hex(token), expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(), url: url.toString() }
}

async function deliverInvite(input: SubscriberInvite, send: (input: SubscriberInvite) => Promise<void>) {
  try { await send(input); return { emailSent: true, message: "Convite enviado por e-mail. O assinante definirá a própria senha." } }
  catch { return { emailSent: false, message: "Cadastro salvo, mas o convite não foi enviado. Confira o serviço de e-mail e use Reenviar convite." } }
}

export async function createSubscriberRecord(payload: SubscriberPayload, dependencies: OnboardingDependencies = {}) {
  payload = subscriberPayloadSchema.parse(payload)
  if (payload.accessEmail === process.env.APP_LOGIN_EMAIL?.trim().toLowerCase()) throw new Error("Use um e-mail próprio do assinante, diferente do administrador PalSys.")
  const supabase = dependencies.db ?? getSupabaseServerClient()

  const { data: existingUser, error: existingUserError } = await supabase
    .from("app_users")
    .select("id")
    .eq("email", payload.accessEmail)
    .maybeSingle()

  if (existingUserError) {
    throw existingUserError
  }

  if (existingUser) {
    throw new Error("Já existe um usuário com esse e-mail de acesso.")
  }

  const { data: subscriber, error: subscriberError } = await supabase
    .from("subscribers")
    .insert({
      name: payload.name,
      email: payload.email,
      subscriber_type: payload.subscriberType,
      max_clients: payload.subscriberType === "company" ? 1 : payload.maxClients,
      max_employees: payload.maxEmployees,
      module_financeiro: payload.moduleFinanceiro,
      module_cadastros: payload.moduleCadastros,
    })
    .select("id, name, email, subscriber_type, max_clients, max_employees, module_financeiro, module_cadastros, updated_at")
    .single()

  if (subscriberError) {
    throw subscriberError
  }

  const invite = invitation()
  const { error: userError } = await supabase
    .from("app_users")
    .insert({
      email: payload.accessEmail,
      full_name: payload.adminName,
      role: "subscriber_admin",
      subscriber_id: subscriber.id,
      client_id: null,
      can_view_personal_data: true,
      finance_only: payload.moduleFinanceiro,
      password_hash: "",
      password_salt: "",
      activation_token_hash: invite.hash,
      activation_token_expires_at: invite.expiresAt,
    })

  if (userError) {
    await supabase.from("subscribers").delete().eq("id", subscriber.id)
    throw userError
  }

  if (payload.subscriberType === "company") {
    const { error: clientError } = await supabase.from("clients").insert({
      subscriber_id: subscriber.id,
      name: payload.name,
      email: payload.email,
      max_employees: payload.maxEmployees,
    })

    if (clientError) {
      await supabase.from("subscribers").delete().eq("id", subscriber.id)
      throw clientError
    }
  }

  const delivery = await deliverInvite({ email: payload.accessEmail, name: payload.adminName, subscriberName: payload.name, setupUrl: invite.url }, dependencies.sendInvite ?? sendSubscriberInvite)
  return {
    ...subscriber,
    admin_name: payload.adminName,
    access_email: payload.accessEmail,
    finance_only: payload.moduleFinanceiro,
    access_status: "pending" as const,
    ...delivery,
  }
}

export async function resendSubscriberInvite(id: string, dependencies: OnboardingDependencies = {}) {
  const db = dependencies.db ?? getSupabaseServerClient()
  const { data: user, error } = await db.from("app_users").select("id, email, full_name, password_hash, is_active").eq("subscriber_id", id).eq("role", "subscriber_admin").is("client_id", null).maybeSingle()
  if (error) throw error
  if (!user || !user.is_active) throw new Error("Acesso do assinante não encontrado ou desativado.")
  if (user.password_hash) throw new Error("Este assinante já definiu a senha. Ele pode usar Esqueci minha senha na tela de entrada.")
  const invite = invitation()
  const { data: updated, error: updateError } = await db.from("app_users").update({ activation_token_hash: invite.hash, activation_token_expires_at: invite.expiresAt }).eq("id", user.id).eq("password_hash", "").select("id").maybeSingle()
  if (updateError) throw updateError
  if (!updated) throw new Error("O acesso já foi ativado. Use Esqueci minha senha.")
  const { data: subscriber, error: subscriberError } = await db.from("subscribers").select("name").eq("id", id).single()
  if (subscriberError) throw subscriberError
  return deliverInvite({ email: user.email, name: user.full_name, subscriberName: subscriber.name, setupUrl: invite.url }, dependencies.sendInvite ?? sendSubscriberInvite)
}

export async function updateSubscriberRecord(
  id: string,
  payload: SubscriberPayload
) {
  payload = subscriberPayloadSchema.parse(payload)
  const supabase = getSupabaseServerClient()

  const { count: clientCount, error: clientCountError } = await supabase
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("subscriber_id", id)

  if (clientCountError) {
    throw clientCountError
  }

  if (payload.subscriberType === "company" && (clientCount ?? 0) > 1) {
    throw new Error("Um assinante do perfil Empresa pode possuir somente uma empresa. Remova as empresas excedentes ou use Grupo empresarial.")
  }

  const { data: adminUser, error: adminUserError } = await supabase
    .from("app_users")
    .select("id, email, finance_only")
    .eq("subscriber_id", id)
    .eq("role", "subscriber_admin")
    .is("client_id", null)
    .maybeSingle()

  if (adminUserError) {
    throw adminUserError
  }

  if (!adminUser) {
    throw new Error("Usuário administrador do assinante não encontrado.")
  }

  if (payload.accessEmail !== adminUser.email) {
    throw new Error("O e-mail de acesso não pode ser alterado pela gestão PalSys. O responsável deve solicitar a alteração pela conta dele.")
  }

  const { data: subscriber, error: subscriberError } = await supabase
    .from("subscribers")
    .update({
      name: payload.name,
      email: payload.email,
      subscriber_type: payload.subscriberType,
      max_clients: payload.subscriberType === "company" ? 1 : payload.maxClients,
      max_employees: payload.maxEmployees,
      module_financeiro: payload.moduleFinanceiro,
      module_cadastros: payload.moduleCadastros,
    })
    .eq("id", id)
    .select("id, name, email, subscriber_type, max_clients, max_employees, module_financeiro, module_cadastros, updated_at")
    .single()

  if (subscriberError) {
    throw subscriberError
  }

  const userUpdates: Record<string, string | boolean> = {
    email: payload.accessEmail,
    full_name: payload.adminName,
    finance_only: Boolean(adminUser.finance_only || payload.moduleFinanceiro),
  }

  const { error: userError } = await supabase
    .from("app_users")
    .update(userUpdates)
    .eq("id", adminUser.id)

  if (userError) {
    throw userError
  }

  if (payload.subscriberType === "company" && (clientCount ?? 0) === 0) {
    const { error: clientError } = await supabase.from("clients").insert({
      subscriber_id: id,
      name: payload.name,
      email: payload.email,
      max_employees: payload.maxEmployees,
    })

    if (clientError) {
      throw clientError
    }
  }

  return {
    ...subscriber,
    admin_name: payload.adminName,
    access_email: payload.accessEmail,
    finance_only: payload.moduleFinanceiro,
  }
}

export async function listSubscriberRecords(limit = 100): Promise<SubscriberRecordListItem[]> {
  const supabase = getSupabaseServerClient()

  const { data, error } = await supabase
    .from("subscribers")
    .select("id, name, email, subscriber_type, max_clients, max_employees, module_financeiro, module_cadastros, updated_at")
    .order("updated_at", { ascending: false })
    .limit(limit)

  if (error) {
    throw error
  }

  const subscriberIds = (data ?? []).map((item) => item.id)

  if (subscriberIds.length === 0) {
    return []
  }

  const { data: admins, error: adminsError } = await supabase
    .from("app_users")
    .select("subscriber_id, email, full_name, password_hash, finance_only")
    .in("subscriber_id", subscriberIds)
    .eq("role", "subscriber_admin")
    .is("client_id", null)

  if (adminsError) {
    throw adminsError
  }

  const adminBySubscriberId = new Map((admins ?? []).map((admin) => [admin.subscriber_id as string, admin]))

  return (data ?? []).map((item) => {
    const admin = adminBySubscriberId.get(item.id)

    return {
      ...item,
      admin_name: admin?.full_name ?? null,
      access_email: admin?.email ?? null,
      finance_only: admin?.finance_only ?? false,
      access_status: admin?.password_hash ? "active" : "pending",
    }
  })
}

export async function deleteSubscriberRecord(id: string) {
  const supabase = getSupabaseServerClient()

  const { error: deleteEmployeesError } = await supabase.from("employees").delete().eq("subscriber_id", id)

  if (deleteEmployeesError) {
    throw deleteEmployeesError
  }

  const { error: deleteSubscriberError } = await supabase.from("subscribers").delete().eq("id", id)

  if (deleteSubscriberError) {
    throw deleteSubscriberError
  }
}

export async function getSubscriberRecord(id: string) {
  const supabase = getSupabaseServerClient()
  const { data, error } = await supabase
    .from("subscribers")
    .select("id, name, email, subscriber_type, max_clients, max_employees, module_financeiro, module_cadastros, updated_at")
    .eq("id", id)
    .maybeSingle()

  if (error) {
    throw error
  }

  return data as (Omit<SubscriberRecordListItem, "admin_name" | "access_email" | "access_status" | "finance_only"> | null)
}

export async function ensureSubscriberAccessForPurchase(input: {
  officeName: string
  accessEmail: string
}): Promise<EnsurePurchasedSubscriberAccessResult> {
  const supabase = getSupabaseServerClient()
  const officeName = input.officeName.trim() || input.accessEmail
  const accessEmail = input.accessEmail.trim().toLowerCase()

  const { data: existingUser, error: existingUserError } = await supabase
    .from("app_users")
    .select("id, role, subscriber_id")
    .eq("email", accessEmail)
    .maybeSingle()

  if (existingUserError) {
    throw existingUserError
  }

  if (existingUser) {
    if (existingUser.role !== "subscriber_admin" || !existingUser.subscriber_id) {
      throw new Error("Já existe um usuário com este e-mail em outro perfil. Use outro e-mail para o escritório.")
    }

    return {
      created: false,
      accessEmail,
      setupPasswordUrl: null,
      subscriberId: existingUser.subscriber_id,
    }
  }

  const { data: subscriber, error: subscriberError } = await supabase
    .from("subscribers")
    .insert({
      name: officeName,
      email: accessEmail,
      subscriber_type: "accounting_office",
      max_clients: DEFAULT_PURCHASED_SUBSCRIBER_LIMITS.maxClients,
      max_employees: DEFAULT_PURCHASED_SUBSCRIBER_LIMITS.maxEmployees,
      module_financeiro: false,
      module_cadastros: true,
    })
    .select("id")
    .single()

  if (subscriberError) {
    throw subscriberError
  }

  const setupToken = createInviteToken()
  const setupTokenHash = sha256Hex(setupToken)
  const setupTokenExpiresAt = new Date(Date.now() + 1000 * 60 * 60 * 72).toISOString()
  const setupPasswordUrl = `${process.env.NEXT_PUBLIC_SITE_URL || "https://www.palsys.com.br"}/acesso/definir-senha?token=${encodeURIComponent(setupToken)}`

  const { error: userError } = await supabase.from("app_users").insert({
    email: accessEmail,
    full_name: officeName,
    role: "subscriber_admin",
    subscriber_id: subscriber.id,
    client_id: null,
    can_view_personal_data: true,
    activation_token_hash: setupTokenHash,
    activation_token_expires_at: setupTokenExpiresAt,
  })

  if (userError) {
    throw userError
  }

  return {
    created: true,
    accessEmail,
    setupPasswordUrl,
    subscriberId: subscriber.id,
  }
}
