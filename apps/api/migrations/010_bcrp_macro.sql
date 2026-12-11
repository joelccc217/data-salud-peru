-- Series macroeconómicas del BCRP (API pública BCRPData, sin clave). Contexto para leer la producción y el mercado de salud.
CREATE TABLE IF NOT EXISTS macro_series (
 code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2}[0-9]{5}[A-Z]{2}$'),
 label text NOT NULL,
 unit text NOT NULL,
 topic text NOT NULL DEFAULT 'general',
 bcrp_name text,
 active boolean NOT NULL DEFAULT true,
 sort int NOT NULL DEFAULT 100,
 last_fetch_at timestamptz,
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS macro_values (
 code text NOT NULL REFERENCES macro_series(code) ON DELETE CASCADE,
 period date NOT NULL CHECK (extract(day FROM period)=1),
 value numeric NOT NULL,
 PRIMARY KEY (code, period)
);
-- Series mensuales nacionales; el nombre oficial (bcrp_name) se guarda en cada sincronización para verificar el código.
INSERT INTO macro_series(code,label,unit,topic,sort) VALUES
 ('PN01270PM','IPC Lima Metropolitana','índice','precios',10),
 ('PN01273PM','Inflación anual','% 12 meses','precios',20),
 ('PN01210PM','Tipo de cambio interbancario','S/ por US$','cambio',30)
ON CONFLICT (code) DO NOTHING;
