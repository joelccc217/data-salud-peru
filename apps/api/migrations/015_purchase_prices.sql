-- Precios de compra por proveedor (Dimexa y los que vengan) y precio de referencia Kairos.
-- Cada archivo cargado es una "lista" fechada; nada se sobrescribe, así se ve la variación entre cargas.
-- Los precios son por presentación tal como la muestra cada fuente, con IGV. Kairos y proveedor solo se
-- comparan cuando un administrador vincula la misma presentación (no se infiere equivalencia por molécula).
CREATE TABLE IF NOT EXISTS suppliers (
 code text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{2,40}$'),
 name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
 created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO suppliers(code,name) VALUES('dimexa','Dimexa') ON CONFLICT DO NOTHING;

-- Archivo original (una vez) y una lista por fuente que trae: un mismo JSON puede traer Kairos y Dimexa.
CREATE TABLE IF NOT EXISTS price_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 filename text NOT NULL,
 sha256 text NOT NULL UNIQUE,
 original bytea NOT NULL,
 loaded_by text NOT NULL,
 loaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS price_lists (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 file_id uuid NOT NULL REFERENCES price_files(id) ON DELETE CASCADE,
 source text NOT NULL CHECK (source IN ('kairos','proveedor')),
 supplier_code text REFERENCES suppliers(code),
 captured_on date NOT NULL,
 records int NOT NULL,
 CHECK ((source='kairos')=(supplier_code IS NULL))
);
CREATE INDEX IF NOT EXISTS price_lists_source_idx ON price_lists(source,supplier_code,captured_on DESC);

-- Kairos: PVF (precio de venta a farmacia) y PPS (precio al público sugerido).
CREATE TABLE IF NOT EXISTS kairos_prices (
 list_id uuid NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
 key text NOT NULL,
 product text NOT NULL,
 laboratory text,
 molecule text,
 action text,
 otc boolean NOT NULL DEFAULT false,
 presentation text,
 pvf numeric(12,2),
 pps numeric(12,2),
 shown_on date,
 alert text,
 PRIMARY KEY (list_id,key)
);
CREATE INDEX IF NOT EXISTS kairos_prices_key_idx ON kairos_prices(key);

CREATE TABLE IF NOT EXISTS supplier_prices (
 list_id uuid NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
 supplier_code text NOT NULL REFERENCES suppliers(code),
 code text NOT NULL,
 product text NOT NULL,
 line text,
 molecule text,
 category text,
 masterpack int,
 prescription boolean,
 min_expiry text CHECK (min_expiry ~ '^\d{4}-\d{2}$'),
 price numeric(12,2),
 list_price numeric(12,2),
 cash_price numeric(12,2),
 tiers jsonb NOT NULL DEFAULT '[]',
 bonuses jsonb NOT NULL DEFAULT '[]',
 alert text,
 PRIMARY KEY (list_id,code)
);
CREATE INDEX IF NOT EXISTS supplier_prices_code_idx ON supplier_prices(supplier_code,code);

-- Vínculo manual: este código del proveedor es la misma presentación que esta clave Kairos.
CREATE TABLE IF NOT EXISTS price_links (
 supplier_code text NOT NULL REFERENCES suppliers(code),
 code text NOT NULL,
 kairos_key text NOT NULL,
 linked_by text NOT NULL,
 linked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (supplier_code,code)
);
