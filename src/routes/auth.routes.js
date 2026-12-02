import { Router } from "express";
import rateLimit from "express-rate-limit";
import { register, registerAT, login, logout, verifyEmail } from "../controllers/auth.controller.js";
import { forgotPassword, checkResetToken, resetPassword, changePassword } from "../controllers/password.controller.js";
import { verifyToken } from "../middlewares/auth.middleware.js";
import upload from "../middlewares/upload.middleware.js";

// Límite de pedidos por IP para las rutas de contraseña: que no se puedan probar tokens ni contraseñas a ciegas,
// ni usar "olvidé mi contraseña" para llenarle la casilla de correos a alguien. En memoria (por proceso),
// igual que el de las invitaciones (src/routes/invitation.routes.js)
const limitReached = (req, res) =>
  res.status(429).json({ error: "Hiciste muchos pedidos seguidos. Esperá unos minutos e intentá nuevamente.", code: "rate_limited" });

const WINDOW_MS = 15 * 60 * 1000;
const limiter = (limit) => rateLimit({ windowMs: WINDOW_MS, limit, standardHeaders: "draft-7", legacyHeaders: false, handler: limitReached });

const forgotLimiter = limiter(5);
const resetViewLimiter = limiter(30);
const resetLimiter = limiter(10);
const changeLimiter = limiter(10);

const router = Router();

// Registro normal (Clientes)
router.post("/register", register);

// Registro de AT con subida de archivo (El nombre "credentials" debe coincidir con el del frontend)
router.post("/register-at", upload.single("credentials"), registerAT);

// Rutas de sesión y verificación
router.get("/verify-email", verifyEmail);
router.post("/login", login);
router.post("/logout", logout);

// Olvidé mi contraseña (sin sesión): pedir el enlace, revisar que siga vigente y elegir la contraseña nueva
router.post("/forgot-password", forgotLimiter, forgotPassword);
router.get("/reset-password/:token", resetViewLimiter, checkResetToken);
router.post("/reset-password/:token", resetLimiter, resetPassword);

// Cambiar la contraseña (con sesión): pide la actual
router.post("/change-password", changeLimiter, verifyToken, changePassword);

export default router;
