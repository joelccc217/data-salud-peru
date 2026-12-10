CREATE TABLE commercial_groups (
 id text PRIMARY KEY, name text NOT NULL, included boolean NOT NULL DEFAULT true,
 active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX commercial_groups_name ON commercial_groups(lower(name)) WHERE active;
INSERT INTO commercial_groups(id,name,included) SELECT n,n,n NOT IN ('Por clasificar','Sin clasificar','Planes de cobertura general') FROM unnest(ARRAY['Consulta externa','Farmacia','Laboratorio','Imágenes','Chequeos','Procedimientos','Emergencia','Hospitalización','Cirugía','Odontología','Rehabilitación','Maternidad','Otros','Sin clasificar','Por clasificar','Planes de cobertura general','Hemodiálisis','Salud mental','Nutrición','Servicio social']) n;
INSERT INTO commercial_groups(id,name) SELECT DISTINCT unit,unit FROM business_unit_mapping ON CONFLICT DO NOTHING;
CREATE TABLE commercial_group_revision (id boolean PRIMARY KEY DEFAULT true CHECK(id), version integer NOT NULL DEFAULT 0);
INSERT INTO commercial_group_revision(id) VALUES(true);
CREATE TABLE commercial_monthly_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cut_id uuid NOT NULL REFERENCES accreditation_imports(id),
 month text NOT NULL CHECK(month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 filename text NOT NULL, sha256 text NOT NULL, original bytea NOT NULL,
 facts jsonb NOT NULL, total bigint NOT NULL, active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 UNIQUE(cut_id,month,sha256)
);
CREATE UNIQUE INDEX commercial_monthly_active ON commercial_monthly_imports(cut_id,month) WHERE active;
