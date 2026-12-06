ALTER TABLE noc.port
    ADD COLUMN technology text NOT NULL DEFAULT 'gpon',
    ADD COLUMN media text NOT NULL DEFAULT 'smf',
    ADD COLUMN connector text,
    ADD COLUMN tx_class text,
    ADD COLUMN tx_power_dbm numeric(5,2),
    ADD COLUMN rx_power_dbm numeric(5,2),
    ADD COLUMN min_rx_dbm numeric(5,2),
    ADD COLUMN max_loss_db numeric(5,2),
    ADD COLUMN zabbix_item_key text,
    ADD COLUMN zabbix_metric_role text,
    ADD COLUMN zabbix_max_age_seconds integer NOT NULL DEFAULT 300,
    ADD COLUMN revision integer NOT NULL DEFAULT 1,
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
    ADD CONSTRAINT port_optical_power_range CHECK (
        (tx_power_dbm IS NULL OR tx_power_dbm BETWEEN -100 AND 40) AND
        (rx_power_dbm IS NULL OR rx_power_dbm BETWEEN -100 AND 40) AND
        (min_rx_dbm IS NULL OR min_rx_dbm BETWEEN -100 AND 40)
    ),
    ADD CONSTRAINT port_zabbix_max_age CHECK (zabbix_max_age_seconds BETWEEN 30 AND 86400);

CREATE INDEX port_zabbix_item_idx ON noc.port (zabbix_item_key) WHERE zabbix_item_key IS NOT NULL;

CREATE TABLE noc.port_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    port_id bigint NOT NULL REFERENCES noc.port(id) ON DELETE CASCADE,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id bigint,
    action text NOT NULL CHECK (action IN ('update', 'comment')),
    field text,
    old_value jsonb,
    new_value jsonb,
    note text
);

CREATE INDEX port_history_port_idx ON noc.port_history (port_id, changed_at DESC, id DESC);

CREATE FUNCTION noc.port_before_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;

CREATE TRIGGER port_revision_before_update
    BEFORE UPDATE ON noc.port
    FOR EACH ROW EXECUTE FUNCTION noc.port_before_update();

INSERT INTO noc.schema_migration (version) VALUES (9);