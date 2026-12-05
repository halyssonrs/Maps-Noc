ALTER TABLE noc.site ADD COLUMN city text CHECK (length(btrim(city)) BETWEEN 1 AND 120);

CREATE TABLE noc.backbone_monitor (
    link_id bigint PRIMARY KEY REFERENCES noc.backbone_link(id),
    host_id text NOT NULL,
    rx_key text NOT NULL,
    tx_key text NOT NULL CHECK (tx_key <> rx_key),
    unit text NOT NULL CHECK (unit IN ('bps', 'Bps', 'Kbps', 'Mbps', 'Gbps')),
    max_age_seconds integer NOT NULL CHECK (max_age_seconds BETWEEN 30 AND 86400)
);

INSERT INTO noc.schema_migration (version) VALUES (7);
