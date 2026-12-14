-- Bounded checkpoint of the separate periodic NetBox reader. No configuration
-- or credential is persisted here; the worker is explicitly enabled in Compose.
CREATE TABLE noc.netbox_periodic_sync (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    last_attempt timestamptz,
    last_success timestamptz,
    last_update timestamptz,
    state text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running', 'ok', 'review', 'error')),
    scope_count integer NOT NULL DEFAULT 0 CHECK (scope_count >= 0),
    updated_count integer NOT NULL DEFAULT 0 CHECK (updated_count >= 0),
    pending_count integer NOT NULL DEFAULT 0 CHECK (pending_count >= 0),
    pending jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pending) = 'array'),
    message text
);
INSERT INTO noc.netbox_periodic_sync DEFAULT VALUES;
INSERT INTO noc.schema_migration (version) VALUES (48);
