ALTER TABLE noc.operator_session
    ADD COLUMN created_at timestamptz,
    ADD COLUMN public_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    ADD COLUMN mfa_verified_at timestamptz,
    ADD COLUMN reauthenticated_at timestamptz;

UPDATE noc.operator_session SET created_at = expires_at - interval '8 hours';
ALTER TABLE noc.operator_session
    ALTER COLUMN created_at SET NOT NULL,
    ALTER COLUMN created_at SET DEFAULT now();

CREATE TABLE noc.operator_mfa (
    account_id bigint PRIMARY KEY REFERENCES noc.operator_account(id) ON DELETE CASCADE,
    encrypted_secret text NOT NULL,
    last_step bigint NOT NULL CHECK (last_step >= 0),
    enrolled_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE noc.operator_mfa_pending (
    account_id bigint PRIMARY KEY REFERENCES noc.operator_account(id) ON DELETE CASCADE,
    encrypted_secret text NOT NULL,
    setup_hash text NOT NULL,
    session_hash text NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE TABLE noc.operator_mfa_recovery (
    account_id bigint NOT NULL REFERENCES noc.operator_mfa(account_id) ON DELETE CASCADE,
    code_hash text NOT NULL,
    PRIMARY KEY (account_id, code_hash)
);

INSERT INTO noc.schema_migration (version) VALUES (51);
