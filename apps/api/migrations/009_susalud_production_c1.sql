-- V0.11: producción SUSALUD C1 (emergencia: atenciones y atendidos por sexo y grupo de edad). Mismo modelo de cortes.
-- NE_0001/NE_0002 en una cifra se guardan como NULL (sin dato), nunca cero.

UPDATE data_sources SET name='Producción asistencial de IPRESS (B1, B2, C1, C2, D1, D2, E, G)',
 description='Archivos CSV (separador ;) mensuales de alcance nacional: consulta externa (B1), morbilidad en consulta ambulatoria (B2), emergencia (C1), morbilidad en emergencia (C2), hospitalización por servicio (D1), egresos hospitalarios (D2), partos (E) y procedimientos (G).'
WHERE id='susalud_produccion';

ALTER TABLE production_files DROP CONSTRAINT IF EXISTS production_files_kind_check;
ALTER TABLE production_files ADD CONSTRAINT production_files_kind_check CHECK(kind IN ('B1','B2','C1','C2','D1','D2','E','G'));
ALTER TABLE production_imports DROP CONSTRAINT IF EXISTS production_imports_kind_check;
ALTER TABLE production_imports ADD CONSTRAINT production_imports_kind_check CHECK(kind IN ('B1','B2','C1','C2','D1','D2','E','G'));

CREATE TABLE IF NOT EXISTS production_emergency (
 import_id uuid NOT NULL REFERENCES production_imports(id) ON DELETE CASCADE,
 ipress_code text NOT NULL,
 sexo smallint NOT NULL CHECK(sexo IN (1,2)),
 grupo_edad smallint NOT NULL CHECK(grupo_edad BETWEEN 1 AND 15),
 atenciones integer CHECK(atenciones>=0),
 atendidos integer CHECK(atendidos>=0),
 PRIMARY KEY(import_id,ipress_code,sexo,grupo_edad)
);
