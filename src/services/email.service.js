import nodemailer from "nodemailer";

// ---------- Envío ----------
// Dos formas de mandar los correos:
// 1. Gmail API (HTTPS): si están GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET y GMAIL_REFRESH_TOKEN. Es la que se usa en
//    producción: Render Free bloquea los puertos SMTP (25, 465 y 587), pero no el 443 de la API de Gmail.
// 2. SMTP (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASS): para desarrollo local, por defecto con Ethereal.
const {
  GMAIL_CLIENT_ID,
  GMAIL_CLIENT_SECRET,
  GMAIL_REFRESH_TOKEN,
} = process.env;
const useGmailApi = Boolean(GMAIL_CLIENT_ID && GMAIL_CLIENT_SECRET && GMAIL_REFRESH_TOKEN);

const smtpPort = Number(process.env.EMAIL_PORT) || 587;
const smtpTransporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST || "smtp.ethereal.email",
  port: smtpPort,
  secure: smtpPort === 465, // 465 usa TLS directo; 587 arranca en texto plano y pasa a TLS (STARTTLS)
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
});

// Con la Gmail API, nodemailer solo arma el correo (MIME) y lo devuelve en memoria; el envío lo hace la API
const mimeBuilder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });

// Con la Gmail API va la cuenta autorizada (ej. "RedAT" <somosredat@gmail.com>): Gmail reemplaza cualquier otra dirección
const FROM = process.env.EMAIL_FROM || '"RedAT" <no-reply@redat.com>';

// El access token de Google dura una hora: se guarda y se renueva con el refresh token un minuto antes de que venza
let gmailToken = { value: null, expiresAt: 0 };
const getGmailAccessToken = async () => {
  if (gmailToken.value && Date.now() < gmailToken.expiresAt - 60_000) return gmailToken.value;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GMAIL_CLIENT_ID,
      client_secret: GMAIL_CLIENT_SECRET,
      refresh_token: GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Gmail API: no se pudo renovar el acceso (${data.error || res.status}: ${data.error_description || ""})`);
  }
  gmailToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return gmailToken.value;
};

const sendWithGmailApi = async (mail) => {
  const { message } = await mimeBuilder.sendMail(mail);
  const accessToken = await getGmailAccessToken();
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: message.toString("base64url") }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Gmail API: no se pudo enviar el correo (${res.status}: ${data.error?.message || ""})`);
  }
  return data; // { id, threadId, labelIds }
};

// ---------- Plantilla común ----------
// Los clientes de correo (Gmail, Outlook) no leen CSS externo y muchos ignoran <style>: por eso los estilos van
// inline y la estructura se arma con <table>, que es lo único que Outlook ubica bien.
// Colores: los del front (TrabajoFinal_Front/src/index.css)
const COLORS = {
  primary: "#2563eb",
  primaryLight: "#dbeafe",
  text: "#0f172a",
  textSecondary: "#475569",
  muted: "#64748b",
  border: "#e2e8f0",
  background: "#f8fafc",
};
const FONT = "Arial, Helvetica, sans-serif";

// Los nombres vienen de la base, pero los carga gente: se escapan antes de meterlos en el HTML del correo
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

const paragraph = (html) =>
  `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:24px;color:${COLORS.textSecondary};">${html}</p>`;

// Aclaración chica (vencimiento del enlace, "si no fuiste vos...")
const note = (html) =>
  `<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:20px;color:${COLORS.muted};">${html}</p>`;

// Botón armado con una tabla: así se ve como botón también en Outlook
const button = (href, label) => `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">
    <tr>
      <td align="center" bgcolor="${COLORS.primary}" style="border-radius:10px;">
        <a href="${escapeHtml(href)}" target="_blank"
           style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:15px;font-weight:bold;
                  color:#ffffff;text-decoration:none;border-radius:10px;">${label}</a>
      </td>
    </tr>
  </table>`;

// Por si el botón no funciona (algunos clientes bloquean los enlaces con estilos): el enlace completo para copiar
const fallbackLink = (href) =>
  note(`Si el botón no funciona, copiá y pegá este enlace en tu navegador:<br>
    <a href="${escapeHtml(href)}" target="_blank" style="color:${COLORS.primary};word-break:break-all;">${escapeHtml(href)}</a>`);

// preheader: el texto que muestran Gmail y otros al lado del asunto, en la bandeja de entrada
const layout = ({ preheader, title, body }) => `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.background};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.background}">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"
               style="max-width:560px;background-color:#ffffff;border:1px solid ${COLORS.border};border-radius:16px;">
          <tr>
            <td style="padding:24px 32px;border-bottom:1px solid ${COLORS.border};">
              <span style="font-family:${FONT};font-size:22px;font-weight:bold;color:${COLORS.primary};">RedAT</span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px;font-family:${FONT};font-size:22px;line-height:30px;color:${COLORS.text};">${title}</h1>
              ${body}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background-color:${COLORS.background};border-top:1px solid ${COLORS.border};
                       border-radius:0 0 16px 16px;">
              <p style="margin:0;font-family:${FONT};font-size:12px;line-height:18px;color:${COLORS.muted};">
                Este es un correo automático de RedAT, no hace falta responderlo.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

// Envía el correo. Con Ethereal (correo de prueba) muestra en la consola el enlace para verlo
const send = async ({ to, subject, html, text }) => {
  const mail = { from: FROM, to, subject, html, text };
  if (useGmailApi) return sendWithGmailApi(mail);

  const info = await smtpTransporter.sendMail(mail);
  const previewUrl = nodemailer.getTestMessageUrl(info);
  if (previewUrl) console.log(`📧 "${subject}" (Ethereal): ${previewUrl}`);
  return info;
};

// ---------- Correos ----------

export const enviarEmailVerificacion = async (destinatario, token) => {
  // BACKEND_URL: URL pública de esta API. En Render se usa RENDER_EXTERNAL_URL, que Render define solo
  const backendUrl = (process.env.BACKEND_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/+$/, "");
  const urlVerificacion = `${backendUrl}/auth/verify-email?token=${token}`;

  await send({
    to: destinatario,
    subject: "Confirmá tu correo electrónico",
    html: layout({
      preheader: "Confirmá tu cuenta de RedAT para empezar a usarla.",
      title: "¡Bienvenido a RedAT!",
      body: `
        ${paragraph("Para terminar de crear tu cuenta, confirmá tu correo electrónico:")}
        ${button(urlVerificacion, "Verificar mi cuenta")}
        ${note("El enlace vence en 24 horas.")}
        ${fallbackLink(urlVerificacion)}
      `,
    }),
    text: `¡Bienvenido a RedAT!

