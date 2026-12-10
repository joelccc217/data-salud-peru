-- V0.10: producción SUSALUD B1 (consulta externa: atenciones y atendidos), D1 (hospitalización por servicio: camas,
-- estancias, ingresos, egresos y fallecidos) y G (procedimientos por servicio). Mismo modelo de cortes que la 007:
-- un tipo + un mes + un departamento. Cada cifra puede venir como NE_0001/NE_0002 por separado: se guarda NULL
-- (sin dato), nunca cero.

UPDATE data_sources SET name='Producción asistencial de IPRESS (B1, B2, C2, D1, D2, E, G)',
 description='Archivos CSV (separador ;) mensuales de alcance nacional: consulta externa (B1), morbilidad en consulta ambulatoria (B2), emergencia (C2), hospitalización por servicio (D1), egresos hospitalarios (D2), partos (E) y procedimientos (G).'
WHERE id='susalud_produccion';

ALTER TABLE production_files DROP CONSTRAINT IF EXISTS production_files_kind_check;
ALTER TABLE production_files ADD CONSTRAINT production_files_kind_check CHECK(kind IN ('B1','B2','C2','D1','D2','E','G'));
ALTER TABLE production_imports DROP CONSTRAINT IF EXISTS production_imports_kind_check;
ALTER TABLE production_imports ADD CONSTRAINT production_imports_kind_check CHECK(kind IN ('B1','B2','C2','D1','D2','E','G'));

-- B1: por IPRESS, sexo y grupo de edad. Filas repetidas del archivo se suman.
CREATE TABLE IF NOT EXISTS production_outpatient (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 sexo smallint NOT NULL CHECK(sexo IN (1,2)),
 grupo_edad smallint NOT NULL CHECK(grupo_edad BETWEEN 1 AND 15),
 atenciones_medicas integer CHECK(atenciones_medicas>=0),
 atenciones_no_medicas integer CHECK(atenciones_no_medicas>=0),
 personas integer CHECK(personas>=0),
 PRIMARY KEY(import_id,ipress_code,sexo,grupo_edad)
);

-- Catálogo de Unidades Productoras de Servicios (UPS) con los nombres que publica SUSALUD en D1 y G.
CREATE TABLE IF NOT EXISTS health_services (
 code text PRIMARY KEY CHECK(code ~ '^[0-9]{6}$'), name text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

-- D1: por IPRESS y servicio de hospitalización. Camas y días-cama disponibles son existencias del servicio.
CREATE TABLE IF NOT EXISTS production_hospital_services (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 servicio text NOT NULL,
 ingresos integer CHECK(ingresos>=0), egresos integer CHECK(egresos>=0), estancias integer CHECK(estancias>=0),
 pacientes_cama integer CHECK(pacientes_cama>=0), fallecidos integer CHECK(fallecidos>=0),
 camas integer CHECK(camas>=0), dias_cama_disponible integer CHECK(dias_cama_disponible>=0),
 PRIMARY KEY(import_id,ipress_code,servicio)
);

-- Catálogo de procedimientos (CPMS/odontológicos) con los nombres que publica SUSALUD en G.
CREATE TABLE IF NOT EXISTS procedures (
 code text PRIMARY KEY, name text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

-- G: procedimientos por IPRESS, código y servicio que lo realizó. Filas repetidas se suman.
CREATE TABLE IF NOT EXISTS production_procedures (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 procedimiento text NOT NULL,
 servicio text NOT NULL,
 total integer CHECK(total>=0),
 PRIMARY KEY(import_id,ipress_code,procedimiento,servicio)
);
CREATE INDEX IF NOT EXISTS production_procedures_code ON production_procedures(import_id,procedimiento);
