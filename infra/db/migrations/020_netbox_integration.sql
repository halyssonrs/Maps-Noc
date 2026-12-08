ALTER TABLE noc.integration_source DROP CONSTRAINT integration_source_kind_check;
ALTER TABLE noc.integration_source ADD CONSTRAINT integration_source_kind_check
    CHECK (kind IN ('zabbix', 'radius', 'netbox'));

INSERT INTO noc.integration_source (code, kind) VALUES ('netbox', 'netbox')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE noc.netbox_object (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_type text NOT NULL CHECK (object_type IN (
        'site', 'location', 'rack', 'manufacturer', 'device_type', 'device',
        'interface', 'ip_address', 'prefix', 'vlan', 'connection'
    )),
    object_id bigint NOT NULL,
    object_url text,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    fingerprint text NOT NULL,
    local_kind text,
    local_id bigint,
    first_seen_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    last_action text NOT NULL DEFAULT 'seen' CHECK (last_action IN ('seen', 'created', 'updated', 'skipped', 'conflict')),
    UNIQUE (source_id, object_type, object_id)
);
CREATE INDEX netbox_object_local_idx ON noc.netbox_object (source_id, local_kind, local_id);
CREATE INDEX netbox_object_type_idx ON noc.netbox_object (source_id, object_type, object_id);

CREATE TABLE noc.netbox_prefix (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_id bigint NOT NULL,
    prefix cidr NOT NULL,
    version smallint NOT NULL,
    scope text,
    vlan_id bigint,
    payload jsonb NOT NULL,
    UNIQUE (source_id, object_id)
);

CREATE TABLE noc.netbox_vlan (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_id bigint NOT NULL,
    vid smallint NOT NULL CHECK (vid BETWEEN 1 AND 4094),
    name text NOT NULL,
    scope text,
    payload jsonb NOT NULL,
    UNIQUE (source_id, object_id)
);

CREATE TABLE noc.netbox_ip_address (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_id bigint NOT NULL,
    address cidr NOT NULL,
    asset_id bigint REFERENCES noc.asset (id),
    port_id bigint REFERENCES noc.port (id),
    payload jsonb NOT NULL,
    UNIQUE (source_id, object_id)
);
CREATE INDEX netbox_ip_asset_idx ON noc.netbox_ip_address (asset_id);

CREATE TABLE noc.netbox_connection (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    object_id bigint NOT NULL,
    local_a_port_id bigint REFERENCES noc.port (id),
    local_b_port_id bigint REFERENCES noc.port (id),
    kind text,
    payload jsonb NOT NULL,
    UNIQUE (source_id, object_id)
);

CREATE TABLE noc.netbox_preview (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_id bigint NOT NULL REFERENCES noc.integration_source (id),
    token text NOT NULL UNIQUE,
    parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
    plan jsonb NOT NULL,
    counts jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    applied_at timestamptz,
    applied_run bigint
);
CREATE INDEX netbox_preview_created_idx ON noc.netbox_preview (source_id, created_at DESC);

INSERT INTO noc.schema_migration (version) VALUES (20);