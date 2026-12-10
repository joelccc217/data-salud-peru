-- V0.9: producción asistencial SUSALUD (tablas B2 consulta ambulatoria, C2 emergencia, D2 hospitalización, E partos).
-- Una importación = un tipo de tabla + un mes + un departamento (código ubigeo de 2 dígitos). Así se puede cargar
-- solo Loreto y luego el resto del país sin sumar cortes: un nuevo archivo del mismo mes y departamento reemplaza al activo.

INSERT INTO data_sources(id,name,publisher,url,description) VALUES(
 'susalud_produccion','Producción asistencial de IPRESS (B2, C2, D2, E)','SUSALUD',NULL,
 'Archivos CSV (separador ;) mensuales de alcance nacional: morbilidad en consulta ambulatoria (B2), emergencia (C2), egresos hospitalarios (D2) y partos (E).'
) ON CONFLICT(id) DO NOTHING;

-- Original tal como se descargó (normalmente .csv.gz nacional). Se guarda una sola vez aunque se importen varias regiones.
CREATE TABLE IF NOT EXISTS production_files (
 sha256 text PRIMARY KEY CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 kind text NOT NULL CHECK(kind IN ('B2','C2','D2','E')),
 period date NOT NULL CHECK(extract(day FROM period)=1),
 filename text NOT NULL, original bytea NOT NULL,
 created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id text NOT NULL DEFAULT 'susalud_produccion' REFERENCES data_sources(id),
 kind text NOT NULL CHECK(kind IN ('B2','C2','D2','E')),
 period date NOT NULL CHECK(extract(day FROM period)=1),
 region_code text NOT NULL CHECK(region_code ~ '^[0-9]{2}$'),
 region text NOT NULL,
 file_sha256 text NOT NULL REFERENCES production_files(sha256),
 parser_version text NOT NULL,
 rows_read integer NOT NULL, facts integer NOT NULL, total bigint NOT NULL,
 ipress_reported integer NOT NULL, ipress_not_reported integer NOT NULL,
 warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
 active boolean NOT NULL DEFAULT true,
 replaced_by uuid REFERENCES production_imports(id) ON DELETE SET NULL,
 created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
-- Nunca hay dos cortes activos para el mismo tipo, mes y departamento.
CREATE UNIQUE INDEX IF NOT EXISTS production_imports_active ON production_imports(kind,period,region_code) WHERE active;
CREATE INDEX IF NOT EXISTS production_imports_period ON production_imports(period,kind) WHERE active;

-- IPRESS listadas en el archivo para ese corte, con su estado de reporte. NE_0001 / NE_0002 son las marcas que
-- SUSALUD pone en lugar de cifras cuando la IPRESS no tiene datos del mes: se conservan tal cual, no se convierten en cero.
CREATE TABLE IF NOT EXISTS production_ipress (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL CHECK(ipress_code ~ '^[0-9]{8}$'),
 name text NOT NULL, sector text NOT NULL, categoria text NOT NULL,
 ubigeo text NOT NULL CHECK(ubigeo ~ '^[0-9]{6}$'), departamento text NOT NULL, provincia text NOT NULL, distrito text NOT NULL,
 status text NOT NULL CHECK(status IN ('reporto','NE_0001','NE_0002')),
 PRIMARY KEY(import_id,ipress_code)
);
CREATE INDEX IF NOT EXISTS production_ipress_code ON production_ipress(ipress_code);

-- B2, C2 y D2: atendidos (B2/C2) o egresos (D2) por IPRESS, sexo, grupo de edad y CIE-10. Filas repetidas del archivo se suman.
CREATE TABLE IF NOT EXISTS production_morbidity (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 sexo smallint NOT NULL CHECK(sexo IN (1,2)),
 grupo_edad smallint NOT NULL CHECK(grupo_edad BETWEEN 1 AND 15),
 cie10 text NOT NULL,
 atendidos integer NOT NULL CHECK(atendidos>=0),
 PRIMARY KEY(import_id,ipress_code,sexo,grupo_edad,cie10)
);
CREATE INDEX IF NOT EXISTS production_morbidity_cie10 ON production_morbidity(import_id,cie10);

-- E: partos por tipo (1 vaginal, 2 cesárea, 0 no especificado: el archivo trae total pero el tipo con marca NE_000x).
-- vivos/muertos quedan NULL cuando SUSALUD publica NE_000x en esas columnas aunque el total exista.
CREATE TABLE IF NOT EXISTS production_births (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 tipo_parto smallint NOT NULL CHECK(tipo_parto IN (0,1,2)),
 partos integer NOT NULL CHECK(partos>=0), vivos integer CHECK(vivos>=0), muertos integer CHECK(muertos>=0),
 PRIMARY KEY(import_id,ipress_code,tipo_parto)
);

-- Catálogo CIE-10 con los nombres que publica SUSALUD en C2/D2 (B2 solo trae el código).
CREATE TABLE IF NOT EXISTS cie10 (
 code text PRIMARY KEY, name text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

-- El catálogo IPRESS gana sector y ubigeo, que la producción trae explícitos.
ALTER TABLE ipress ADD COLUMN IF NOT EXISTS sector text, ADD COLUMN IF NOT EXISTS ubigeo text;

-- Actualiza ubigeo e IPRESS con un corte de producción. Las IPRESS nuevas se agregan; las existentes solo
-- reciben sector y ubigeo y completan atributos vacíos (los datos de acreditaciones no se sobrescriben).
CREATE OR REPLACE FUNCTION refresh_production_catalogs(p_import uuid) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE norm_from constant text:='ÁÉÍÓÚÜáéíóúü'; norm_to constant text:='AEIOUUaeiouu';
BEGIN
 CREATE TEMP TABLE IF NOT EXISTS _prod_geo(level text,region text,provincia text,distrito text,ubigeo text) ON COMMIT DROP;
 TRUNCATE _prod_geo;
 INSERT INTO _prod_geo
 SELECT DISTINCT v.* FROM production_ipress p CROSS JOIN LATERAL (VALUES
  ('region',p.departamento,'','',left(p.ubigeo,2)),
  ('provincia',p.departamento,p.provincia,'',left(p.ubigeo,4)),
  ('distrito',p.departamento,p.provincia,p.distrito,p.ubigeo)) v(level,region,provincia,distrito,ubigeo)
 WHERE p.import_id=p_import;
 -- Áreas ya creadas por acreditaciones (sin ubigeo): se completa el código si el nombre coincide sin tildes.
 UPDATE geo_areas g SET ubigeo=x.ubigeo FROM _prod_geo x
 WHERE g.ubigeo IS NULL AND g.level=x.level
  AND upper(translate(g.region,norm_from,norm_to))=upper(translate(x.region,norm_from,norm_to))
  AND upper(translate(g.provincia,norm_from,norm_to))=upper(translate(x.provincia,norm_from,norm_to))
  AND upper(translate(g.distrito,norm_from,norm_to))=upper(translate(x.distrito,norm_from,norm_to))
  AND NOT EXISTS(SELECT 1 FROM geo_areas o WHERE o.ubigeo=x.ubigeo);
 INSERT INTO geo_areas(level,region,provincia,distrito,ubigeo) SELECT level,region,provincia,distrito,ubigeo FROM _prod_geo ON CONFLICT DO NOTHING;

 INSERT INTO ipress AS t(code,name,categoria,region,provincia,distrito,sector,ubigeo)
 SELECT ipress_code,name,nullif(categoria,''),departamento,provincia,distrito,sector,ubigeo FROM production_ipress WHERE import_id=p_import
 ON CONFLICT(code) DO UPDATE SET
  sector=EXCLUDED.sector, ubigeo=EXCLUDED.ubigeo,
  categoria=coalesce(t.categoria,EXCLUDED.categoria), region=coalesce(t.region,EXCLUDED.region),
  provincia=coalesce(t.provincia,EXCLUDED.provincia), distrito=coalesce(t.distrito,EXCLUDED.distrito), updated_at=now();
END $fn$;
