-- Usuarios identificados por DNI (8 dígitos). El correo pasa a ser opcional; se exige al menos uno de los dos.
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS dni text UNIQUE CHECK (dni ~ '^[0-9]{8}$');
ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name text CHECK (char_length(full_name) BETWEEN 2 AND 120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at timestamptz;
ALTER TABLE users ADD CONSTRAINT users_login_present CHECK (email IS NOT NULL OR dni IS NOT NULL);
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS details jsonb;
