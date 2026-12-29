import { z } from "zod"
import {
  clientPayloadSchema,
  createClientRecord,
  getClientRecordById,
  deleteClientRecord,
  getClientDefaultsForClientUser,
  listClientRecords,
  updateClientEmployeeDefaults,
  updateClientRecord,
} from "@/lib/client-repository"
import { getCurrentSession } from "@/lib/auth-session"

const updateClientPayloadSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2, "Informe o nome do cliente."),
  email: z.string().trim().email("Informe um e-mail valido.").optional().or(z.literal("")),
  cnpj: z.string().trim().optional().or(z.literal("")),
  contmaticNickname: z.string().trim().optional().or(z.literal("")),
  maxEmployees: z.coerce.number().int().positive().max(100000).optional(),
  contactName: z.string().trim().optional().or(z.literal("")),
  accessEmail: z.string().trim().email("Informe um e-mail de acesso valido.").optional().or(z.literal("")),
  temporaryPassword: z.string().optional().or(z.literal("")),
  employeeDefaults: z.record(z.string(), z.union([z.string(), z.boolean(), z.number(), z.null()])).default({}),
})

const deleteClientPayloadSchema = z.object({
  id: z.string().uuid(),
})

const updateDefaultsPayloadSchema = z.object({
  id: z.string().uuid(),
  employeeDefaults: z.record(z.string(), z.union([z.string(), z.boolean(), z.number(), z.null()])).default({}),
})

export async function GET(request: Request) {
  try {
    const session = await getCurrentSession({ requiredModule: "cadastros" })

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    const url = new URL(request.url)
    const currentClientDefaults = url.searchParams.get("current") === "1"
    const clientId = url.searchParams.get("id")

    if (currentClientDefaults) {
      if (session.role !== "client_user" || !session.clientId) {
        return Response.json({ ok: false, error: "Somente o cliente pode consultar os próprios padrões." }, { status: 403 })
      }

      const record = await getClientDefaultsForClientUser(session.clientId, session.subscriberId)

      return Response.json({
        ok: true,
        record,
      })
    }

    if (clientId) {
      if (session.role !== "subscriber_admin" || !session.subscriberId) {
        return Response.json({ ok: false, error: "Somente o assinante pode consultar este cliente." }, { status: 403 })
      }

      const record = await getClientRecordById(session.subscriberId, clientId)

      return Response.json({
        ok: true,
        record,
      })
    }

    if (session.role !== "subscriber_admin") {
      return Response.json({ ok: false, error: "Somente o assinante pode listar clientes." }, { status: 403 })
    }

    if (!session.subscriberId) {
      return Response.json({ ok: false, error: "Assinante sem escopo definido." }, { status: 400 })
    }

    const records = await listClientRecords(session.subscriberId)

    return Response.json({
      ok: true,
      records,
    })
  } catch (error) {
    console.error(error)

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao listar clientes",
      },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const session = await getCurrentSession({ requiredModule: "cadastros" })

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "subscriber_admin") {
      return Response.json({ ok: false, error: "Somente o assinante pode cadastrar clientes." }, { status: 403 })
    }

    const body = await request.json()
    const payload = clientPayloadSchema.parse(body)

    if (!session.subscriberId) {
      return Response.json({ ok: false, error: "Assinante sem escopo definido." }, { status: 400 })
    }

    const saved = await createClientRecord(session.subscriberId, payload)

    return Response.json({
      ok: true,
      record: saved,
    })
  } catch (error) {
    console.error(error)

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao salvar cliente",
      },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    const session = await getCurrentSession({ requiredModule: "cadastros" })

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "subscriber_admin") {
      return Response.json({ ok: false, error: "Somente o assinante pode editar clientes." }, { status: 403 })
    }

    const payload = updateClientPayloadSchema.parse(await request.json())

    if (!session.subscriberId) {
      return Response.json({ ok: false, error: "Assinante sem escopo definido." }, { status: 400 })
    }

    const record = await updateClientRecord(session.subscriberId, payload.id, payload)

    return Response.json({
      ok: true,
      record,
    })
  } catch (error) {
    console.error(error)

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao editar cliente",
      },
      { status: 500 }
    )
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await getCurrentSession({ requiredModule: "cadastros" })

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "subscriber_admin" || !session.subscriberId) {
      return Response.json({ ok: false, error: "Somente o assinante pode alterar os padrões do cliente." }, { status: 403 })
    }

    const payload = updateDefaultsPayloadSchema.parse(await request.json())
    const record = await updateClientEmployeeDefaults(session.subscriberId, payload.id, payload.employeeDefaults)

    return Response.json({
      ok: true,
      record,
    })
  } catch (error) {
    console.error(error)

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao salvar padrões do cliente",
      },
      { status: 500 }
    )
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await getCurrentSession({ requiredModule: "cadastros" })

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "subscriber_admin") {
      return Response.json({ ok: false, error: "Somente o assinante pode excluir clientes." }, { status: 403 })
    }

    if (!session.subscriberId) {
      return Response.json({ ok: false, error: "Assinante sem escopo definido." }, { status: 400 })
    }

    const payload = deleteClientPayloadSchema.parse(await request.json())
    await deleteClientRecord(session.subscriberId, payload.id)

    return Response.json({ ok: true })
  } catch (error) {
    console.error(error)

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao excluir cliente",
      },
      { status: 500 }
    )
  }
}
