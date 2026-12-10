CREATE TABLE IF NOT EXISTS business_unit_mapping (
 label text PRIMARY KEY, unit text NOT NULL, updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);