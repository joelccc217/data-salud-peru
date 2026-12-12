# Data Salud Perú

Inteligencia de negocios para el sector privado de salud peruano.

V0.1.0: Angular, Fastify, PostgreSQL y autenticación. Sin módulos de negocio todavía.

[Guía de despliegue Easypanel](docs/easypanel.md) · [Modelo de datos V0.8](docs/modelo-datos-v08.md) · [Producción SUSALUD V0.9](docs/produccion-susalud-v09.md)

## Conexión con Hermes Agent (MCP)

La API expone un servidor MCP de solo lectura en `POST /api/mcp` (Streamable HTTP, respuestas JSON, sin estado). Un administrador crea la clave en **Centro de datos → Integraciones (Hermes)**; la clave completa se muestra una sola vez y se guarda solo su hash. En Hermes:

```yaml
# ~/.hermes/config.yaml  (la clave va en ~/.hermes/.env como DATA_SALUD_API_KEY=dsp_...)
mcp_servers:
  data_salud:
    url: "https://<dominio>/api/mcp"
    headers:
      Authorization: "Bearer ${DATA_SALUD_API_KEY}"
```

Herramientas: `catalogo_datos`, `indicadores`, `buscar_ipress`, `ficha_ipress`, `produccion_panorama`, `produccion_detalle`, `morbilidad`, `series_bcrp`. Cada una reutiliza el endpoint GET equivalente de la app. La clave actúa como usuario de consulta, solo en lecturas GET; deja de valer al revocarla o si su creador se desactiva o deja de ser administrador.

### Avisos de la app a Hermes (webhook)

En la misma pestaña se guarda la URL de una ruta webhook de Hermes (`https://<servidor>:8644/webhooks/<nombre>`) y su secreto. Cada 30 s la API revisa la auditoría y envía a Hermes, firmado con el esquema *Generic V2* (`X-Webhook-Timestamp` + `X-Webhook-Signature-V2` = HMAC-SHA256 de `<timestamp>.<cuerpo>`), los eventos `datos.importacion`, `datos.estado`, `bcrp.sincronizacion` y `bcrp.error`. El cuerpo trae `event_type`, `resumen`, `enlace`, `fuente`, `accion`, `resultado`, `actor`, `fecha` y `detalles`, que la plantilla `prompt` de la ruta puede usar. Cada entrega queda registrada en `hermes_deliveries` y los fallos se reintentan hasta 5 veces. El servidor de la app debe poder llegar a la URL de Hermes.

## Resúmenes con IA (Nous Portal)

Con `AI_API_KEY` y `AI_MODEL` en el servicio api, la Ficha IPRESS muestra el botón **Resumir con IA**. La API envía al modelo solo las cifras de la ficha (las mismas que ve el usuario) y le pide no inventar valores. Por defecto usa `https://inference-api.nousresearch.com/v1`. `AI_BASE_URL` permite usar el `hermes proxy` u otra API compatible con OpenAI. Variables y healthchecks: [docs/easypanel.md](docs/easypanel.md).
