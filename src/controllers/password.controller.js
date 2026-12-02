import crypto from "crypto";
import bcrypt from "bcrypt";
import prisma from "../../lib/prisma.js";
import { validatePassword } from "../utils/password.js";
import { enviarEmailRestablecerContrasena, enviarEmailContrasenaCambiada } from "../services/email.service.js";

// "Olvidé mi contraseña" (sin sesión, con un enlace que llega por correo) y "Cambiar contraseña" (con sesión).
// Las rutas tienen límite de pedidos por IP (src/routes/auth.routes.js), para que no se puedan probar tokens ni contraseñas.

export const RESET_TOKEN_MINUTES = 60;
const EMAIL_MAX = 254;

const FORGOT_MESSAGE =
  "Si el correo está registrado, te enviamos un enlace para restablecer tu contraseña. Revisá tu bandeja de entrada y la carpeta de spam.";
const INVALID_TOKEN_MESSAGE = "El enlace para restablecer la contraseña no es válido o ya venció. Pedí uno nuevo.";
const SAME_PASSWORD_MESSAGE = "La nueva contraseña tiene que ser distinta de la actual.";

// El token es crypto.randomBytes(32) en hexadecimal. En la base solo está su hash: si se filtra la base, los enlaces no sirven
const TOKEN_REGEX = /^[a-f0-9]{64}$/;
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const resetLink = (token) =>
  `${(process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "")}/restablecer-contrasena/${token}`;

// Los correos no se esperan: un error del servidor de correo no tiene que cambiar la respuesta
const sendInBackground = (promise, label) => promise.catch((error) => console.error(`🔴 ERROR AL ENVIAR ${label}:`, error));

const invalidToken = (res) => res.status(400).json({ error: INVALID_TOKEN_MESSAGE, code: "invalid_token" });

// Usuario con un pedido de restablecimiento vigente para ese token, o null
const findUserByResetToken = (token, select) => {
  if (typeof token !== "string" || !TOKEN_REGEX.test(token)) return null;
  return prisma.user.findFirst({
    where: { resetTokenHash: hashToken(token), resetTokenExpiresAt: { gt: new Date() } },
    select,
  });
};

// POST /auth/forgot-password  Body: { email }
// Responde siempre lo mismo, exista o no la cuenta: así no se puede averiguar qué correos están registrados
export const forgotPassword = async (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!email || email.length > EMAIL_MAX || !email.includes("@")) {
    return res.status(400).json({ error: "Ingresá un correo válido.", code: "invalid" });
  }

  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true, name: true } });

    if (user) {
      // Un pedido nuevo reemplaza al anterior: solo sirve el último enlace enviado
      const token = crypto.randomBytes(32).toString("hex");
      await prisma.user.update({
        where: { id: user.id },
        data: { resetTokenHash: hashToken(token), resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000) },
      });

      // Sin esperar el envío, para que la respuesta tarde lo mismo exista o no la cuenta
      sendInBackground(
        enviarEmailRestablecerContrasena(user.email, { link: resetLink(token), name: user.name, minutes: RESET_TOKEN_MINUTES }),
        "EL CORREO DE RESTABLECER CONTRASEÑA"
      );
    }

    return res.status(200).json({ message: FORGOT_MESSAGE });
  } catch (error) {
    console.error("🔴 ERROR EN FORGOT_PASSWORD:", error);
    return res.status(500).json({ error: "Error interno del servidor. Intentá nuevamente." });
  }
};

// GET /auth/reset-password/:token
// Para que el front avise que el enlace venció antes de que la persona escriba la contraseña nueva
export const checkResetToken = async (req, res) => {
  try {
    const user = await findUserByResetToken(req.params.token, { id: true });
    if (!user) return invalidToken(res);
    return res.status(200).json({ data: { valid: true } });
  } catch (error) {
    console.error("🔴 ERROR EN CHECK_RESET_TOKEN:", error);
    return res.status(500).json({ error: "Error interno del servidor. Intentá nuevamente." });
  }
};

// POST /auth/reset-password/:token  Body: { password }
export const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const user = await findUserByResetToken(token, { id: true, email: true, name: true, password: true });
    if (!user) return invalidToken(res);

    const { password } = req.body ?? {};
    const passwordCheck = validatePassword(password);
    if (passwordCheck.error) {
      return res.status(400).json({ error: passwordCheck.error, code: "invalid", failedRules: passwordCheck.failedRules });
    }

    if (await bcrypt.compare(password, user.password)) {
      return res.status(400).json({ error: SAME_PASSWORD_MESSAGE, code: "same_password" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // El where con el hash hace que el enlace sirva una sola vez aunque lleguen dos pedidos a la vez
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, resetTokenHash: hashToken(token) },
      data: {
        password: hashedPassword,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        // El enlace llegó a su correo: queda demostrado que es suyo
        emailVerified: true,
        verificationToken: null,
        tokenExpiresAt: null,
      },
    });
    if (count === 0) return invalidToken(res);

    sendInBackground(enviarEmailContrasenaCambiada(user.email, { name: user.name }), "EL AVISO DE CONTRASEÑA CAMBIADA");

    return res.status(200).json({ message: "Tu contraseña se restableció. Ya podés iniciar sesión con la nueva." });
  } catch (error) {
    console.error("🔴 ERROR EN RESET_PASSWORD:", error);
    return res.status(500).json({ error: "Error interno del servidor. Intentá nuevamente." });
  }
};

// POST /auth/change-password (con sesión)  Body: { currentPassword, newPassword }
// La cuenta sale del token, nunca del body
export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};

    if (typeof currentPassword !== "string" || currentPassword.length === 0) {
      return res.status(400).json({ error: "Ingresá tu contraseña actual.", code: "invalid" });
    }

    const passwordCheck = validatePassword(newPassword);
    if (passwordCheck.error) {
      return res.status(400).json({ error: passwordCheck.error, code: "invalid", failedRules: passwordCheck.failedRules });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { id: true, email: true, name: true, password: true },
    });
    if (!user) return res.status(404).json({ error: "No encontramos tu cuenta.", code: "not_found" });

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(400).json({ error: "La contraseña actual no es correcta.", code: "wrong_password" });
    }

    if (currentPassword === newPassword) {
      return res.status(400).json({ error: SAME_PASSWORD_MESSAGE, code: "same_password" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      // Un enlace de "olvidé mi contraseña" pendiente deja de servir
      data: { password: hashedPassword, resetTokenHash: null, resetTokenExpiresAt: null },
    });

    sendInBackground(enviarEmailContrasenaCambiada(user.email, { name: user.name }), "EL AVISO DE CONTRASEÑA CAMBIADA");

    return res.status(200).json({ message: "Tu contraseña se cambió correctamente." });
  } catch (error) {
    console.error("🔴 ERROR EN CHANGE_PASSWORD:", error);
    return res.status(500).json({ error: "Error interno del servidor. Intentá nuevamente." });
  }
};
