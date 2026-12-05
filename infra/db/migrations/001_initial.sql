CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA noc;

CREATE TABLE noc.schema_migration (
    version integer PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE noc.site (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    geom geometry(Point, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom))
);
CREATE INDEX site_geom_idx ON noc.site USING gist (geom);

CREATE TABLE noc.asset (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    site_id bigint REFERENCES noc.site (id),
    kind text NOT NULL CHECK (kind IN ('olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch')),
    vendor text,
    model text,
    geom geometry(Point, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom))
);
CREATE INDEX asset_geom_idx ON noc.asset USING gist (geom);
CREATE INDEX asset_site_idx ON noc.asset (site_id);

CREATE TABLE noc.port (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    asset_id bigint NOT NULL REFERENCES noc.asset (id),
    label text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('pon', 'optical', 'ethernet')),
    UNIQUE (asset_id, label)
);

CREATE TABLE noc.cable (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    geom geometry(LineString, 4326) NOT NULL CHECK (NOT ST_IsEmpty(geom))
);
CREATE INDEX cable_geom_idx ON noc.cable USING gist (geom);

CREATE TABLE noc.fiber (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cable_id bigint NOT NULL REFERENCES noc.cable (id),
    strand integer NOT NULL CHECK (strand > 0),
    UNIQUE (cable_id, strand)
);

-- Orientation describes the downstream trace starting at a PON port.
CREATE TABLE noc.optical_edge (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    upstream_port_id bigint NOT NULL REFERENCES noc.port (id),
    downstream_port_id bigint NOT NULL UNIQUE REFERENCES noc.port (id),
    kind text NOT NULL CHECK (kind IN ('fiber', 'split', 'patch')),
    fiber_id bigint UNIQUE REFERENCES noc.fiber (id),
    CHECK (upstream_port_id <> downstream_port_id),
    CHECK ((kind = 'fiber') = (fiber_id IS NOT NULL))
);
CREATE INDEX optical_edge_upstream_idx ON noc.optical_edge (upstream_port_id);
CREATE UNIQUE INDEX optical_edge_external_upstream_idx ON noc.optical_edge (upstream_port_id)
    WHERE kind IN ('fiber', 'patch');

CREATE TABLE noc.backbone_link (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    port_a_id bigint NOT NULL REFERENCES noc.port (id),
    port_z_id bigint NOT NULL REFERENCES noc.port (id),
    capacity_bps bigint NOT NULL CHECK (capacity_bps > 0),
    geom geometry(LineString, 4326) CHECK (NOT ST_IsEmpty(geom)),
    CHECK (port_a_id <> port_z_id)
);
CREATE UNIQUE INDEX backbone_link_endpoints_idx ON noc.backbone_link
    (least(port_a_id, port_z_id), greatest(port_a_id, port_z_id));
CREATE INDEX backbone_link_geom_idx ON noc.backbone_link USING gist (geom);

CREATE TABLE noc.access_service (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    pppoe_login text NOT NULL UNIQUE,
    ont_port_id bigint NOT NULL REFERENCES noc.port (id),
    active boolean NOT NULL DEFAULT true
);
CREATE INDEX access_service_ont_port_idx ON noc.access_service (ont_port_id);

CREATE TABLE noc.integration_source (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    kind text NOT NULL CHECK (kind IN ('zabbix', 'radius'))
);

CREATE TABLE noc.external_reference (
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_kind text NOT NULL,
    external_key text NOT NULL,
    asset_id bigint REFERENCES noc.asset (id),
    port_id bigint REFERENCES noc.port (id),
    backbone_link_id bigint REFERENCES noc.backbone_link (id),
    access_service_id bigint REFERENCES noc.access_service (id),
    PRIMARY KEY (source_id, object_kind, external_key),
    CHECK (num_nonnulls(asset_id, port_id, backbone_link_id, access_service_id) = 1)
);

CREATE TABLE noc.operational_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    dedup_key text NOT NULL,
    kind text NOT NULL,
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(),
    asset_id bigint REFERENCES noc.asset (id),
    port_id bigint REFERENCES noc.port (id),
    backbone_link_id bigint REFERENCES noc.backbone_link (id),
    access_service_id bigint REFERENCES noc.access_service (id),
    UNIQUE (source_id, dedup_key),
    CHECK (num_nonnulls(asset_id, port_id, backbone_link_id, access_service_id) <= 1)
);
CREATE INDEX operational_event_timeline_idx ON noc.operational_event (occurred_at DESC, id DESC);

INSERT INTO noc.schema_migration (version) VALUES (1);
