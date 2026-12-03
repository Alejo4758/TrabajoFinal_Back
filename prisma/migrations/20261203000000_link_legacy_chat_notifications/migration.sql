-- Notificaciones de chat creadas antes de que el link identificara la conversación (enlace = '/chat').
-- Sin la conversación no se pueden marcar como leídas al abrir ese chat, así que se la completa: se busca el último
-- mensaje anterior a la notificación, de una conversación de la que el destinatario participa, cuyo remitente coincide
-- con el título ("Nuevo mensaje de <nombre> <apellidos>"). La notificación se crea milisegundos después del mensaje.
-- Las que no encuentran conversación (por ejemplo, si el destinatario ya no participa) quedan como estaban.
WITH matched AS (
  SELECT n.id, m.conv_id
  FROM "Notificacion" n
  JOIN LATERAL (
    SELECT msg.conv_id
    FROM "Mensaje" msg
    JOIN "Usuario" s ON s.id = msg.remitente_id
    JOIN "Conversacion_Usuario" cu ON cu.conv_id = msg.conv_id AND cu.usuario_id = n.usuario_id
    WHERE msg.remitente_id <> n.usuario_id
      AND n.titulo = 'Nuevo mensaje de ' || s.nombre || ' ' || s.apellidos
      AND msg."createdAt" <= n.creado_en
    ORDER BY msg."createdAt" DESC
    LIMIT 1
  ) m ON true
  WHERE n.tipo = 'CHAT_MENSAJE'
    AND n.enlace = '/chat'
)
UPDATE "Notificacion" n
SET "enlace" = '/chat?conversacion=' || matched.conv_id
FROM matched
WHERE n.id = matched.id;
