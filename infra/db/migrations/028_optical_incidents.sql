CREATE TABLE noc.optical_incident (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_mode text NOT NULL CHECK (source_mode IN ('live', 'demo')),
    olt_id bigint NOT NULL,
    pon_id bigint NOT NULL,
    opened_at bigint NOT NULL,
    evaluated_at bigint NOT NULL,
    last_stop_at bigint NOT NULL,
    resolved_at bigint,
    affected_onu_ids bigint[] NOT NULL,
    details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
    CHECK (cardinality(affected_onu_ids) >= 2),
    CHECK (opened_at <= evaluated_at AND last_stop_at <= evaluated_at),
    CHECK (resolved_at IS NULL OR resolved_at BETWEEN opened_at AND evaluated_at)
);
CREATE UNIQUE INDEX optical_incident_one_open ON noc.optical_incident (source_mode, olt_id, pon_id)
    WHERE resolved_at IS NULL;
CREATE INDEX optical_incident_scope_history ON noc.optical_incident (source_mode, olt_id, pon_id, id DESC);
CREATE INDEX optical_incident_latest ON noc.optical_incident (source_mode, id DESC);

CREATE TABLE noc.incident_telegram_outbox (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    incident_id bigint NOT NULL REFERENCES noc.optical_incident(id),
    event_kind text NOT NULL CHECK (event_kind IN ('opening', 'recovery')),
    destination_key text NOT NULL,
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    created_at bigint NOT NULL,
    not_before bigint NOT NULL,
    claimed_at bigint,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'uncertain', 'skipped')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    telegram_message_id bigint,
    UNIQUE (incident_id, event_kind)
);
CREATE INDEX incident_outbox_due ON noc.incident_telegram_outbox (destination_key, not_before, id)
    WHERE state = 'pending';

INSERT INTO noc.schema_migration (version) VALUES (28);
