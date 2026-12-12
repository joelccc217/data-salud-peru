# V0.9 — Producción asistencial SUSALUD (B2, C2, D2, E)

## Qué son los archivos
Exportaciones mensuales nacionales de SUSALUD, CSV UTF-8 separado por `;` (normalmente `.csv.gz`). Columnas comunes: año, mes, ubigeo, departamento, provincia, distrito, sector, categoría, código RENIPRESS (8 dígitos) y razón social.

| Tabla | Contenido | Medida | Oct-2026 nacional | Oct-2026 Loreto |
|---|---|---|---|---|
| B2 | Consulta ambulatoria por sexo, grupo de edad (1–15) y CIE-10 (solo código) | Atendidos | 2,13 M filas · 5,79 M atendidos · 5.309 IPRESS | 26.739 filas · 80.709 atendidos |
| C2 | Emergencia, mismas dimensiones + nombre CIE-10 | Atendidos | 525 mil filas · 1,13 M | 10.312 filas · 29.008 |
| D2 | Hospitalización, mismas dimensiones que C2 | Egresos | 130 mil filas · 201 mil | 1.971 filas · 2.901 |
| E | Partos por tipo (vaginal / cesárea) | Partos, nacidos vivos y muertos | 5.936 filas · 27.134 partos | 95 filas · 839 partos |

Loreto: 67 IPRESS listadas, 9 privadas (Clínica Ana Stahl concentra el 65 % de la consulta privada).

### Particularidades
- `NE_0001` / `NE_0002` reemplazan las cifras cuando la IPRESS no tiene dato del mes. Los diccionarios no explican la diferencia: se guardan tal cual como estado de reporte (`production_ipress.status`) y nunca como cero.
- En E hay filas con total de partos pero con `NE_000x` en tipo, vivos o muertos: el total se conserva, el tipo queda como 0 (no especificado) y vivos/muertos como vacío.
- Filas repetidas con la misma IPRESS, sexo, edad y diagnóstico se suman.
- Sexo y edad a veces vienen con cero inicial (`01`): se normalizan.
- CIE-10 con extensiones locales sin punto (`Z3592`) se aceptan tal cual. B2 no trae nombre: se toma del catálogo `cie10`, que llenan C2 y D2.
- C2 y D2 tienen la misma cabecera: el tipo se toma del nombre del archivo (`_C2_`, `_D2_`) o se indica explícitamente.

## Modelo (migración 007)
- Fuente `susalud_produccion` en `data_sources`.
- `production_files`: original una sola vez por SHA-256 (sirve para cargar más regiones después sin volver a descargar).
- `production_imports`: un corte = tabla + mes + departamento. Solo uno activo por combinación; un archivo nuevo reemplaza al activo (queda `replaced_by`), y restaurar uno anterior desactiva el vigente. Nunca se suman cortes.
- `production_ipress`: IPRESS del corte con nombre, sector, categoría, ubigeo y estado de reporte.
- `production_morbidity` (B2/C2/D2) y `production_births` (E): hechos tipados, sin jsonb.
- Catálogos: `ipress` gana `sector` y `ubigeo`; agrega IPRESS nuevas y completa vacíos sin sobrescribir lo que vino de acreditaciones. `geo_areas` recibe el ubigeo INEI (completa los existentes si el nombre coincide sin tildes). `cie10` con nombres de SUSALUD.

## Importar
Región por defecto: `PRODUCTION_REGIONS` (variable de entorno, por defecto `16` = Loreto). Acepta códigos o nombres separados por coma, o `todas`.

- **Pantalla**: Centro de datos → Producción SUSALUD. Elegir regiones, archivo, previsualizar y confirmar. Hasta 64 MB por archivo (el `.csv.gz` nacional de B2 pesa ~10 MB).
- **Terminal** (dentro del contenedor de la API):
  ```
  node dist/production-cli.js --regions loreto /ruta/Consulta_B2_Morbilidad_Ambulatorio_2026_10.csv.gz
  node dist/production-cli.js --regions todas --dry-run archivos/*.csv.gz
  ```
- **API**: `POST /api/produccion/preview` con el archivo como cuerpo `application/octet-stream` y `?filename=&regions=&kind=`; responde 202 `{job}` y deja el archivo en disco (`$TMPDIR/dsp-produccion`, 6 h). `POST /api/produccion/import?staged=&fingerprint=&filename=&regions=&kind=` (sin cuerpo) también responde 202 `{job}`. `GET /api/produccion/jobs/:id` da `queued|running|done|error`, cuántos hay delante y el resultado. Previsualizar e importar corren de a uno en segundo plano (B2 nacional usa ~1,6 GB de RAM) y no dependen del tiempo de espera del proxy.
- **Carga múltiple (web)**: se eligen o sueltan varios archivos; cada uno se previsualiza solo (tipo y mes por cabecera/nombre), un mismo tipo y mes repetido o ya cargado se omite, y un botón importa todos en serie. La cola vive en `ProductionUploads` (servicio raíz): sigue si se cambia de pantalla, muestra el avance en el título de la pestaña, vacía la caché GET y refresca matriz e historial tras cada corte, y avisa al terminar con un snackbar.