Para terminar de crear tu cuenta, confirmá tu correo electrónico entrando a este enlace:
${urlVerificacion}

El enlace vence en 24 horas.`,
  });
};

// Invitación a la red de apoyo de un paciente. link = `${FRONTEND_URL}/invitacion/${token}`.
// Va solo el nombre de pila del paciente: nada clínico en un correo
export const enviarEmailInvitacion = async (destinatario, { link, atName, patientFirstName }) => {
  const atText = atName || "Tu acompañante terapéutico";
  const patientText = patientFirstName || "la persona acompañada";
  const at = escapeHtml(atText);
  const patient = escapeHtml(patientText);

  await send({
    to: destinatario,
    subject: `${atText} te invitó a la red de apoyo de ${patientFirstName || "un acompañamiento"}`,
    html: layout({
      preheader: `${at} te invitó a la red de apoyo de ${patient}.`,
      title: "Te invitaron a una red de apoyo",
      body: `
        ${paragraph(`<strong style="color:${COLORS.text};">${at}</strong> te invitó a formar parte de la red de apoyo del acompañamiento de <strong style="color:${COLORS.text};">${patient}</strong>.`)}
        ${paragraph("Desde la red vas a poder seguir el acompañamiento y sumar tus aportes. Para aceptar, creá tu cuenta:")}
        ${button(link, "Aceptar la invitación")}
        ${note("El enlace vence en 7 días y sirve una sola vez. Si no esperabas este correo, podés ignorarlo.")}
        ${fallbackLink(link)}
      `,
    }),
    text: `Te invitaron a una red de apoyo

${atText} te invitó a formar parte de la red de apoyo del acompañamiento de ${patientText}.
Para aceptar, creá tu cuenta desde este enlace:
${link}

El enlace vence en 7 días y sirve una sola vez. Si no esperabas este correo, podés ignorarlo.`,
  });
};

// "Olvidé mi contraseña". link = `${FRONTEND_URL}/restablecer-contrasena/${token}`
export const enviarEmailRestablecerContrasena = async (destinatario, { link, name, minutes }) => {
  const greeting = name ? `Hola, ${name}` : "Hola";

  await send({
    to: destinatario,
    subject: "Restablecé tu contraseña",
    html: layout({
      preheader: "Elegí una contraseña nueva para tu cuenta de RedAT.",
      title: escapeHtml(greeting),
      body: `
        ${paragraph("Recibimos un pedido para restablecer la contraseña de tu cuenta. Para elegir una nueva, hacé clic en el botón:")}
        ${button(link, "Restablecer mi contraseña")}
        ${note(`El enlace vence en ${minutes} minutos y sirve una sola vez.`)}
        ${note("Si no pediste este cambio, ignorá este correo: tu contraseña sigue siendo la misma.")}
        ${fallbackLink(link)}
      `,
    }),
    text: `${greeting}

Recibimos un pedido para restablecer la contraseña de tu cuenta. Para elegir una nueva, entrá a este enlace:
${link}

El enlace vence en ${minutes} minutos y sirve una sola vez.
Si no pediste este cambio, ignorá este correo: tu contraseña sigue siendo la misma.`,
  });
};

// Aviso de seguridad después de cambiar o restablecer la contraseña: si no fue la persona, se entera
export const enviarEmailContrasenaCambiada = async (destinatario, { name }) => {
  const greeting = name ? `Hola, ${name}` : "Hola";

  await send({
    to: destinatario,
    subject: "Tu contraseña fue cambiada",
    html: layout({
      preheader: "La contraseña de tu cuenta de RedAT se cambió correctamente.",
      title: escapeHtml(greeting),
      body: `
        ${paragraph("La contraseña de tu cuenta se cambió correctamente.")}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px;">
          <tr>
            <td style="padding:16px;background-color:${COLORS.primaryLight};border-radius:10px;font-family:${FONT};
                       font-size:14px;line-height:22px;color:${COLORS.text};">
              <strong>¿No fuiste vos?</strong> Restablecé tu contraseña desde "¿Olvidaste tu contraseña?" en la pantalla
              de inicio de sesión y avisanos.
            </td>
          </tr>
        </table>
      `,
    }),
    text: `${greeting}

La contraseña de tu cuenta se cambió correctamente.

¿No fuiste vos? Restablecé tu contraseña desde "¿Olvidaste tu contraseña?" en la pantalla de inicio de sesión y avisanos.`,
  });
};
