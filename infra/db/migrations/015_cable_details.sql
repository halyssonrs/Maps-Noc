ALTER TABLE noc.cable_template
    ADD COLUMN fiber_colors text[] NOT NULL DEFAULT '{}',
    ADD COLUMN tube_colors text[] NOT NULL DEFAULT '{}';

ALTER TABLE noc.cable
    ADD COLUMN vendor text,
    ADD COLUMN model text,
    ADD COLUMN construction text CHECK (construction IN ('asu', 'as', 'duct', 'drop', 'other')),
    ADD COLUMN tube_count integer CHECK (tube_count BETWEEN 1 AND 864),
    ADD COLUMN measured_m numeric(12,2) CHECK (measured_m > 0 AND measured_m <= 1000000),
    ADD COLUMN origin_asset_id bigint REFERENCES noc.asset(id),
    ADD COLUMN destination_asset_id bigint REFERENCES noc.asset(id),
    ADD CONSTRAINT cable_distinct_endpoints CHECK (origin_asset_id <> destination_asset_id);

CREATE INDEX cable_origin_idx ON noc.cable (origin_asset_id) WHERE origin_asset_id IS NOT NULL;
CREATE INDEX cable_destination_idx ON noc.cable (destination_asset_id) WHERE destination_asset_id IS NOT NULL;

INSERT INTO noc.schema_migration (version) VALUES (15);
