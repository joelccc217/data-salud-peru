# Sistema de diseño v1

Angular Material 20, tema oficial Material 3 Azure/Blue, Roboto, Material Icons. No hay tema propio ni componentes visuales de terceros. La sección Componentes disponible tras login es el catálogo de referencia; ejemplos ficticios.

## Responsive
Base móvil: una columna, menú superpuesto; a partir de 600 px dos columnas; a partir de 960 px navegación lateral persistente; 1440 px tres columnas; 1920 px cuatro columnas. Las tablas analíticas ocupan todo el ancho disponible y desplazan horizontalmente solo su región. Login de ancho limitado. Validar también 2560 px.

## Catálogo inicial
Botones, campos, selectores, fechas, checkbox, radio, toggle, tarjetas, tabs, expansión, diálogo, snackbar, chips, progreso, tabla con ordenamiento y paginación local. Los datos son de demostración, no fuentes oficiales. Los módulos reales podrán utilizar paginación de servidor cuando se incorporen.

## Validación
Compilar en CI. Tras desplegar: login, mostrar contraseña, menú móvil y escritorio, cierre de sesión, filtros y ordenamiento, diálogo, snackbar. Revisar teclado, zoom y resoluciones. No sustituir Material por estilos personalizados.
