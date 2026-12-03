import { PrismaClient } from "@prisma/client";
import { getOrCreateDirectConversation } from "../services/conversation.service.js";
import { markNotificationsAsReadByLink, chatLink } from "../services/notification.service.js";
const prisma = new PrismaClient();

// 1. Obtener todas las conversaciones de un usuario (Bandeja de entrada)
// GET /api/users/:userId/conversations
export const getUserConversations = async (req, res) => {
  const userId = Number(req.params.userId);

  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        users: {
          some: {
            userId: userId,
            leftAt: null, // Solo conversaciones activas del usuario
          },
        },
      },
      include: {
        users: {
          include: {
            // Solo los datos que muestra el chat: nombre completo y foto de perfil (null si no subió ninguna)
            user: { select: { id: true, name: true, lastName: true, email: true, profilePicture: true } },
          },
        },
        messages: {
          where: { deletedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1, // Trae el último mensaje para el preview lateral
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    res.json(conversations);
  } catch (error) {
    console.error("Error en getUserConversations:", error);
    res.status(500).json({ error: "Error al obtener conversaciones" });
  }
};

// 2. Obtener el historial de mensajes de una conversación
// GET /api/conversations/:convId/messages
export const getConversationMessages = async (req, res) => {
  const conversationId = Number(req.params.convId);

  try {
    const messages = await prisma.message.findMany({
      where: {
        conversationId: conversationId,
        deletedAt: null,
      },
      include: {
        sender: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    // Se invierte para que en React el más antiguo quede arriba y el nuevo abajo
    res.json(messages.reverse());
  } catch (error) {
    console.error("Error en getConversationMessages:", error);
    res.status(500).json({ error: "Error al obtener los mensajes" });
  }
};

// Marcar una conversación como leída por un usuario
// PATCH /api/conversations/:convId/read  body: { userId }
// Mueve lastReadAt al momento actual: los mensajes sin leer se cuentan desde esa fecha
export const markConversationAsRead = async (req, res) => {
  const conversationId = Number(req.params.convId);
  const userId = Number(req.body?.userId);

  if (!Number.isInteger(conversationId) || !Number.isInteger(userId)) {
    return res.status(400).json({ error: "Conversación o usuario inválido" });
  }

  try {
    const { count } = await prisma.conversationUser.updateMany({
      where: { conversationId, userId, leftAt: null },
      data: { lastReadAt: new Date() },
    });

    if (count === 0) {
      return res.status(404).json({ error: "El usuario no participa de esta conversación" });
    }

    // Lo que ya leyó en el chat deja de figurar como no leído en la campana
    await markNotificationsAsReadByLink(req.app.get("io"), {
      userId,
      type: "CHAT_MESSAGE",
      link: chatLink(conversationId),
    });

    res.status(204).end();
  } catch (error) {
    console.error("Error en markConversationAsRead:", error);
    res.status(500).json({ error: "Error al marcar la conversación como leída" });
  }
};

// 3. Crear o abrir un chat 1 a 1 entre dos usuarios
// POST /api/conversations/direct
export const getOrCreateDirectChat = async (req, res) => {
  const { myUserId, targetUserId } = req.body;
  const userA = Number(myUserId);
  const userB = Number(targetUserId);

  try {
    // Busca el chat directo existente o lo crea con ambos usuarios en Conversacion_Usuario
    const conversation = await getOrCreateDirectConversation(prisma, userA, userB);

    res.json(conversation);
  } catch (error) {
    console.error("Error en getOrCreateDirectChat:", error);
    res.status(500).json({ error: "No se pudo crear la conversación" });
  }
};