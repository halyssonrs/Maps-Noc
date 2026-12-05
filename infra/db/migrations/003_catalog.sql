CREATE TABLE noc.equipment_template (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch')),
    vendor text,
    model text,
    cto_capacity integer CHECK (cto_capacity BETWEEN 1 AND 256),
    ports jsonb NOT NULL CHECK (jsonb_typeof(ports) = 'array'),
    CHECK ((kind = 'cto') = (cto_capacity IS NOT NULL))
);

CREATE TABLE noc.cable_template (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE,
    construction text NOT NULL CHECK (construction IN ('asu', 'as', 'duct', 'drop', 'other')),
    vendor text,
    model text,
    strand_count integer NOT NULL CHECK (strand_count BETWEEN 1 AND 864),
    fibers_per_tube integer CHECK (fibers_per_tube BETWEEN 1 AND 24),
    CHECK (fibers_per_tube IS NULL OR strand_count % fibers_per_tube = 0)
);

ALTER TABLE noc.asset
    ADD COLUMN template_id bigint REFERENCES noc.equipment_template (id),
    ADD COLUMN serial_number text;

ALTER TABLE noc.cable
    ADD COLUMN template_id bigint REFERENCES noc.cable_template (id),
    ADD COLUMN reserve_m numeric(12, 2) NOT NULL DEFAULT 0 CHECK (reserve_m BETWEEN 0 AND 1000000);

INSERT INTO noc.schema_migration (version) VALUES (3);
