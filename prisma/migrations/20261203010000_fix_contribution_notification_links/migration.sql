-- Los avisos de aportes al A.T. llevaban a la pestaña "Red de apoyo" (gestión de integrantes) en vez de a "Aportes".
-- Se corrige el link de los ya creados para que lleven a la pestaña correcta y se limpien al entrar a ella
UPDATE "Notificacion"
SET "enlace" = replace("enlace", '?tab=supportNetwork', '?tab=contributions')
WHERE "tipo" = 'RED_APORTE'
  AND "enlace" LIKE '/patient/%?tab=supportNetwork';
