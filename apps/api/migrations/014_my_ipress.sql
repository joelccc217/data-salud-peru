-- "Mi IPRESS": establecimiento propio que la vista estratégica de Producción asistencial marca y compara.
-- Configuración única de la organización; un administrador la cambia desde la propia vista.
-- Valor inicial: WISAR Salud (00026966, I-3 privado, San Juan Bautista - Loreto), pendiente de confirmar.
CREATE TABLE IF NOT EXISTS my_ipress (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 ipress_code text NOT NULL CHECK (ipress_code ~ '^[0-9]{8}$'),
 label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
 updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO my_ipress(ipress_code,label) VALUES('00026966','WISAR Salud') ON CONFLICT(id) DO NOTHING;
