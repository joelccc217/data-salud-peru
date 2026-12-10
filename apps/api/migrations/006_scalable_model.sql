-- V0.8: modelo preparado para varias fuentes, cobertura nacional y catálogos con IDs estables.
-- No elimina ni modifica datos existentes: agrega metadatos, columnas derivadas, catálogos y una vista consolidada.

CREATE TABLE IF NOT EXISTS data_sources (
 id text PRIMARY KEY CHECK(id ~ '^[a-z0-9_]{3,64}$'),
 name text NOT NULL, publisher text NOT NULL, url text, description text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO data_sources(id,name,publisher,url,description) VALUES(
 'susalud_acreditaciones','Registro Nacional de acreditación de asegurados (Mundo IPRESS)','SUSALUD',
 'https://bi.susalud.gob.pe/QvAJAXZfc/opendoc.htm?document=QV%20Produccion%2FSIG_SUSALUD.qvw&host=QVS%40servidor01106&anonymous=true',
 'Nueve exportaciones XLSX del tablero QlikView SIG_SUSALUD por corte de ubicación, año y filtros.'
) ON CONFLICT(id) DO NOTHING;
ALTER TABLE data_events ALTER COLUMN source SET DEFAULT 'susalud_acreditaciones';

-- Metadatos del corte: fuente, filtros declarados en QlikView, fecha de corte de la descarga y versión del parser.
ALTER TABLE accreditation_imports
 ADD COLUMN IF NOT EXISTS source_id text NOT NULL DEFAULT 'susalud_acreditaciones' REFERENCES data_sources(id),
 ADD COLUMN IF NOT EXISTS filters jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(filters)='object'),
 ADD COLUMN IF NOT EXISTS data_as_of date,
 ADD COLUMN IF NOT EXISTS parser_version text NOT NULL DEFAULT '1';
ALTER TABLE accreditation_imports
 ADD COLUMN IF NOT EXISTS filters_key text GENERATED ALWAYS AS (md5(filters::text)) STORED,
 ADD COLUMN IF NOT EXISTS scope_level text GENERATED ALWAYS AS (CASE WHEN region='NACIONAL' THEN 'nacional' WHEN province='' THEN 'region' WHEN district='' THEN 'provincia' ELSE 'distrito' END) STORED;
UPDATE accreditation_imports SET data_as_of=(created_at AT TIME ZONE 'America/Lima')::date WHERE data_as_of IS NULL;
ALTER TABLE accreditation_imports ALTER COLUMN data_as_of SET NOT NULL, ALTER COLUMN data_as_of SET DEFAULT ((now() AT TIME ZONE 'America/Lima')::date);
CREATE INDEX IF NOT EXISTS accreditation_imports_consolidation ON accreditation_imports(year,filters_key,data_as_of DESC,created_at DESC) WHERE active;

-- Columnas tipadas derivadas del jsonb: permiten índices normales y cruces con catálogos sin reescribir consultas actuales.
ALTER TABLE accreditation_facts
 ADD COLUMN IF NOT EXISTS ipress_code text GENERATED ALWAYS AS (dimensions->>'codigo') STORED,
 ADD COLUMN IF NOT EXISTS iafas_code text GENERATED ALWAYS AS (nullif(trim(dimensions->>'codigo_iafas'),'')) STORED,
 ADD COLUMN IF NOT EXISTS region text GENERATED ALWAYS AS (dimensions->>'region') STORED,
 ADD COLUMN IF NOT EXISTS periodo text GENERATED ALWAYS AS (coalesce(dimensions->>'periodo',left(dimensions->>'fecha',7))) STORED,
 ADD COLUMN IF NOT EXISTS fecha text GENERATED ALWAYS AS (dimensions->>'fecha') STORED,
 -- Unidad mínima que un corte más reciente reemplaza al consolidar: IPRESS si existe, si no región.
 ADD COLUMN IF NOT EXISTS merge_key text GENERATED ALWAYS AS (coalesce(dimensions->>'codigo',dimensions->>'region')) STORED;
CREATE INDEX IF NOT EXISTS accreditation_facts_ipress ON accreditation_facts(ipress_code,periodo) WHERE ipress_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS accreditation_facts_iafas ON accreditation_facts(iafas_code) WHERE iafas_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS accreditation_facts_merge ON accreditation_facts(import_id,kind,merge_key);

