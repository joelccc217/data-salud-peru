# Despliegue inicial

Proyecto: data-salud-peru. PostgreSQL: servicio postgres, base data_salud_peru. No publicar el puerto de la base ni el de la API.

1. Crear App api desde GitHub, rama main (después de merge), contexto raíz, Dockerfile apps/api/Dockerfile. Puerto 3000 interno. Variables DATABASE_URL (copiar URL interna de PostgreSQL), PUBLIC_ORIGIN (URL HTTPS exacta del frontend sin barra final), ADMIN_EMAIL, ADMIN_PASSWORD (12–256 caracteres, única). COOKIE_SECURE se deja sin definir en producción. La primera cuenta se crea al iniciar si no existe; cambiar variables no cambia contraseñas existentes. Retirar ADMIN_PASSWORD tras comprobar creación y reiniciar.
2. Crear App web desde el mismo repositorio, contexto raíz, Dockerfile apps/web/Dockerfile, puerto 80. API_UPSTREAM = hostname interno real del servicio api seguido de :3000 (verificar en Easypanel). Configurar dominio HTTPS. No introducir secretos en GitHub.
3. Configurar despliegue por push a main para ambos servicios mediante integración o webhook de Easypanel; guardar URLs de webhook como secretos. Verificar que un merge despliega ambos.
4. Verificar /api/health desde dominio público, login, recarga de sesión y logout. Activar backups de PostgreSQL.

Las migraciones se aplican al iniciar API dentro de una transacción. No existe registro público ni gestión de usuarios por ahora. El usuario de conexión a PostgreSQL debería ser dedicado y no superusuario antes de ampliar el servicio. Limitador inicial por IP observada por Fastify: detrás de Nginx puede agrupar usuarios, ajustar proxy confiable antes de uso amplio.
