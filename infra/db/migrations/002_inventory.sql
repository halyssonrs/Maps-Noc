ALTER TABLE noc.site ADD COLUMN notes text NOT NULL DEFAULT '';
ALTER TABLE noc.asset
    DROP CONSTRAINT asset_kind_check,
    ADD CONSTRAINT asset_kind_check CHECK (kind IN ('olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch', 'pole')),
    ADD COLUMN name text,
    ADD COLUMN notes text NOT NULL DEFAULT '',
    ADD COLUMN mount_id bigint REFERENCES noc.asset (id),
    ADD COLUMN cto_capacity integer CHECK (cto_capacity BETWEEN 1 AND 256),
    ADD CHECK (mount_id IS DISTINCT FROM id),
    ADD CHECK (kind = 'cto' OR cto_capacity IS NULL);
CREATE INDEX asset_mount_idx ON noc.asset (mount_id);

ALTER TABLE noc.port
    ADD COLUMN direction text CHECK (direction IN ('in', 'out')),
    ADD COLUMN notes text NOT NULL DEFAULT '';

UPDATE noc.port AS p
SET direction = CASE
    WHEN p.kind = 'pon' THEN 'out'
    WHEN p.kind = 'optical' AND a.kind = 'ont' THEN 'in'
    WHEN p.kind = 'optical' AND a.kind = 'splitter' AND p.label = 'IN' THEN 'in'
    WHEN p.kind = 'optical' AND a.kind = 'splitter' AND p.label LIKE 'OUT-%' THEN 'out'
END
FROM noc.asset AS a
WHERE a.id = p.asset_id;

ALTER TABLE noc.cable
    ADD COLUMN name text,
    ADD COLUMN notes text NOT NULL DEFAULT '';

CREATE TABLE noc.cable_pole (
    cable_id bigint NOT NULL REFERENCES noc.cable (id),
    pole_id bigint NOT NULL REFERENCES noc.asset (id),
    position integer NOT NULL CHECK (position > 0),
    PRIMARY KEY (cable_id, pole_id),
    UNIQUE (cable_id, position)
);
CREATE INDEX cable_pole_asset_idx ON noc.cable_pole (pole_id);

CREATE TABLE noc.customer (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    notes text NOT NULL DEFAULT '',
    geom geometry(Point, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom))
);
CREATE INDEX customer_geom_idx ON noc.customer USING gist (geom);

ALTER TABLE noc.access_service ADD COLUMN customer_id bigint REFERENCES noc.customer (id);
CREATE INDEX access_service_customer_idx ON noc.access_service (customer_id);

ALTER TABLE noc.optical_edge ADD COLUMN notes text NOT NULL DEFAULT '';

INSERT INTO noc.schema_migration (version) VALUES (2);
