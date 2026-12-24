import nodemailer from "nodemailer"

export type SubscriberInvite = { email: string; name: string; subscriberName: string; setupUrl: string }
const escapeHtml = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;")

export async function sendSubscriberInvite(input: SubscriberInvite) {
  const host = process.env.SMTP_HOST, user = process.env.SMTP_USER, pass = process.env.SMTP_PASSWORD
  const from = process.env.SMTP_FROM || user, port = Number(process.env.SMTP_PORT || 587)
  if (!host || !user || !pass || !from) throw new Error("Configuração de e-mail indisponível.")
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass }, connectionTimeout: 10000, socketTimeout: 20000 })
  const text = `Olá, ${input.name}.\n\nSeu acesso para ${input.subscriberName} foi cadastrado no PalSys.\nLogin: ${input.email}\n\nCrie sua senha pelo link de uso único, válido por 72 horas:\n${input.setupUrl}\n\nDepois de criar a senha, entre em https://www.palsys.com.br/financeiro com seu e-mail.\n\nSe você não reconhece este convite, ignore esta mensagem.\nEquipe PalSys`
  const result = await transport.sendMail({
    from, to: input.email, subject: "Crie seu acesso ao PalSys",
    text,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:24px;color:#13283f"><h2>Seu acesso ao PalSys</h2><p>Olá, ${escapeHtml(input.name)}.</p><p>Seu acesso para <strong>${escapeHtml(input.subscriberName)}</strong> foi cadastrado.</p><p>Login: <strong>${escapeHtml(input.email)}</strong></p><p><a href="${escapeHtml(input.setupUrl)}" style="display:inline-block;background:#ffd331;color:#13283f;padding:12px 20px;border-radius:8px">Criar minha senha</a></p><p>Este link é de uso único e expira em 72 horas. Sua senha será definida por você.</p><p>Depois, acesse <a href="https://www.palsys.com.br/financeiro">PalSys Financeiro</a>.</p><p>Se não reconhece este convite, ignore esta mensagem.</p><p>Equipe PalSys</p></div>`,
  })
  if (!result.accepted?.length || result.rejected?.length) throw new Error("O servidor de e-mail não aceitou o convite.")
}