## Consultas
- `GET /api/produccion/resumen?kind=B2&from=2026-10&to=2026-10&region=16&sector=PRIVADO&ipress=` → total, ranking de IPRESS, 100 diagnósticos principales, sexo × grupo de edad, evolución mensual y cobertura de reporte. Para `E`: partos por tipo y % cesárea por IPRESS.
- `GET /api/produccion/cruce?from=&to=&region=16&sector=PRIVADO` → por IPRESS: consultas, emergencias, egresos, partos, cesáreas, estado de reporte por tabla y acreditaciones del mismo rango (vista consolidada sin filtros).

## Costos y límites medidos (PostgreSQL 16 local)
- Loreto, 4 tablas de un mes: 2 s, ~40 mil registros, < 10 MB.
- Nacional, 4 tablas de un mes: ~30 s, 2,6 M registros, ~450 MB de datos e índices por mes (≈5,4 GB por año). Leer el B2 nacional completo usa ~1,6 GB de RAM: para todo el país conviene la terminal o subir por bloques de regiones. Antes de cargar varios años nacionales hay que decidir particionado por mes o un almacén columnar.
- Originales: ~18 MB por mes (las 4 tablas comprimidas).

## Pantalla Producción asistencial (Análisis)
- Filtros: región, rango de meses cargados (desde/hasta) y sector (Privado por defecto). Rango aplicado visible.
- Tarjetas por servicio (B2, C2, D2, E): total del sector, % del total regional e IPRESS con dato; al pulsar una se cambia el servicio analizado.
- Participación por IPRESS en el servicio (% sobre todos los sectores de la región); al seleccionar una IPRESS el detalle se filtra.
- Detalle: diagnósticos principales (CIE-10) y pirámide sexo/edad para B2/C2/D2; % de cesáreas por IPRESS para E (los partos sin tipo informado no entran en el porcentaje).
- Servicio por sector de la región completa.
- Producción y acreditaciones por IPRESS con exportación CSV. `s/d` = marca NE_000x; `—` = no figura o sin registro.
- API adicional: `GET /api/produccion/panorama?from&to&region` (totales y estado de reporte por tabla y sector).

## Pendiente
- Confirmar con SUSALUD la diferencia entre `NE_0001` y `NE_0002`.

## V0.10 — B1, D1 y G (migración 008)
| Tabla | Contenido | Se guarda en | Oct-2026 nacional | Oct-2026 Loreto |
|---|---|---|---|---|
| B1 | Consulta externa por sexo y grupo de edad: atenciones médicas, no médicas y personas atendidas | `production_outpatient` | 140 mil filas | 1.208 filas · 154.190 atenciones |
| D1 | Hospitalización por servicio (UPS): ingresos, egresos, estancias, pacientes-cama, camas, días-cama disponibles y fallecidos | `production_hospital_services` | 7.681 filas | 114 filas · 3.271 egresos · 15 IPRESS con dato |
| G | Procedimientos por código y servicio que los realizó | `production_procedures` | 762 mil registros | 6.532 filas · 289.397 procedimientos |

- Cada cifra es una columna propia y puede ser `NULL` (NE_000x en esa columna): nunca cero. Una fila es "sin dato" solo si todas sus cifras son NE_000x.
- G trae nombres de procedimiento entre comillas con `;` y saltos de línea: el lector junta las líneas hasta cerrar las comillas.
- B1 trae a veces cifras como `544,00`: se aceptan si los decimales son cero.
- D1 repite a veces el mismo servicio en varias filas con las mismas camas: ingresos, egresos, estancias y fallecidos se suman; camas y días-cama se cuentan una vez por par distinto.
- Catálogos nuevos: `health_services` (UPS, de D1 y G) y `procedures` (de G).
- El diccionario D1 nombra `NRO_TOTAL_CAMAS_DISPONIB` la columna que el archivo publica como `DIAS_CAMA_DISPONIBLE`: se aceptan ambas.
- Se importan desde la misma pantalla y la misma terminal (`--kind B1|D1|G` opcional; se detectan por cabecera). La pantalla Producción asistencial sigue usando solo B2, C2, D2 y E.
- Nacional, las 3 tablas de un mes: 13 s, ~105 MB en BD (G ocupa 86 MB).

## V0.11 — C1 y análisis de B1, C1, D1 y G (migración 009)
- **C1** (emergencia: atenciones y atendidos por sexo y grupo de edad) se guarda en `production_emergency`. Oct-2026: 29.830 filas nacionales; Loreto 480 filas · 36.000 atenciones · 19.847 atendidos.
- **Producción asistencial** muestra una tarjeta por cada tabla cargada (B1, B2, C1, C2, D1, D2, E, G) y el detalle propio de cada una:
  - B1/C1: atenciones médicas y no médicas (B1), personas atendidas, atenciones por persona y pirámide por sexo y edad.
  - D1: camas (promedio mensual), % ocupación (pacientes-día ÷ días-cama), estancia media (estancias ÷ egresos), % mortalidad (fallecidos ÷ egresos) e ingresos; tabla por servicio. Cada cociente usa solo filas con ambas cifras informadas.
  - G: 100 procedimientos principales con nombre y servicio (UPS) que los realiza.
