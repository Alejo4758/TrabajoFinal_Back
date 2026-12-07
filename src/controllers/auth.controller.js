import crypto from "crypto";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import prisma from "../../lib/prisma.js";
import cloudinary from "../config/cloudinary.js";
import { enviarEmailVerificacion } from "../services/email.service.js";
import { profileATCompletenessInclude, getMissingProfileATFields } from "../services/profileAT.service.js";
import { validatePassword } from "../utils/password.js";

// REGISTRO DE CLIENTES NORMALES
export const register = async (req, res) => {
  try {
    const { email, password, name, lastName, documentType, documentNumber, role: roleFromBody, rol } = req.body;

    const normalizedRole = (roleFromBody || rol || "CLIENT").toString().toUpperCase();
    const role = normalizedRole === "CLIENTE" ? "CLIENT" : normalizedRole;

    // El documento es opcional en la base solo por los integrantes de la red de apoyo: acá se sigue exigiendo
    if (!email || !password || !name || !lastName || !documentType || !documentNumber) {
      return res.status(400).json({ error: "Faltan datos obligatorios." });
    }

    // Las cuentas de la red de apoyo se crean solo aceptando una invitación (POST /api/invitations/:token/accept)
    if (role === "SUPPORT" || role === "RED_APOYO") {
      return res.status(400).json({ error: "Las cuentas de la red de apoyo se crean desde la invitación del acompañante." });
    }

    const passwordCheck = validatePassword(password);
    if (passwordCheck.error) {
      return res.status(400).json({ error: passwordCheck.error, failedRules: passwordCheck.failedRules });
    }

    const emailToSave = email.trim().toLowerCase();

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: emailToSave }, { documentNumber }],
      },
    });

    if (existingUser) {
      return res.status(409).json({ error: "El email o el número de documento ya están registrados." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const verificationToken = crypto.randomBytes(32).toString("hex");

    // CORRECCIÓN APLICADA AQUÍ (ISOString)
    const tokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); 

    const newUser = await prisma.user.create({
      data: {
        email: emailToSave,
        password: hashedPassword,
        name,
        lastName,
        documentType,
        documentNumber,
        role,
        emailVerified: false,
        verificationToken,
        tokenExpiresAt,
      },
    });

    await enviarEmailVerificacion(newUser.email, verificationToken);

    const { password: _, verificationToken: __, resetTokenHash: ___, resetTokenExpiresAt: ____, ...userWithoutSensitiveData } = newUser;

    return res.status(201).json({
      message: "Usuario registrado con éxito. Por favor revisa tu correo para confirmar tu cuenta.",
      user: userWithoutSensitiveData,
    });
  } catch (error) {
    console.error("🔴 ERROR CRÍTICO EN REGISTER (CLIENTE):", error);
    return res.status(500).json({ error: "Error interno del servidor al registrar cliente." });
  }
};

// REGISTRO DE ACOMPAÑANTES TERAPÉUTICOS
export const registerAT = async (req, res) => {
  try {
    const { name, lastName, dateOfBirth, documentType, documentNumber, email, password } = req.body;
    const credencialFile = req.file;

    if (!email || !password || !name || !lastName || !documentType || !documentNumber || !dateOfBirth) {
      return res.status(400).json({ error: "Faltan datos obligatorios." });
    }

    if (!credencialFile) {
      return res.status(400).json({ error: "El documento de credenciales es obligatorio." });
    }

    // Antes de consultar la base y de subir la credencial a Cloudinary
    const passwordCheck = validatePassword(password);
    if (passwordCheck.error) {
      return res.status(400).json({ error: passwordCheck.error, failedRules: passwordCheck.failedRules });
    }

    const emailToSave = email.trim().toLowerCase();

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: emailToSave }, { documentNumber }],
      },
    });

    if (existingUser) {
      return res.status(409).json({ error: "El email o el número de documento ya están registrados." });
    }

    // 1. Subir el archivo en memoria (buffer) a Cloudinary
    const b64 = Buffer.from(credencialFile.buffer).toString("base64");
    const dataURI = `data:${credencialFile.mimetype};base64,${b64}`;

    const uploadResult = await cloudinary.uploader.upload(dataURI, {
      folder: "acompanantes_at/credenciales_registro",
      resource_type: "auto", // Soporta tanto PDF como imágenes (JPG, PNG)
    });

    // 2. Preparar credenciales y token
    const hashedPassword = await bcrypt.hash(password, 10);
    const verificationToken = crypto.randomBytes(32).toString("hex");
    const tokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    // 3. Crear Usuario + ProfileAT + DocumentAT con la URL de Cloudinary
    const newUser = await prisma.user.create({
      data: {
        email: emailToSave,
        password: hashedPassword,
        name,
        lastName,
        documentType,
        documentNumber,
        role: "AT",
        emailVerified: false,
        verificationToken,
        tokenExpiresAt,
        profileAT: {
          create: {
            dateOfBirth: new Date(`${dateOfBirth}T00:00:00Z`),
            documents: {
              create: {
                title: credencialFile.originalname,
                fileUrl: uploadResult.secure_url, // <-- URL HTTPS real de Cloudinary
              },
            },
          },
        },
      },
      include: {
        profileAT: {
          include: {
            documents: true,
          },
        },
      },
    });

    await enviarEmailVerificacion(newUser.email, verificationToken);

    const { password: _, verificationToken: __, resetTokenHash: ___, resetTokenExpiresAt: ____, ...userWithoutSensitiveData } = newUser;

    return res.status(201).json({
      message: "A.T. registrado con éxito. Por favor revisa tu correo para confirmar tu cuenta.",
      user: userWithoutSensitiveData,
    });
  } catch (error) {
    console.error("🔴 ERROR CRÍTICO EN REGISTER_AT:", error);
    return res.status(500).json({ error: "Error interno del servidor al registrar AT." });
  }
};

