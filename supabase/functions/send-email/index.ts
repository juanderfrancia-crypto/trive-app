// Envía un correo genérico vía Resend. Lo llaman funciones del servidor
// (triggers/cron), no clientes — por eso se autentica con el mismo
// x-webhook-secret interno que ya usa send-push, en vez de JWT de usuario.
// Pensado para reusarse en futuros avisos (ver
// project_notificaciones_email_pendiente); hoy lo usa solo el digest de
// documentos de conductores pendientes de revisar.
//
// Cuenta de Resend "soportetrive" (dominio trivesoft.com verificado),
// separada a propósito de la key que usa send-contact-message para no
// arriesgar una si se rota/revoca la otra.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: 'Método no permitido' }, 405)
  }

  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) {
    return json({ error: 'No autorizado' }, 401)
  }

  const payload = await req.json().catch(() => null)
  const to = payload?.to
  const subject = payload?.subject
  const html = payload?.html
  const from = payload?.from ?? 'Trive <alertas@trivesoft.com>'

  if (!to || !subject || !html) {
    return json({ error: 'Faltan campos requeridos: to, subject, html' }, 400)
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY_ALERTAS')!

  const resendResponse = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
    }),
  })

  if (!resendResponse.ok) {
    const detail = await resendResponse.text()
    return json({ error: 'No se pudo enviar el correo: ' + detail }, 502)
  }

  return json({ ok: true })
})
