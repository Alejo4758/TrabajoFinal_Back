import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();

// Link de la notificación de un chat: abre esa conversación. También identifica la notificación de la conversación
// (ver upsertGroupedNotification y markNotificationsAsReadByLink)
export const chatLink = (conversationId) => `/chat?conversacion=${conversationId}`;

// Envía en vivo por WebSocket a la sala personal del destinatario
const emitNotification = (io, notification) => {
  if (io) io.to(`user_${notification.userId}`).emit("new_notification", notification);
};

export const createNotification = async (io, { userId, type, title, content, link = null }) => {
  try {
    const notification = await prisma.notification.create({
      data: {
        userId: Number(userId),
        type,
        title,
        content,
        link,
      },
    });

    emitNotification(io, notification);
    return notification;
  } catch (error) {
    console.error("Error al crear notificación:", error);
  }
};

// Avisos que se agrupan para no llenar la campana (por ejemplo, varios mensajes del mismo chat): si el usuario ya tiene
// uno SIN LEER del mismo tipo y con el mismo link, se actualiza ese y sube al principio; si no, se crea uno nuevo.
// El front reconoce la actualización porque llega con un id que ya tiene
export const upsertGroupedNotification = async (io, { userId, type, title, content, link }) => {
  try {
    const existing = await prisma.notification.findFirst({
      where: { userId: Number(userId), type, link, isRead: false },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    const notification = existing
      ? await prisma.notification.update({
          where: { id: existing.id },
          data: { title, content, createdAt: new Date() },
        })
      : await prisma.notification.create({
          data: { userId: Number(userId), type, title, content, link },
        });

    emitNotification(io, notification);
    return notification;
  } catch (error) {
    console.error("Error al crear o actualizar notificación:", error);
  }
};

// Marca como leídas las notificaciones sin leer con ese link (y de ese tipo, si se indica): por ejemplo, las de un chat
// cuando el usuario lo abre, o las de una sección cuando entra a verla. Le avisa en vivo al front qué ids cambiaron y
// cuántas le quedan sin leer, y devuelve lo mismo: { ids, unreadCount }. Si falla, devuelve null
export const markNotificationsAsReadByLink = async (io, { userId, type, link }) => {
  try {
    const unread = await prisma.notification.findMany({
      where: { userId, link, isRead: false, ...(type ? { type } : {}) },
      select: { id: true },
    });

    const ids = unread.map(({ id }) => id);
    if (ids.length > 0) {
      await prisma.notification.updateMany({ where: { id: { in: ids } }, data: { isRead: true } });
    }

    const unreadCount = await prisma.notification.count({ where: { userId, isRead: false } });
    if (io && ids.length > 0) io.to(`user_${userId}`).emit("notifications_read", { userId, ids, unreadCount });
    return { ids, unreadCount };
  } catch (error) {
    console.error("Error al marcar notificaciones como leídas:", error);
    return null;
  }
};