-- Catálogos maestros. Los nombres originales se conservan en los hechos; aquí vive la última versión conocida.
CREATE TABLE IF NOT EXISTS geo_areas (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 level text NOT NULL CHECK(level IN ('region','provincia','distrito')),
 region text NOT NULL, provincia text NOT NULL DEFAULT '', distrito text NOT NULL DEFAULT '',
 ubigeo text UNIQUE CHECK(ubigeo ~ '^[0-9]{2}([0-9]{2}([0-9]{2})?)?$'),
 CHECK((level='region' AND provincia='' AND distrito='') OR (level='provincia' AND provincia<>'' AND distrito='') OR (level='distrito' AND provincia<>'' AND distrito<>'')),
 UNIQUE(region,provincia,distrito)
);
CREATE TABLE IF NOT EXISTS ipress (
 code text PRIMARY KEY CHECK(code ~ '^[0-9]{8}$'),
 name text NOT NULL, categoria text, ambito text, region text, provincia text, distrito text, unidad_ejecutora text,
 first_period text, last_period text,
 source_import_id uuid REFERENCES accreditation_imports(id) ON DELETE SET NULL, source_as_of date,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ipress_geo ON ipress(region,provincia,distrito);
CREATE TABLE IF NOT EXISTS iafas (
 code text PRIMARY KEY, name text NOT NULL,
 source_import_id uuid REFERENCES accreditation_imports(id) ON DELETE SET NULL, source_as_of date,
 updated_at timestamptz NOT NULL DEFAULT now()
);

-- Actualiza catálogos con un corte (o con todos los activos si p_import es NULL).
-- Atributos: gana el corte con fecha de corte más reciente. Periodos: se amplían.
CREATE OR REPLACE FUNCTION refresh_accreditation_catalogs(p_import uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
 INSERT INTO geo_areas(level,region,provincia,distrito)
 SELECT DISTINCT v.level,v.region,v.provincia,v.distrito
 FROM accreditation_facts f JOIN accreditation_imports i ON i.id=f.import_id AND i.active
 CROSS JOIN LATERAL (VALUES
  ('region',coalesce(f.region,''),'',''),
  ('provincia',coalesce(f.region,''),coalesce(f.dimensions->>'provincia',''),''),
  ('distrito',coalesce(f.region,''),coalesce(f.dimensions->>'provincia',''),coalesce(f.dimensions->>'distrito',''))) v(level,region,provincia,distrito)
 WHERE (p_import IS NULL OR f.import_id=p_import) AND f.kind IN ('diaria','region','nivel','ejecutora')
  AND v.region NOT IN ('','NACIONAL') AND (v.level='region' OR v.provincia<>'') AND (v.level<>'distrito' OR v.distrito<>'')
 ON CONFLICT(region,provincia,distrito) DO NOTHING;

 INSERT INTO ipress AS t(code,name,categoria,ambito,region,provincia,distrito,unidad_ejecutora,first_period,last_period,source_import_id,source_as_of)
 SELECT DISTINCT ON (a.code) a.code,a.name,a.categoria,a.ambito,a.region,a.provincia,a.distrito,a.ejecutora,a.first_period,a.last_period,i.id,i.data_as_of
 FROM (
  SELECT g.import_id,g.ipress_code AS code,
   coalesce(max(g.dimensions->>'ipress') FILTER(WHERE g.kind='mensual'),max(g.dimensions->>'ipress') FILTER(WHERE g.kind='diaria'),
    max(g.dimensions->>'ipress') FILTER(WHERE g.kind='ejecutora'),max(g.dimensions->>'ipress') FILTER(WHERE g.kind='transaccion')) AS name,
   max(g.dimensions->>'categoria') FILTER(WHERE g.kind='diaria') AS categoria,
   CASE WHEN count(DISTINCT g.dimensions->>'ambito') FILTER(WHERE g.kind='transaccion')=1 THEN max(g.dimensions->>'ambito') FILTER(WHERE g.kind='transaccion') END AS ambito,
   coalesce(max(g.region) FILTER(WHERE g.kind='diaria'),max(g.region) FILTER(WHERE g.kind='ejecutora')) AS region,
   max(g.dimensions->>'provincia') FILTER(WHERE g.kind='diaria') AS provincia, max(g.dimensions->>'distrito') FILTER(WHERE g.kind='diaria') AS distrito,
   max(g.dimensions->>'ejecutora') FILTER(WHERE g.kind='ejecutora') AS ejecutora,
   min(g.periodo) FILTER(WHERE g.acreditaciones>0) AS first_period, max(g.periodo) FILTER(WHERE g.acreditaciones>0) AS last_period
  FROM accreditation_facts g
  WHERE (p_import IS NULL OR g.import_id=p_import) AND g.ipress_code ~ '^[0-9]{8}$'
  GROUP BY g.import_id,g.ipress_code
 ) a JOIN accreditation_imports i ON i.id=a.import_id AND i.active
 WHERE a.name IS NOT NULL
 ORDER BY a.code,i.data_as_of DESC,i.created_at DESC
 ON CONFLICT(code) DO UPDATE SET
  name=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN EXCLUDED.name ELSE t.name END,
  categoria=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.categoria,t.categoria) ELSE coalesce(t.categoria,EXCLUDED.categoria) END,
  ambito=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.ambito,t.ambito) ELSE coalesce(t.ambito,EXCLUDED.ambito) END,
  region=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.region,t.region) ELSE coalesce(t.region,EXCLUDED.region) END,
  provincia=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.provincia,t.provincia) ELSE coalesce(t.provincia,EXCLUDED.provincia) END,
  distrito=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.distrito,t.distrito) ELSE coalesce(t.distrito,EXCLUDED.distrito) END,
  unidad_ejecutora=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN coalesce(EXCLUDED.unidad_ejecutora,t.unidad_ejecutora) ELSE coalesce(t.unidad_ejecutora,EXCLUDED.unidad_ejecutora) END,
  first_period=least(t.first_period,EXCLUDED.first_period), last_period=greatest(t.last_period,EXCLUDED.last_period),
  source_import_id=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN EXCLUDED.source_import_id ELSE t.source_import_id END,
  source_as_of=greatest(t.source_as_of,EXCLUDED.source_as_of), updated_at=now();

 INSERT INTO iafas AS t(code,name,source_import_id,source_as_of)
 SELECT DISTINCT ON (f.iafas_code) f.iafas_code,trim(f.dimensions->>'iafas'),i.id,i.data_as_of
 FROM accreditation_facts f JOIN accreditation_imports i ON i.id=f.import_id AND i.active
 WHERE (p_import IS NULL OR f.import_id=p_import) AND f.kind IN ('producto','subcobertura') AND f.iafas_code IS NOT NULL AND nullif(trim(f.dimensions->>'iafas'),'') IS NOT NULL
 ORDER BY f.iafas_code,i.data_as_of DESC,i.created_at DESC
 ON CONFLICT(code) DO UPDATE SET
  name=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN EXCLUDED.name ELSE t.name END,
  source_import_id=CASE WHEN EXCLUDED.source_as_of>=t.source_as_of OR t.source_as_of IS NULL THEN EXCLUDED.source_import_id ELSE t.source_import_id END,
  source_as_of=greatest(t.source_as_of,EXCLUDED.source_as_of), updated_at=now();