- `GET /api/produccion/resumen` acepta los 8 tipos. `/panorama` y `/cruce` suman todas las tablas; `/cruce` devuelve `values` (total por tabla), `camas` y estado por tabla.

## Rediseño para gerencia (entrega 1, dic-2026)

- **Cobertura**: las tarjetas contaban IPRESS × mes (D2, con 5 meses cargados, daba "67 de 298"). Ahora `/api/produccion/panorama` devuelve IPRESS distintas por tabla y sector (`listed`, `reported`; `sector` null = todos) y el ranking del indicador lista solo las IPRESS que figuran en sus archivos: "N listadas · M con reporte · K sin reporte".
- **Estados de una cifra**: `0` = cero reportado; *Sin reporte* = NE_0001/NE_0002 en todos los meses; *No listada* = no figura en el archivo; *Sin archivo* = la tabla no tiene archivo en el rango. Las tarjetas muestran "x de y meses con archivo" cuando falta alguno.
- **Participación**: denominador elegible junto al ranking (% de la región, % del sector elegido, % del grupo seleccionado) con la base numérica visible. El CSV exporta % y denominador.
- **Vista estratégica / General**: la estratégica abre en privados, B1 y con "mi IPRESS" marcada y comparada con las dos IPRESS de mayor volumen; la última vista se recuerda (localStorage `dsp.produccion.vista`, URL `vista`). Mi IPRESS es configuración de la organización (tabla `my_ipress`, migración 014; GET/PUT `/api/produccion/mi-ipress`, PUT solo admin). Valor inicial 00026966 (WISAR Salud), pendiente de confirmar.
- **Comparativa**: hasta 4 IPRESS (casillas del ranking, URL `comparar`), cifras de B1, B2, G y el indicador activo, % según el denominador y puesto en el ámbito.
- **Diagnósticos**: descripción CIE-10 en gráfico y tabla, búsqueda, y agrupación por capítulo calculada en el servidor con todos los códigos (`chapters`, `diagnosisCodes`); el top sigue limitado a 100 y se indica.
- **Descarga directa (SUSALUD)**: el botón "Descargar N faltantes de SUSALUD" de la matriz, el clic en una celda faltante o los enlaces pegados hacen que la API baje `http://datos.susalud.gob.pe/sites/default/files/<prefijo><AAAA>_<MM>.csv`, lo comprima a .csv.gz y lo pase por la misma cola (`POST /api/produccion/preview-url?url=`). Prefijos conocidos: B2 `Consulta_B2_Morbilidad_Ambulatorio_`, D2 `Consulta_D2_Hospitalizaciones_Morbilidad_`; los demás se aprenden del nombre original de cualquier archivo ya cargado (`production_files.filename`), por eso basta pegar un enlace o subir un archivo con su nombre de SUSALUD una vez por tabla. Un 404 se muestra como "No publicado" (omitido, no error). Solo se aceptan hosts de `SUSALUD_DATA_HOSTS`.

## Negocio hospitalario privado (D1 + D2, dic-2026)

En Producción asistencial, al elegir D1 o D2 (vista estratégica o general) aparece la sección **Negocio hospitalario privado** (`hospital-evolution.ts`, cargado con `@defer`). Todo se expresa en pacientes, camas y soles para una clínica privada que quiere llenarse: no hay comparación entre clínicas ni índices teóricos.

- `GET /api/produccion/mercado-hospitalario?from=&to=&region=16[&provincia=&sector=privado|minsa|essalud|otros&categoria=&servicio=&capitulo=&codigos=O82,K35]` devuelve `periods`, `windows` (últimos k meses frente a los k anteriores, k ≤ 3), `d1` por mes y grupo de sector (`null` = región), `diagnoses` (300 principales), `services` y `provinces` (capacidad por sector) y `packages` (egresos D2 por código, mes, sector y provincia de los códigos pedidos).
- Filtros en la URL: `hprov`, `hsec`, `hcat`, `hsvc`. Paquetes (nombre, CIE-10, precio, cuota) en localStorage `dsp.mercado.paquetes`; supuestos (inversión por cama, margen, ocupación objetivo, tarifa de convenio por día-cama) en `dsp.mercado.supuestos`.
- Modelo: mercado al mes = egresos D2 ÷ meses con archivo; tus pacientes = mercado × cuota; ingreso = pacientes × precio (× 12 al año). Camas = pacientes × estancia media privada ÷ (30,4 × ocupación objetivo). Inversión = camas × inversión por cama; recuperación = inversión ÷ (ingreso anual × margen).
- Desborde público = pacientes-día de MINSA/GORE/EsSalud por encima del 85 % de camas × días del mes, valorado a la tarifa de convenio (solo es ingreso con convenio SIS/EsSalud/IAFAS).
- Secciones: 6 cifras financieras, simulador de paquetes, ingreso mes a mes, desborde por servicio, provincias por ingreso posible y diagnósticos candidatos a paquete.
- NE_0001/NE_0002 y meses sin archivo son huecos, nunca cero. D2 cuenta un registro por diagnóstico.
