# V0.4 — Centro de datos y mercado sanitario

## Administración
Solo administradores pueden ver archivos, responsables, auditoría, tamaños y cambiar estado. La migración 003 conserva las cargas existentes y reconstruye únicamente sus eventos exitosos conocidos. No recupera intentos históricos no registrados. Las nuevas previsualizaciones e importaciones que alcanzan el manejador autenticado registran éxito, rechazo o duplicado; errores SQL durante el guardado también se registran si PostgreSQL está disponible. No se registra el contenido base64 ni contraseñas. Descargas exitosas y cambios de estado quedan auditados. Desactivar es reversible; no borra datos ni libera espacio. El corte desactivado queda fuera de las consultas analíticas. No se ofrece borrado físico.

El tamaño de PostgreSQL y de relaciones se mide directamente. Los originales son bytes lógicos, no una partición del tamaño físico. Las muestras se toman al consultar el centro, una por día de Perú; no hay monitor de disco ni backups. No se requiere cambiar credenciales ni infraestructura.

## Mercado
Cada análisis utiliza un solo corte activo. Mensual es la fuente base para IPRESS; diaria cuando se solicita geografía, categoría, día o semana. No se suman ambas fuentes. Los totales pueden diferir por las discrepancias de origen. Las fechas de cobertura son la primera y última con registros positivos, no una certificación de completitud. Los acreditados se muestran únicamente en detalle mensual, nunca se agregan.

Participación y concentración se calculan respecto del filtro aplicado, no de todas las prestaciones privadas. Financiadores usan todo el corte, sin filtro de IPRESS ni mes. Productos y subcoberturas son vistas alternativas. No se inventa el cruce. Tabla dinámica: filas por IPRESS, distrito, provincia, categoría o ámbito; columnas por día, semana, mes, trimestre o total; CSV; límite de 50.000 celdas agrupadas. No se consolidan territorios o cortes superpuestos.

## Validación
Compilar ambos servicios; desplegar API antes de WEB si se hace manualmente. Abrir centro y verificar el corte previo, responsable y tamaños; comprobar descarga, rechazo de duplicado y desactivación/restauración de una carga de prueba; comprobar el total mensual privado de Maynas (48.004 según la carga mostrada), tabla dinámica y diferencias diaria/mensual. No recargar originales si ya existen.
