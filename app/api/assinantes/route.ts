import { z } from "zod"
import {
  createSubscriberRecord,
  resendSubscriberInvite,
  deleteSubscriberRecord,
  listSubscriberRecords,
  subscriberPayloadSchema,
  updateSubscriberRecord,
} from "@/lib/subscriber-repository"
import { getCurrentSession } from "@/lib/auth-session"

const updateSubscriberPayloadSchema = subscriberPayloadSchema.extend({ id: z.string().uuid() })

const deleteSubscriberPayloadSchema = z.object({
  id: z.string().uuid(),
})

export async function GET() {
  try {
    const session = await getCurrentSession()

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "palsys_admin") {
      return Response.json({ ok: false, error: "Somente a PalSys pode listar assinantes." }, { status: 403 })
    }

    const records = await listSubscriberRecords()

    return Response.json({
      ok: true,
      records,
    })
  } catch (error) {
    console.error("[assinantes] Falha na operação", { name: error instanceof Error ? error.name : "UnknownError" })

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao listar assinantes",
      },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ ok: false, error: "Origem inválida." }, { status: 403 })
    const session = await getCurrentSession()

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "palsys_admin") {
      return Response.json({ ok: false, error: "Somente a PalSys pode cadastrar assinantes." }, { status: 403 })
    }

    const payload = subscriberPayloadSchema.parse(await request.json())
    const record = await createSubscriberRecord(payload)

    return Response.json({
      ok: true,
      record,
    })
  } catch (error) {
    console.error("[assinantes] Falha na operação", { name: error instanceof Error ? error.name : "UnknownError" })

    return Response.json(
      {
        ok: false,
        error: error instanceof z.ZodError ? error.issues[0]?.message : error instanceof Error ? error.message : "Erro ao salvar assinante",
      },
      { status: 500 }
    )
  }
}

export async function PUT(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ ok: false, error: "Origem inválida." }, { status: 403 })
    const session = await getCurrentSession()

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "palsys_admin") {
      return Response.json({ ok: false, error: "Somente a PalSys pode editar assinantes." }, { status: 403 })
    }

    const payload = updateSubscriberPayloadSchema.parse(await request.json())
    const record = await updateSubscriberRecord(payload.id, payload)

    return Response.json({
      ok: true,
      record,
    })
  } catch (error) {
    console.error("[assinantes] Falha na operação", { name: error instanceof Error ? error.name : "UnknownError" })

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao editar assinante",
      },
      { status: 500 }
    )
  }
}

export async function DELETE(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ ok: false, error: "Origem inválida." }, { status: 403 })
    const session = await getCurrentSession()

    if (!session) {
      return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    }

    if (session.role !== "palsys_admin") {
      return Response.json({ ok: false, error: "Somente a PalSys pode excluir assinantes." }, { status: 403 })
    }

    const payload = deleteSubscriberPayloadSchema.parse(await request.json())
    await deleteSubscriberRecord(payload.id)

    return Response.json({ ok: true })
  } catch (error) {
    console.error("[assinantes] Falha na operação", { name: error instanceof Error ? error.name : "UnknownError" })

    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro ao excluir assinante",
      },
      { status: 500 }
    )
  }
}


export async function PATCH(request: Request) {
  try {
    if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ ok: false, error: "Origem inválida." }, { status: 403 })
    const session = await getCurrentSession()
    if (!session) return Response.json({ ok: false, error: "Não autenticado." }, { status: 401 })
    if (session.role !== "palsys_admin") return Response.json({ ok: false, error: "Somente a PalSys pode enviar convites." }, { status: 403 })
    const { id } = deleteSubscriberPayloadSchema.parse(await request.json())
    return Response.json({ ok: true, ...await resendSubscriberInvite(id) })
  } catch (error) {
    return Response.json({ ok: false, error: error instanceof z.ZodError ? "Assinante inválido." : error instanceof Error ? error.message : "Não foi possível enviar o convite." }, { status: 400 })
  }
}
