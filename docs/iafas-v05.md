# Mercado sanitario V0.5 — IAFAS

El selector de corte es común. Las vistas IAFAS y Subcoberturas / Productos no usan filtros de IPRESS, sector ni meses: consultan un endpoint independiente autenticado que devuelve ambos reportes agregados por nombre exacto y clasificación. No se equiparan códigos dudosos ni se cruzan reportes. No se presume que las acreditaciones sean prestaciones efectivas.

IAFAS: ranking de todo el corte con búsqueda, paginación, participación sobre el total del reporte; ficha del seleccionado, cinco clasificaciones principales, concentración top tres y detalle con búsqueda. La participación de una clasificación usa como denominador el total de la misma IAFAS y tipo de reporte. Los totales de productos y subcoberturas se presentan por separado. El ranking no excluye SIS u otros financiadores públicos.

Comparación: una fila por IAFAS, columnas configurables con etiquetas exactas de la fuente, ordenamiento, paginación, exportación de todas las filas filtradas. Los valores ausentes se muestran como guiones y se exportan vacíos. No son necesariamente cero. El total de fila incluye las clasificaciones no seleccionadas. La exportación de ficha incluye las clasificaciones filtradas.

UI: Material 3 Azure/Blue oficial; CSS únicamente para distribución, espaciado y semántica. En móvil ranking y ficha se apilan, en monitores grandes se muestran lado a lado. No hay cambios en migraciones, importaciones o credenciales.

Validación posterior a despliegue: elegir el corte Maynas 2026; buscar Rímac EPS en Subcoberturas, verificar total 10.333 y Consulta ambulatoria 6.893 según la captura previa; verificar Chequeo odontológico 384 y Emergencia médica 621. Cambiar a Productos sin sumar los totales. En comparador seleccionar Consulta ambulatoria y Chequeo odontológico, ordenar, exportar y verificar los denominadores. Cambiar corte, revisar móvil y escritorio. La disponibilidad de IPRESS × IAFAS × clasificación sigue pendiente de una fuente con esas dimensiones.