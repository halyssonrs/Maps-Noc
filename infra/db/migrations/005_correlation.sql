CREATE TABLE noc.onu_registration (
    onu_asset_id bigint PRIMARY KEY REFERENCES noc.asset (id),
    serial text NOT NULL UNIQUE,
    pon_port_id bigint NOT NULL REFERENCES noc.port (id),
    slot integer NOT NULL CHECK (slot >= 0),
    onu_id integer NOT NULL CHECK (onu_id >= 0),
    UNIQUE (pon_port_id, onu_id)
);

CREATE TABLE noc.service_correlation (
    service_id bigint PRIMARY KEY REFERENCES noc.access_service (id),
    onu_asset_id bigint NOT NULL REFERENCES noc.onu_registration (onu_asset_id),
    cto_asset_id bigint NOT NULL REFERENCES noc.asset (id),
    zabbix_host_id text,
    evidence text NOT NULL,
    reviewed_point geometry(Point, 4326) NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX service_correlation_onu_idx ON noc.service_correlation (onu_asset_id);
CREATE INDEX asset_onu_serial_idx ON noc.asset (upper(btrim(serial_number))) WHERE kind = 'ont';

INSERT INTO noc.schema_migration (version) VALUES (5);
