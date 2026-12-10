# V0.8 — Modelo de datos escalable

## Qué cambia
- **Migraciones**: la API aplica en orden todos los archivos `apps/api/migrations/NNN_nombre.sql` que no estén en `schema_migrations`. Agregar una migración ya no requiere editar `index.ts`.
- **Fuentes** (`data_sources`): cada corte apunta a su fuente. Hoy existe `susalud_acreditaciones` (tablero Mundo IPRESS de SIG_SUSALUD). Las fuentes futuras se agregan aquí con su propio importador.
- **Metadatos del corte** (`accreditation_imports`): `filters` (filtros declarados en QlikView: género, ámbito, institución, IAFAS, transacción, nivel, categoría, unidad ejecutora), `data_as_of` (fecha de corte de la descarga, no el periodo del dato), `parser_version`, `scope_level` (nacional, región, provincia o distrito). Los cortes existentes toman como fecha de corte su fecha de carga en hora Perú y quedan sin filtros.
- **Columnas tipadas** en `accreditation_facts` derivadas del jsonb (`ipress_code`, `iafas_code`, `region`, `periodo`, `fecha`, `merge_key`), con índices. Las consultas actuales siguen funcionando sin cambios.
- **Catálogos**: `ipress` (código RENIPRESS de 8 dígitos), `iafas` (código SUSALUD) y `geo_areas` (región/provincia/distrito, con `ubigeo` opcional para completar con INEI). Se actualizan con cada importación; los atributos los define el corte con fecha de corte más reciente.
- **Vista consolidada** `accreditation_facts_consolidated`: une varios cortes del mismo año y los mismos filtros. Para cada tipo de reporte e IPRESS (o región, si el reporte no tiene IPRESS) toma solo el corte activo más reciente; nunca suma cortes. Así se pueden cargar regiones por separado o una descarga nacional, y una descarga nueva reemplaza a la anterior. Productos, subcoberturas y autoridad sanitaria no tienen geografía estable y se siguen consultando por corte. Se recalcula después de importar, desactivar o restaurar.
- **Cobertura**: `GET /api/data-center/coverage` lista por año, filtros y región cuántas IPRESS hay en la vista consolidada, periodos y fecha de corte.

## Importación
- Región vacía o `NACIONAL` = descarga de todo el país (no se exige que los reportes tengan una sola región).
- Límites configurables: `IMPORT_MAX_FILE_MB` (15 por defecto) e `IMPORT_MAX_ROWS` (250.000 por defecto). Nginx acepta hasta 200 MB por solicitud. El navegador valida 15 MB por archivo. Subir límites aumenta la memoria que usa la API al leer Excel.
- Filtros declarados: cortes con filtros diferentes se guardan y consolidan por separado. Descargar el mismo alcance con Género = Femenino y Género = Masculino permite análisis por sexo sin sumar con el corte sin filtros.
- Sin filtros, la huella de duplicados es la misma que antes.

## Pendiente (requiere decisión)
- Archivos originales en almacenamiento de objetos (MinIO/S3) en lugar de `bytea` en PostgreSQL.
- Ubigeo INEI y padrón RENIPRESS completo como fuentes de catálogo.
- Pasar las vistas de Mercado al modo consolidado (varias regiones o todo el país a la vez).
- Backups automáticos de PostgreSQL en Easypanel y usuario de base sin superusuario.

## Validación
Probado en PostgreSQL 16 local: corte provincial importado con la versión 0.7, migración 006 aplicada al iniciar, luego un corte nacional y uno con filtro Género. Se verificó backfill de metadatos, catálogos, que el nacional reemplaza al provincial en la vista consolidada, que al desactivarlo vuelve el provincial, que el filtrado queda separado, rechazo de duplicados, filtro desconocido y fecha de corte futura. En producción: revisar que la migración 006 termine (reescribe `accreditation_facts` una vez), abrir Mercado con el corte existente y comprobar que los totales no cambian.
