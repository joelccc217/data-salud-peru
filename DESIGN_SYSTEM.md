# Sistema de diseño v2 — Tema Esmeralda

Angular Material 20, Material 3 con densidad -2, Roboto y Material Icons. Base precompilada Azure/Blue y personalización central mediante las APIs públicas Sass de Material en `apps/web/src/density.scss`. Única biblioteca visual adicional: ECharts (modular, vía ngx-echarts) para gráficos.

## Visualización
- Rankings: barra proporcional al primer valor bajo el nombre; el % exacto queda en su columna.
- Matrices: mapa de calor con `color-mix` sobre `--mat-sys-primary` (máximo 35 %) para mantener el contraste del texto.
- Series mensuales: barras ECharts; los meses sin reporte quedan vacíos y los botones de mes siguen disponibles para teclado. La sección Componentes disponible tras login es el catálogo de referencia; ejemplos ficticios.

## Responsive
Base móvil: una columna, menú superpuesto; a partir de 600 px dos columnas; a partir de 960 px navegación lateral persistente; 1440 px tres columnas; 1920 px cuatro columnas. Las tablas analíticas ocupan todo el ancho disponible y desplazan horizontalmente solo su región. Login de ancho limitado. Validar también 2560 px.

## Catálogo inicial
Botones, campos, selectores, fechas, checkbox, radio, toggle, tarjetas, tabs, expansión, diálogo, snackbar, chips, progreso, tabla con ordenamiento y paginación local. Los datos son de demostración, no fuentes oficiales. Los módulos reales podrán utilizar paginación de servidor cuando se incorporen.

## Validación
Compilar en CI. Tras desplegar: login, mostrar contraseña, menú móvil y escritorio, cierre de sesión, filtros y ordenamiento, diálogo, snackbar. Revisar teclado, zoom y resoluciones. No sustituir componentes Material ni modificar clases internas.

## Fechas y lectura
- Fechas visibles y campos de rango: DD-MM-AAAA; horas de auditoría en America/Lima. Meses sin día: nombre abreviado y año o MM-AAAA en campos. API/SQL conserva ISO AAAA-MM-DD. No usar la fecha de carga como periodo del dato. Validar límites inclusivos y fechas imposibles.
- Toda vista temporal nueva tiene filtro de rango desde/hasta y rango aplicado visible. Si la fuente no tiene fecha, mostrar acumulado del corte y no simular filtros. Mantener tablas legibles (texto de datos objetivo 15 px o mayor), números alineados, etiquetas explícitas, foco de teclado, cabecera fija y scroll local. Evitar pestañas duplicadas y componentes sin utilidad decisional.

## Identidad y distribución
- Inspiración: claridad de Easypanel, sin copiar su marca. Tema claro: verde principal #00875F, selección #E5F5ED, fondo #F7F8FA, superficie #FFFFFF, texto #18221E y divisiones #E1E5E8. Usar tokens `--mat-sys-*` en los módulos, nunca nuevas paletas locales. El tema conserva colores de error de Material.
- Botones de 7 px de radio, tarjetas de 9 px, diálogos de 12 px; únicamente mixins públicos. Navegación blanca con grupos Análisis, Administración y Sistema, encabezado contextual y área de trabajo fluida.
- Tablas: texto 15 px, cabecera neutra, cifras a la derecha, foco visible, selección semántica, scroll dentro de la tabla. Evitar sombras decorativas y tarjetas innecesarias. Mostrar estados mediante texto o iconos además del color.
- Mantener el drill-down y los datos sin cambios durante actualizaciones visuales. Probar login, menú lateral y móvil, diálogos, tablas, gráficos, zoom y navegación por teclado. No introducir una nueva biblioteca visual ni tema por módulo.
