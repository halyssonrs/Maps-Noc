-- Local, sparse observations from verified Zabbix mappings; no subscriber data.
CREATE TABLE noc.preventive_sample (
    mode text NOT NULL CHECK (mode IN ('live','demo')),
    asset_id bigint NOT NULL,
    port_id bigint NOT NULL,
    mapping_id text NOT NULL,
    metric text NOT NULL CHECK (metric IN ('rx','state')),
    bucket bigint NOT NULL,
    sample_at bigint NOT NULL CHECK (sample_at >= bucket),
    value double precision NOT NULL CHECK (
        (metric='rx' AND value BETWEEN -100 AND 40) OR
        (metric='state' AND value IN (0,1))
    ),
    PRIMARY KEY (mode, asset_id, port_id, metric, mapping_id, bucket),
    CHECK (sample_at < bucket + CASE metric WHEN 'rx' THEN 3600 ELSE 900 END)
);
CREATE INDEX preventive_sample_retention_idx ON noc.preventive_sample (bucket);
CREATE TABLE noc.preventive_capture (
    mode text PRIMARY KEY CHECK (mode IN ('live','demo')),
    slot bigint NOT NULL
);
INSERT INTO noc.schema_migration (version) VALUES (41);
