-- Optional exact cache keys for independently mapped RX/TX rates.
ALTER TABLE noc.port
    ADD COLUMN zabbix_rx_key text CHECK (zabbix_rx_key IS NULL OR length(btrim(zabbix_rx_key)) BETWEEN 1 AND 512),
    ADD COLUMN zabbix_tx_key text CHECK (zabbix_tx_key IS NULL OR length(btrim(zabbix_tx_key)) BETWEEN 1 AND 512),
    ADD CONSTRAINT port_traffic_keys_distinct CHECK (
        (zabbix_rx_key IS NULL OR zabbix_rx_key IS DISTINCT FROM zabbix_item_key)
        AND (zabbix_tx_key IS NULL OR zabbix_tx_key IS DISTINCT FROM zabbix_item_key)
        AND (zabbix_rx_key IS NULL OR zabbix_tx_key IS NULL OR zabbix_rx_key <> zabbix_tx_key));
INSERT INTO noc.schema_migration(version) VALUES (55);
