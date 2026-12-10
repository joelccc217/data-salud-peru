-- Catálogos de referencia nacionales: una sola versión vigente por fuente.
CREATE TABLE master_catalog_imports (
 kind text PRIMARY KEY CHECK (kind IN ('cie10','cobertura','cum','gtin','ean13')),
 filename text NOT NULL, sha256 text NOT NULL, fields text[] NOT NULL,
 records integer NOT NULL CHECK(records > 0), original_bytes bigint NOT NULL,
 loaded_at timestamptz NOT NULL DEFAULT now(), loaded_by text NOT NULL
);
CREATE TABLE master_catalog_rows (
 kind text NOT NULL REFERENCES master_catalog_imports(kind) ON DELETE CASCADE,
 row_no integer NOT NULL, code text NOT NULL, scope text NOT NULL DEFAULT '',
 match_code text NOT NULL, name text NOT NULL, attributes text[] NOT NULL,
 PRIMARY KEY(kind,row_no)
);
CREATE INDEX master_catalog_lookup ON master_catalog_rows(kind,match_code);
CREATE UNIQUE INDEX master_catalog_cie_unique ON master_catalog_rows(match_code) WHERE kind='cie10';
CREATE UNIQUE INDEX master_catalog_coverage_unique ON master_catalog_rows(scope,code) WHERE kind='cobertura';
