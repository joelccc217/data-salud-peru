CREATE TABLE field_pharmacies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, district text NOT NULL, address text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX field_pharmacy_identity ON field_pharmacies(lower(name),lower(district),lower(address));
CREATE TABLE field_visits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), pharmacy_id uuid NOT NULL REFERENCES field_pharmacies(id), actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE field_observations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), visit_id uuid NOT NULL REFERENCES field_visits(id),
 code text NOT NULL, name text NOT NULL, source text NOT NULL CHECK(source IN ('gtin','ean13','manual')),
 presentation text NOT NULL DEFAULT '', units integer CHECK(units>0), price numeric(12,2) CHECK(price>=0),
 availability text NOT NULL CHECK(availability IN ('disponible','agotado','no_verificado')),
 observed_at timestamptz NOT NULL DEFAULT now(), UNIQUE(visit_id,code)
);
CREATE INDEX field_observations_code ON field_observations(code,observed_at DESC);
CREATE INDEX field_visits_pharmacy ON field_visits(pharmacy_id,created_at DESC);
CREATE TABLE morbidity_custom_groups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, prefixes text[] NOT NULL CHECK(cardinality(prefixes)>0)
);
