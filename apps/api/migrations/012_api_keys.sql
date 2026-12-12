-- Claves de API de solo lectura para agentes externos (Hermes Agent vía MCP). Solo se guarda el hash SHA-256.
CREATE TABLE IF NOT EXISTS api_keys (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
 key_hash text NOT NULL UNIQUE,
 prefix text NOT NULL,
 created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz,
 revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS api_keys_creator_idx ON api_keys(created_by);
