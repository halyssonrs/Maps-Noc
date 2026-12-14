CREATE TABLE noc.maintenance_window (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scope text NOT NULL CHECK (scope IN ('pop','olt','pon','backbone')),
    target_id bigint NOT NULL CHECK (target_id > 0),
    target_label text NOT NULL,
    starts_at bigint NOT NULL,
    ends_at bigint NOT NULL,
    reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 4 AND 240),
    suppress_telegram boolean NOT NULL DEFAULT false,
    created_at bigint NOT NULL,
    created_by bigint REFERENCES noc.operator_account(id),
    cancelled_at bigint,
    cancelled_by bigint REFERENCES noc.operator_account(id),
    cancellation_reason text,
    CHECK (ends_at > starts_at AND ends_at - starts_at <= 604800),
    CHECK (NOT suppress_telegram OR (scope <> 'backbone' AND created_by IS NOT NULL)),
    CHECK (starts_at >= created_at),
    CHECK ((cancelled_at IS NULL AND cancelled_by IS NULL AND cancellation_reason IS NULL)
        OR (cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL
            AND cancelled_at >= created_at AND cancelled_at < ends_at
            AND length(btrim(cancellation_reason)) BETWEEN 4 AND 240))
);

CREATE INDEX maintenance_active_idx ON noc.maintenance_window (ends_at, starts_at)
    WHERE cancelled_at IS NULL;
INSERT INTO noc.schema_migration (version) VALUES (45);
