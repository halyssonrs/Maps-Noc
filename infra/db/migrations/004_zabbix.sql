INSERT INTO noc.integration_source (code, kind) VALUES ('ZABBIX-NOC', 'zabbix');
CREATE INDEX external_reference_monitoring_asset_idx
    ON noc.external_reference (source_id, asset_id, object_kind) WHERE asset_id IS NOT NULL;

CREATE TABLE noc.zabbix_sync (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    mode text CHECK (mode IN ('demo', 'live')),
    last_success bigint,
    last_attempt bigint,
    failure text,
    demo_initialized boolean NOT NULL DEFAULT false,
    refresh_requested boolean NOT NULL DEFAULT false
);
INSERT INTO noc.zabbix_sync (singleton) VALUES (true);

CREATE TABLE noc.zabbix_group (
    id text PRIMARY KEY,
    name text NOT NULL
);

CREATE TABLE noc.zabbix_host (
    id text PRIMARY KEY,
    code text NOT NULL,
    name text NOT NULL,
    monitored boolean NOT NULL,
    availability text NOT NULL CHECK (availability IN ('online', 'offline', 'unavailable')),
    availability_at bigint NOT NULL,
    group_ids text[] NOT NULL,
    templates text[] NOT NULL
);

CREATE TABLE noc.zabbix_item (
    id text PRIMARY KEY,
    host_id text NOT NULL REFERENCES noc.zabbix_host (id),
    key text NOT NULL,
    name text NOT NULL,
    units text NOT NULL,
    active boolean NOT NULL,
    supported boolean NOT NULL,
    sample_at bigint,
    value text
);
CREATE INDEX zabbix_item_host_idx ON noc.zabbix_item (host_id, key);

CREATE TABLE noc.zabbix_problem (
    host_id text NOT NULL REFERENCES noc.zabbix_host (id),
    id text NOT NULL,
    name text NOT NULL,
    severity integer NOT NULL CHECK (severity BETWEEN 0 AND 5),
    opened_at bigint NOT NULL,
    acknowledged boolean NOT NULL,
    PRIMARY KEY (host_id, id)
);

CREATE TABLE noc.zabbix_mapping (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vendor text NOT NULL CHECK (vendor IN ('Huawei', 'Parks', 'ZTE', 'Intelbras')),
    template text NOT NULL,
    metric text NOT NULL CHECK (metric IN ('availability', 'traffic_in', 'traffic_out', 'pon_state', 'onu_online', 'onu_offline')),
    item_key text NOT NULL,
    max_age_seconds integer NOT NULL CHECK (max_age_seconds BETWEEN 30 AND 86400),
    traffic_unit text CHECK (traffic_unit IN ('bps', 'Bps', 'Kbps', 'Mbps', 'Gbps')),
    online_value text,
    offline_value text,
    UNIQUE (vendor, template, metric, item_key)
);

INSERT INTO noc.schema_migration (version) VALUES (4);
