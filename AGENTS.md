# Reglas del proyecto

- Angular Material 20 y Angular CDK son las únicas bibliotecas de componentes visuales. Tema oficial precompilado azure-blue.css sin modificaciones. Roboto e iconos Material.
- No PrimeNG, Bootstrap, Tailwind, temas personalizados ni overrides de estilos internos Material, ::ng-deep o !important.
- CSS propio solo para layout, espaciado, comportamiento responsive y semántica; utilizar tokens oficiales si se necesita color.
- Mobile first: probar 360, 600, 960, 1280, 1920 y 2560 px; contenido analítico sin max-width global; tablas con scroll local; formularios con ancho legible.
- Reutilizar shell y patrones del catálogo Componentes. Añadir ejemplos funcionales antes de generalizar patrones nuevos. No alterar autenticación o infraestructura para cambios visuales.
- No publicar secretos ni datos privados. Ejecutar npm run build en apps/web antes de merge.
