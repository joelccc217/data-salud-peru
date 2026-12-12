# Despliegue inicial

Proyecto: data-salud-peru. PostgreSQL: servicio postgres, base data_salud_peru. No publicar el puerto de la base ni el de la API.

1. Crear App api desde GitHub, rama main (después de merge), contexto raíz, Dockerfile apps/api/Dockerfile. Puerto 3000 interno. Variables DATABASE_URL (copiar URL interna de PostgreSQL), PUBLIC_ORIGIN (URL HTTPS exacta del frontend sin barra final), ADMIN_EMAIL, ADMIN_PASSWORD (12–256 caracteres, única). COOKIE_SECURE se deja sin definir en producción. La primera cuenta se crea al iniciar si no existe; cambiar variables no cambia contraseñas existentes. Retirar ADMIN_PASSWORD tras comprobar creación y reiniciar.
2. Crear App web desde el mismo repositorio, contexto raíz, Dockerfile apps/web/Dockerfile, puerto 80. API_UPSTREAM = hostname interno real del servicio api seguido de :3000 (verificar en Easypanel). Configurar dominio HTTPS. No introducir secretos en GitHub.
3. Configurar despliegue por push a main para ambos servicios mediante integración o webhook de Easypanel; guardar URLs de webhook como secretos. Verificar que un merge despliega ambos.
4. Verificar /api/health desde dominio público, login, recarga de sesión y logout. Activar backups de PostgreSQL.

Las migraciones se aplican al iniciar API dentro de una transacción. No existe registro público ni gestión de usuarios por ahora. El usuario de conexión a PostgreSQL debería ser dedicado y no superusuario antes de ampliar el servicio. Limitador inicial por IP observada por Fastify: detrás de Nginx puede agrupar usuarios, ajustar proxy confiable antes de uso amplio.

## Variables de entorno (servicio api)

| Variable | Obligatoria | Uso |
|---|---|---|
| `DATABASE_URL` | sí | URL interna de PostgreSQL. |
| `PUBLIC_ORIGIN` | sí | URL HTTPS exacta del frontend, sin barra final. También se usa en los enlaces que se envían a Hermes. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | solo la primera vez | Crean el primer administrador. |
| `COOKIE_SECURE` | no | Sin definir en producción. `false` solo en pruebas locales por HTTP. |
| `PRODUCTION_REGIONS` | no | Regiones que importa la CLI de producción (por defecto `16`, Loreto). |
| `SUSALUD_DATA_URL` | no | Origen de la descarga directa de producción (por defecto `http://datos.susalud.gob.pe`). |
| `SUSALUD_DATA_HOSTS` | no | Hosts permitidos para enlaces pegados, separados por coma (por defecto `datos.susalud.gob.pe`). |
| `SUSALUD_MAX_DOWNLOAD_MB` | no | Tamaño máximo del CSV descargado sin comprimir (por defecto 1500). |
| `BCRP_SYNC` | no | `off` desactiva la sincronización automática BCRP. `BCRP_API_URL` y `BCRP_FIRST_YEAR` la ajustan. |
| `AI_API_KEY` | no | Clave de Nous Portal (portal.nousresearch.com → API Keys). Activa el botón "Resumir con IA" de la ficha IPRESS. |
| `AI_MODEL` | con `AI_API_KEY` | ID del modelo. Si falta, el error de la ficha lista los modelos disponibles. |
| `AI_BASE_URL` | no | Por defecto `https://inference-api.nousresearch.com/v1`. Puede apuntar al `hermes proxy` u otra API compatible con OpenAI. |

Servicio web: `API_UPSTREAM` (hostname interno del servicio api con `:3000`).

## Healthchecks

Las dos imágenes declaran `HEALTHCHECK`. La API consulta `/api/health` (que verifica PostgreSQL) cada 30 s, con 60 s de gracia al iniciar para las migraciones. La web comprueba que Nginx responde. EasyPanel muestra el estado y reinicia el contenedor si falla tres veces seguidas.

## Hermes Agent en el mismo VPS

- Hermes lee la app por MCP en `https://<dominio de la app>/api/mcp`, con una clave creada en Centro de datos → Integraciones (Hermes).
- La app avisa a Hermes en `http://<IP del VPS>:8644/webhooks/<ruta>`: en el compose de Hermes se publica el puerto `8644:8644` y se define `WEBHOOK_ENABLED=true`. Los avisos van firmados con HMAC y Hermes rechaza los que no tienen firma.
