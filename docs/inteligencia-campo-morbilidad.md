# Inteligencia de campo y explorador de morbilidad
## Escáner
- Iniciar sesión en la aplicación HTTPS desde Android/iPhone/PC. Abrir Inteligencia de campo. Crear farmacia (nombre, distrito, dirección opcional) y una visita; cada usuario modifica solo sus visitas. Las observaciones son compartidas entre usuarios autenticados.
- Abrir cámara (permiso del navegador) o cargar una fotografía local. ZXing se importa bajo demanda. No se transmiten ni almacenan fotos o video. Alternativa: teclear el código o utilizar lector USB que actúe como teclado.
- Se valida el dígito de control GTIN-8/12/13/14 y se normaliza a 14 dígitos; se busca en GTIN y EAN13 mediante índice existente. QR/DataMatrix GS1 con AI 01 y Digital Link con /01/GTIN son reconocibles; no se abren URLs. Los QR genéricos o códigos inválidos requieren entrada manual del identificador numérico.
- Si hay variantes, se muestra la lista (GTIN preferente) y se selecciona una. Sin coincidencia, se registra nombre observado como manual, siempre con un GTIN válido. Buscar por nombre, principio activo o registro sanitario consulta GTIN/EAN13/CUM-SEPS; CUM-SEPS es referencia sin equivalencia automática.
- Confirmar presentación, unidades y precio observados. Precio y unidades opcionales; nunca se supone precio cero. Un registro por visita y GTIN: repetir actualiza la observación. El comparador muestra última observación por farmacia, no inventario real. Se conserva la historia de visitas. No se usan imágenes, GPS ni costos de compra.
- Los registros históricos almacenan código canónico y nombre observado para sobrevivir a reemplazos de catálogos. Sin duplicar el catálogo completo. Lote y vencimiento no se guardan en esta fase.

## Morbilidad
Vista independiente, usa B2 activo, región Loreto por defecto, hasta 36 meses por consulta, sector y grupo personalizado. Familias aproximadas por letra CIE10 (no clasificación oficial por capítulos completos), diagnóstico, IPRESS, distrito, sector, sexo y grupo etario. Un foco a la vez (seleccionar una fila y cambiar la dimensión); grupos personalizados por prefijos exactos, editables por administrador mediante mismo nombre, pueden solaparse y no deben sumarse. La cobertura de cruce distingue códigos y atendidos reconocidos. No hay datos inventados: solo meses de archivos activos; ausencia de hechos no equivale a cero. CSV de la página actual. No se cambian los totales ni se duplican los hechos B2.

## Pruebas a realizar después de CI y despliegue
1. Confirmar migración 091 y las dos nuevas opciones del menú. Comprobar que usuarios sin sesión reciben 401.
2. Probar cámara trasera en HTTPS con caja de medicamento real, permiso denegado, cierre de cámara y cambio de pantalla; fotografía y lector manual. Probar GTIN conocido, desconocido, dígito incorrecto, QR URL sin GTIN, GS1 con AI 01.
3. Crear farmacia de prueba y una visita. Guardar precio y presentación; volver a escanear el mismo GTIN, comprobar que no duplica el registro. Segunda farmacia/visita: comparar por envase y unidad. Comprobar que no se almacena foto ni se abre enlace.
4. Abrir morbilidad en Loreto; contrastar total de B2 con Producción asistencial para mismo rango y sector. Probar meses sin datos, selección de familia, filtro de grupo personalizado (M54,M17), cambio de dimensión y exportación.
5. Verificar almacenamiento en Centro de datos y revisar logs de API. No se requieren nuevas cargas de catálogos.
