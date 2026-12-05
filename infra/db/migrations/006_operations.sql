CREATE TABLE noc.operator_account (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
    active boolean NOT NULL DEFAULT true
);

CREATE TABLE noc.operator_session (
    token_hash text PRIMARY KEY,
    account_id bigint NOT NULL REFERENCES noc.operator_account(id),
    expires_at timestamptz NOT NULL
);
CREATE INDEX operator_session_account_idx ON noc.operator_session (account_id);
CREATE INDEX operator_session_expiry_idx ON noc.operator_session (expires_at);

CREATE TABLE noc.login_attempt (
    bucket text NOT NULL,
    period bigint NOT NULL,
    attempts integer NOT NULL DEFAULT 1,
    PRIMARY KEY (period, bucket)
);

CREATE TABLE noc.audit_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    happened_at timestamptz NOT NULL DEFAULT now(),
    actor_id bigint REFERENCES noc.operator_account(id),
    action text NOT NULL,
    outcome text NOT NULL,
    request_id uuid NOT NULL
);
CREATE INDEX audit_event_happened_idx ON noc.audit_event (happened_at);

INSERT INTO noc.schema_migration (version) VALUES (6);
