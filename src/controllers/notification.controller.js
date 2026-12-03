import { PrismaClient } from "@prisma/client";
import { markNotificationsAsReadByLink } from "../services/notification.service.js";
const prisma = new PrismaClient();

// 1. Obtener las últimas 20 notificaciones de un usuario y el contador de no leídas
// GET /api/notifications/user/:userId
export const getUserNotifications = async (req, res) => {
  const userId = Number(req.params.userId);

  try {
    const [notifications, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      prisma.notification.count({
        where: { userId, isRead: false },
      }),
    ]);

    res.json({ notifications, unreadCount });
  } catch (error) {
    console.error("Error en getUserNotifications:", error);
    res.status(500).json({ error: "Error al obtener notificaciones" });
  }
};

// 2. Marcar una notificación específica como leída
// PATCH /api/notifications/:id/read
export const markAsRead = async (req, res) => {
  const id = Number(req.params.id);

  try {
    const updated = await prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
    res.json(updated);
  } catch (error) {
    console.error("Error en markAsRead:", error);
    res.status(500).json({ error: "Error al marcar como leída" });
  }
};

// Marcar como leídas las notificaciones de un usuario que llevan a una página (el usuario entró a esa página)
// PATCH /api/notifications/user/:userId/read-by-link  body: { link }
// Responde { ids, unreadCount }: las que se marcaron y cuántas le quedan sin leer
export const markAsReadByLink = async (req, res) => {
  const userId = Number(req.params.userId);
  const link = req.body?.link;

  if (!Number.isInteger(userId) || typeof link !== "string" || !link.startsWith("/") || link.length > 500) {
    return res.status(400).json({ error: "Usuario o link inválido" });
  }

  const result = await markNotificationsAsReadByLink(req.app.get("io"), { userId, link });
  if (!result) {
    return res.status(500).json({ error: "Error al actualizar notificaciones" });
  }
  res.json(result);
};

// 3. Marcar todas las notificaciones de un usuario como leídas
// PATCH /api/notifications/user/:userId/read-all
export const markAllAsRead = async (req, res) => {
  const userId = Number(req.params.userId);

  try {
    await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    res.json({ message: "Todas las notificaciones marcadas como leídas" });
  } catch (error) {
    console.error("Error en markAllAsRead:", error);
    res.status(500).json({ error: "Error al actualizar notificaciones" });
  }
};