END $fn$;
SELECT refresh_accreditation_catalogs(NULL);

-- Vista consolidada multi-corte para reportes con geografía (IPRESS o región).
-- Por año, combinación de filtros, tipo de reporte y unidad (IPRESS/región) se toma el corte activo más reciente
-- que la contiene; sus filas reemplazan por completo a las de cortes anteriores. Nunca se suman cortes.
-- producto, subcobertura y autoridad no tienen unidad geográfica estable y siguen consultándose por corte.
CREATE MATERIALIZED VIEW IF NOT EXISTS accreditation_facts_consolidated AS
WITH ranked AS (
 SELECT u.kind,u.import_id,u.merge_key,
  row_number() OVER(PARTITION BY i.year,i.filters_key,u.kind,u.merge_key ORDER BY i.data_as_of DESC,i.created_at DESC) AS rn
 FROM (SELECT DISTINCT import_id,kind,merge_key FROM accreditation_facts
       WHERE kind IN ('transaccion','mensual','diaria','ejecutora','region','nivel') AND merge_key IS NOT NULL) u
 JOIN accreditation_imports i ON i.id=u.import_id AND i.active
)
SELECT f.id,f.import_id,i.year,i.filters,i.filters_key,f.kind,f.merge_key,f.ipress_code,f.region,f.periodo,f.fecha,f.dimensions,f.acreditaciones,f.acreditados
FROM ranked r
JOIN accreditation_facts f ON f.import_id=r.import_id AND f.kind=r.kind AND f.merge_key=r.merge_key
JOIN accreditation_imports i ON i.id=f.import_id
WHERE r.rn=1;
CREATE UNIQUE INDEX IF NOT EXISTS accreditation_consolidated_id ON accreditation_facts_consolidated(id);
CREATE INDEX IF NOT EXISTS accreditation_consolidated_lookup ON accreditation_facts_consolidated(year,filters_key,kind,periodo);
CREATE INDEX IF NOT EXISTS accreditation_consolidated_ipress ON accreditation_facts_consolidated(ipress_code,periodo);
