CREATE TABLE IF NOT EXISTS accreditation_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 region text NOT NULL, province text NOT NULL DEFAULT '', district text NOT NULL DEFAULT '',
 year integer NOT NULL CHECK(year BETWEEN 2000 AND 2100),
 fingerprint text NOT NULL UNIQUE,
 summaries jsonb NOT NULL, warnings jsonb NOT NULL,
 created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accreditation_scope_idx ON accreditation_imports(region,province,district,year,created_at DESC);
CREATE TABLE IF NOT EXISTS accreditation_files (
 import_id uuid NOT NULL REFERENCES accreditation_imports(id) ON DELETE CASCADE,
 kind text NOT NULL, filename text NOT NULL, sha256 text NOT NULL, original bytea NOT NULL,
 PRIMARY KEY(import_id,kind)
);
CREATE TABLE IF NOT EXISTS accreditation_facts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 import_id uuid NOT NULL REFERENCES accreditation_imports(id) ON DELETE CASCADE,
 kind text NOT NULL, dimensions jsonb NOT NULL,
 acreditaciones bigint NOT NULL CHECK(acreditaciones >= 0),
 acreditados bigint CHECK(acreditados >= 0)
);
CREATE INDEX IF NOT EXISTS accreditation_facts_lookup ON accreditation_facts(import_id,kind,id);
CREATE INDEX IF NOT EXISTS accreditation_facts_scope ON accreditation_facts(import_id,kind,(dimensions->>'ambito'),(dimensions->>'periodo'));
