# Sistema de diseño v1

Angular Material 20, tema oficial Material 3 Azure/Blue con densidad -2, Roboto, Material Icons. No hay tema propio de color. Única biblioteca visual adicional: ECharts (modular, vía ngx-echarts) para gráficos.

## Visualización
- Rankings: barra proporcional al primer valor bajo el nombre; el % exacto queda en su columna.
- Matrices: mapa de calor con `color-mix` sobre `--mat-sys-primary` (máximo 35 %) para mantener el contraste del texto.
- Series mensuales: barras ECharts; los meses sin reporte quedan vacíos y los botones de mes siguen disponibles para teclado. La sección Componentes disponible tras login es el catálogo de referencia; ejemplos ficticios.

## Responsive
Base móvil: una columna, menú superpuesto; a partir de 600 px dos columnas; a partir de 960 px navegación lateral persistente; 1440 px tres columnas; 1920 px cuatro columnas. Las tablas analíticas ocupan todo el ancho disponible y desplazan horizontalmente solo su región. Login de ancho limitado. Validar también 2560 px.

## Catálogo inicial
Botones, campos, selectores, fechas, checkbox, radio, toggle, tarjetas, tabs, expansión, diálogo, snackbar, chips, progreso, tabla con ordenamiento y paginación local. Los datos son de demostración, no fuentes oficiales. Los módulos reales podrán utilizar paginación de servidor cuando se incorporen.

## Validación
Compilar en CI. Tras desplegar: login, mostrar contraseña, menú móvil y escritorio, cierre de sesión, filtros y ordenamiento, diálogo, snackbar. Revisar teclado, zoom y resoluciones. No sustituir Material por estilos personalizados.

## Fechas y lectura
- Fechas visibles y campos de rango: DD-MM-AAAA; horas de auditoría en America/Lima. Meses sin día: nombre abreviado y año o MM-AAAA en campos. API/SQL conserva ISO AAAA-MM-DD. No usar la fecha de carga como periodo del dato. Validar límites inclusivos y fechas imposibles.
- Toda vista temporal nueva tiene filtro de rango desde/hasta y rango aplicado visible. Si la fuente no tiene fecha, mostrar acumulado del corte y no simular filtros. Mantener tablas legibles (texto de datos objetivo 15 px o mayor), números alineados, etiquetas explícitas, foco de teclado, cabecera fija y scroll local. Evitar pestañas duplicadas y componentes sin utilidad decisional.
