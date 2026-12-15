-- Conservative coverage from consecutive, validated live PON observations.
-- Days are integer UTC days since epoch; there is no historical backfill.
CREATE TABLE noc.pon_availability_daily (
    utc_day bigint NOT NULL CHECK (utc_day >= 0),
    port_id bigint NOT NULL,
    olt_id bigint NOT NULL,
    site_id bigint NOT NULL,
    online_seconds integer NOT NULL CHECK (online_seconds >= 0),
    offline_seconds integer NOT NULL CHECK (offline_seconds >= 0),
    PRIMARY KEY (utc_day, port_id, olt_id, site_id),
    CHECK (online_seconds + offline_seconds BETWEEN 1 AND 86400)
);

CREATE TABLE noc.pon_availability_last (
    port_id bigint PRIMARY KEY,
    olt_id bigint NOT NULL,
    site_id bigint NOT NULL,
    identity text NOT NULL CHECK (length(identity) = 64),
    observed_at bigint NOT NULL CHECK (observed_at > 0),
    sample_at bigint NOT NULL CHECK (sample_at BETWEEN 0 AND observed_at),
    valid_until bigint NOT NULL CHECK (valid_until > observed_at AND valid_until <= observed_at + 180),
    online boolean NOT NULL
);

INSERT INTO noc.schema_migration (version) VALUES (53);
