# Contexto económico BCRP

Fuente: API pública BCRPData (`https://estadisticas.bcrp.gob.pe/estadisticas/series/api/{código}/json/{AAAA-M}/{AAAA-M}/esp`), sin clave.

- Tablas: `macro_series` (catálogo; `bcrp_name` guarda el nombre oficial devuelto por el BCRP para verificar el código) y `macro_values` (código, mes, valor). Migración 010.
- Solo series mensuales (código terminado en `M`). `n.d.` = sin dato: no se guarda, el gráfico muestra hueco.
- Sincronización: la API descarga a los 30 s de iniciar y revisa cada 12 h; solo baja series con más de 7 días sin actualizar. Desde 2015 (`BCRP_FIRST_YEAR`). `BCRP_SYNC=off` la desactiva; `BCRP_API_URL` permite apuntar a un espejo.
- Endpoints: `GET /api/macro?from&to` (sesión), `POST /api/macro/sync`, `POST /api/macro/series` {code,label,unit} y `POST /api/macro/series/:code/desactivar` (admin, registrados en `data_events` con fuente BCRP).
- UI: panel "Contexto económico" en Inicio, con el rango global. Los administradores actualizan, agregan o quitan series ahí mismo.
- Series iniciales: PN01270PM (IPC Lima), PN01273PM (inflación 12 meses), PN01210PM (tipo de cambio interbancario). Comprobar `bcrp_name` tras la primera descarga.
