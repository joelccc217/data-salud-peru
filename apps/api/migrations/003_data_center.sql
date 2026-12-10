ALTER TABLE accreditation_imports ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS data_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 created_at timestamptz NOT NULL DEFAULT now(),
 user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 actor text,
 source text NOT NULL DEFAULT 'SUSALUD / QlikView',
 action text NOT NULL,
 result text NOT NULL,
 import_id uuid REFERENCES accreditation_imports(id) ON DELETE SET NULL,
 details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS data_events_time_idx ON data_events(created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS storage_samples (
 day date PRIMARY KEY, database_bytes bigint NOT NULL, original_bytes bigint NOT NULL,
 facts_bytes bigint NOT NULL, sampled_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO data_events(created_at,user_id,actor,action,result,import_id,details)
SELECT i.created_at,i.created_by,u.email,'importar','exitoso',i.id,jsonb_build_object('historico',true,'archivos',i.summaries,'region',i.region,'provincia',i.province,'distrito',i.district,'anio',i.year)
FROM accreditation_imports i LEFT JOIN users u ON u.id=i.created_by
WHERE NOT EXISTS(SELECT 1 FROM data_events e WHERE e.import_id=i.id AND e.action='importar');
