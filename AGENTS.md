# Reglas del proyecto

- Angular Material 20 y Angular CDK son las únicas bibliotecas de componentes visuales. Tema Material 3 Esmeralda, basado en azure-blue.css y personalizado solo mediante APIs públicas de Sass en `src/density.scss`. Roboto e iconos Material.
- Densidad compacta oficial: `src/density.scss` aplica `mat.theme((density: -2))`. Ajustar densidad, colores y formas solo ahí, con las APIs públicas de Material.
- Gráficos: ECharts mediante ngx-echarts, con imports modulares registrados en `src/app/charts.ts` (no importar `echarts` completo). Colores tomados de los tokens `--mat-sys-*` con `token()`. Todo gráfico tiene una tabla o controles accesibles equivalentes y no inventa valores: un mes sin reporte es un hueco, no cero.
- Las vistas pesadas se cargan con `@defer` en app.html para mantener el bundle inicial pequeño.
- No PrimeNG, Bootstrap, Tailwind, temas por módulo ni overrides de estilos internos Material, ::ng-deep o !important.
- CSS propio solo para layout, espaciado, comportamiento responsive y semántica; utilizar los tokens semánticos del tema central si se necesita color.
- Mobile first: probar 360, 600, 960, 1280, 1920 y 2560 px; contenido analítico sin max-width global; tablas con scroll local; formularios con ancho legible.
- Reutilizar shell estilo Easypanel y los patrones ya usados en las vistas (filtros `market-controls`, tarjetas `prod-kpi`, tablas `market-scroll`). La página demo Componentes se retiró en v0.8: no reintroducir catálogos con datos ficticios. No alterar autenticación o infraestructura para cambios visuales.
- No publicar secretos ni datos privados. Ejecutar npm run build en apps/web antes de merge.

## Fechas y lectura
- Fechas visibles y campos de rango: DD-MM-AAAA; horas de auditoría en America/Lima. Meses sin día: nombre abreviado y año o MM-AAAA en campos. API/SQL conserva ISO AAAA-MM-DD. No usar la fecha de carga como periodo del dato. Validar límites inclusivos y fechas imposibles.
- Toda vista temporal nueva tiene filtro de rango desde/hasta y rango aplicado visible. Si la fuente no tiene fecha, mostrar acumulado del corte y no simular filtros. Mantener tablas legibles (texto de datos objetivo 15 px o mayor), números alineados, etiquetas explícitas, foco de teclado, cabecera fija y scroll local. Evitar pestañas duplicadas y componentes sin utilidad decisional.
