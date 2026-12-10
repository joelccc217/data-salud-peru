# Catálogos maestros — fase 1

Centro de datos → Catálogos maestros (solo administrador). Después del despliegue, seleccionar el catálogo, adjuntar el original, previsualizar y confirmar. Los archivos no forman parte de Git ni de la imagen Docker y no se guardan como binarios en PostgreSQL.

| Catálogo | Archivo inicial | Filas esperadas |
|---|---|---:|
| CIE10 | CATALOGO_CIE10_v2.csv | 13041 |
| Subtipo de cobertura | CATALOGO_SUBTIPO_COBERTURA_v2.csv | 1719 |
| CUM-SEPS | CATALOGO_PRODUCTO_CUM-SEPS_0.csv | 52590 |
| GTIN | CATALOGO_GTIN_v5.xlsx (hoja TS_GTIN) | 16744 |
| EAN13 | CATALOGO_EAN13_0.csv | 8922 |

Total: 93016 filas, 13496568 bytes originales. Referencias nacionales; no cambian los filtros territoriales de hechos asistenciales. Los archivos deben conservarse externamente para recuperación y eventual rollback. El sistema guarda hash SHA-256, nombre, tamaño, usuario, fecha, contador y campos, pero no el archivo original. Una actualización reemplaza el catálogo anterior de forma transaccional; no se duplican versiones. El tamaño físico de tablas e índices se mide en la nueva pestaña y en Almacenamiento. PostgreSQL puede retener espacio de filas eliminadas hasta autovacuum (reutilizable).

- Códigos como texto, conservando ceros; CIE10 permite coincidencia sin punto, con índice único para impedir multiplicar las atenciones.
- Cobertura: clave de tipo + subtipo. No se asigna automáticamente a los grupos comerciales existentes por texto ambiguo.
- CUM-SEPS contiene un código repetido con variantes; EAN13 contiene 51 filas adicionales respecto a códigos únicos. Se conservan variantes y se omiten solo filas idénticas tras limpiar espacios. No inferir equivalencia terapéutica ni autorización sanitaria vigente.
- CIE10 se integra en el resumen de producción; el catálogo de nombres preexistente sigue como respaldo. Los demás quedan consultables y disponibles para futuros cruces.
- SISMED, material médico y Observatorio DIGEMID quedan para fase 2. La carga de EAN13 no fusiona ni sobrescribe GTIN.

## Validación posterior al despliegue
1. Abrir Centro de datos → Catálogos maestros y comprobar que la migración se aplicó.
2. Cargar CIE10; comprobar 13041 filas y buscar A97.0 o A970. Comparar total de atenciones B2 antes y después: debe ser idéntico, con nombres enriquecidos.
3. Cargar cobertura y comprobar 1719 filas y búsqueda por subtipo; revisar el tipo asociado.
4. Cargar CUM-SEPS, GTIN y EAN13; comprobar cantidades, variantes y búsqueda por código, principio activo o registro sanitario.
5. Repetir previsualización de un archivo cargado: debe reconocer el mismo hash e impedir duplicarlo. Una actualización distinta requiere nueva confirmación.
6. Revisar tamaño físico y auditoría. No hay importación de datos en el merge.