// El enlace del correo de verificación lo abre el navegador: en vez de mostrarle un JSON, se lo lleva al login del
// front con ?verificacion=ok | invalido | error para que vea el aviso. Quien pida JSON (Postman, tests con
// "Accept: application/json") sigue recibiendo la respuesta de siempre.
// FRONTEND_URL puede tener varias URLs separadas por coma (CORS): se usa la primera.
const frontendLoginUrl = (estado) =>
  `${(process.env.FRONTEND_URL || "http://localhost:5173").split(",")[0].trim().replace(/\/+$/, "")}/login?verificacion=${estado}`;

const verifyEmailResponse = (req, res, estado, status, body) => {
  if (req.accepts(["html", "json"]) === "json") return res.status(status).json(body);
  return res.redirect(303, frontendLoginUrl(estado));
};

export const verifyEmail = async (req, res) => {
  try {
    const { token } = req.query;

    if (!token || typeof token !== "string") {
      return verifyEmailResponse(req, res, "invalido", 400, { error: "Token de verificación no proporcionado." });
    }

    const user = await prisma.user.findFirst({
      where: {
        verificationToken: token,
        tokenExpiresAt: {
          gte: new Date(),
        },
      },
    });

    if (!user) {
      return verifyEmailResponse(req, res, "invalido", 400, { error: "El enlace de verificación es inválido o ha expirado." });
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        verificationToken: null,
        tokenExpiresAt: null,
      },
    });

    return verifyEmailResponse(req, res, "ok", 200, { message: "Correo confirmado exitosamente. Ya puedes iniciar sesión." });
  } catch (error) {
    console.error("🔴 ERROR EN VERIFY_EMAIL:", error);
    return verifyEmailResponse(req, res, "error", 500, { error: "Error al verificar el correo." });
  }
};

export const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "Faltan datos obligatorios." });
    }

    const emailToLogin = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: emailToLogin },
      include: {
        profileAT: { include: profileATCompletenessInclude },
      },
    });

    if (!user) {
      return res.status(401).json({ error: "Credenciales inválidas." });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({ error: "Credenciales inválidas." });
    }

    if (!user.emailVerified) {
      return res.status(403).json({
        error: "Debes confirmar tu correo electrónico antes de iniciar sesión.",
      });
    }

    if (user.role === "AT") {
      const statusAT = user.profileAT?.status;

      if (statusAT === "PENDING") {
        return res.status(403).json({
          code: "AT_PENDING",
          error: "Tu cuenta está en revisión. Te avisaremos cuando sea aprobada.",
        });
      }

      if (statusAT === "REJECTED") {
        return res.status(403).json({
          code: "AT_REJECTED",
          error: "Tu solicitud de registro como A.T. fue rechazada.",
        });
      }

      if (statusAT !== "APPROVED") {
        return res.status(403).json({ error: "Tu cuenta de A.T. no está habilitada." });
      }
    }

    const token = jwt.sign(
      { userId: user.id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "2h" }
    );

    const { password: _, verificationToken: __, resetTokenHash: ___, resetTokenExpiresAt: ____, profileAT, ...userWithoutPassword } = user;
    // _count solo sirve para calcular qué falta del perfil: no se manda
    const { _count, ...profileATData } = profileAT ?? {};

    // El front guarda el usuario en la sesión: así sabe, sin otro pedido, si tiene que avisarle al A.T. que complete su perfil
    const missingProfileFields = user.role === "AT" ? getMissingProfileATFields(profileAT) : [];

    return res.status(200).json({
      token,
      user: {
        ...userWithoutPassword,
        profileAT: profileAT ? profileATData : null,
        isProfileIncomplete: missingProfileFields.length > 0,
        missingProfileFields,
      },
    });
  } catch (error) {
    console.error("🔴 ERROR EN LOGIN:", error);
    return res.status(500).json({ error: "Error interno del servidor." });
  }
};

export const logout = (req, res) => {
  return res.status(200).json({ message: "Logout exitoso." });
};