# Precios de compra (Kairos y proveedores)

Vista `/precios` (menú Compras). Carga solo para administradores, consulta para todos.

## Formato del archivo (JSON, máx. 8 MB)
- `fecha_extraccion` (AAAA-MM-DD, obligatoria): fecha del dato. No puede ser futura.
- `moneda`: solo `PEN`.
- `kairos`: lista con `producto`, `laboratorio`, `droga`, `accion`, `tipo` ("Venta libre"), `presentacion`, `pvf`, `pps`, `fecha_mostrada`, `alerta`.
- Una clave por proveedor (`dimexa`, `quimica_suiza`, ...) con `fichas`: `codigo`, `producto`, `linea`, `molecula`, `categoria`, `masterpack`, `indica_receta`, `vencimiento_minimo` (AAAA-MM), `precio`, `precio_tachado`, `precio_ce`, `escalas[]` (`desde`, `precio_unitario`, `precio_ce`, `descuento_pct`), `bonificaciones[]` (`cantidad_requerida`, `cantidad_bonificada`, `producto`), `alerta`. Un proveedor nuevo se crea al cargar.
- `carritos`, `resumen`, `notas` y `sha256_por_archivo` se ignoran.

## Reglas
- Cada archivo se guarda una vez (sha256) y nada se sobrescribe: el precio vigente de cada producto es el de la extracción más reciente que lo trae; la anterior da la variación en S/ y %.
- Los ids `K...` de Kairos son internos del archivo; la clave estable es laboratorio + producto + presentación normalizados.
- Kairos y proveedor solo se comparan cuando un administrador vincula la misma presentación (se sugieren las de la misma molécula).
- Margen vs PPS = PPS − precio (crédito). Bonificación N+M: costo por unidad = precio × N / (N + M), sujeta a disponibilidad.
- Eliminar una carga devuelve los precios a la carga anterior.

Tablas: `suppliers`, `price_files`, `price_lists`, `kairos_prices`, `supplier_prices`, `price_links` (migración 015).
