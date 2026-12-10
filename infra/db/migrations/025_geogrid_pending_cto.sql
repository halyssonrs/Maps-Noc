CREATE TABLE noc.geogrid_pending_cto (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id bigint NOT NULL REFERENCES noc.geogrid_import (id),
    code text NOT NULL,
    name text NOT NULL,
    geom geometry(Point, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom)),
    details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
    source jsonb NOT NULL CHECK (jsonb_typeof(source) = 'object'),
    site_id bigint,
    resolved_asset_id bigint,
    resolved_at timestamptz,
    CHECK ((resolved_asset_id IS NULL) = (resolved_at IS NULL))
);
CREATE UNIQUE INDEX geogrid_pending_cto_active_code_idx
    ON noc.geogrid_pending_cto (lower(code)) WHERE resolved_at IS NULL;
CREATE INDEX geogrid_pending_cto_batch_idx ON noc.geogrid_pending_cto (batch_id);

INSERT INTO noc.schema_migration (version) VALUES (25);
