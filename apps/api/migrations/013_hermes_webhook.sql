-- Aviso de eventos de datos a Hermes Agent (webhook firmado). Configuración única y registro de entregas.
CREATE TABLE IF NOT EXISTS hermes_webhook (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 url text NOT NULL CHECK (url ~ '^https?://'),
 secret text NOT NULL CHECK (char_length(secret) >= 16),
 enabled boolean NOT NULL DEFAULT true,
 enabled_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS hermes_deliveries (
 event_key text PRIMARY KEY,
 event_type text NOT NULL,
 status text NOT NULL CHECK (status IN ('ok','error')),
 attempts int NOT NULL DEFAULT 1,
 http_status int,
 last_error text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hermes_deliveries_time_idx ON hermes_deliveries(updated_at DESC);
