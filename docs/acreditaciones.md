# Acreditaciones QlikView (V0.3)

Se reconocen los nueve formatos de los Excel entregados: transacción, nivel, autoridad, unidad ejecutora, IPRESS mensual, región mensual, subcobertura, producto y diario. El reconocimiento usa las cabeceras originales (incluido el error de origen "Trasacción"). No depende del nombre del archivo.

Importación por corte: seleccionar nueve XLSX (máx. 2 MiB cada uno) con los mismos filtros; declarar región, provincia/distrito opcionales y año; revisar previsualización y confirmar. El servidor comprueba coincidencia de ubicación diaria, periodos mensuales y totales/diferencias; los filtros de origen que no figuran en archivos deben confirmarse manualmente.

Se guardan archivos originales y SHA-256, filas normalizadas por tipo, fecha de carga, observaciones y usuario. Un hash de alcance y nueve archivos impide reimportar una carga idéntica. Nuevas descargas son cortes separados, nunca se suman entre sí. Elegir un corte en el explorador; no existe consolidación automática de ubicaciones solapadas. Las IAFAS conservan códigos originales, incluso Others. No se inventa un cruce IPRESS-IAFAS.

No sumar acreditados de meses/IPRESS ni sumar acreditaciones entre tipos de reporte. Los guiones y vacíos representan ausencia de cantidad reportada, no prueba de cero real. Se preservan en los originales; el diario conserva cantidades positivas. Se usa el ámbito de transacciones por código IPRESS solo cuando es inequívoco. El importador requiere los nueve formatos de un mismo año; otros formatos y cargas parciales quedan fuera de esta versión.

Administradores pueden importar; usuarios autenticados pueden consultar. No se publican los Excel en GitHub. Validación pendiente de compilación y despliegue con los originales.
