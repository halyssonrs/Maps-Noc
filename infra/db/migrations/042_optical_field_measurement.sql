-- Append-only operator evidence. Snapshot identifiers remain auditable even
-- if inventory is archived or replaced; no subscriber information is stored.
CREATE TABLE noc.optical_field_measurement (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_key uuid NOT NULL UNIQUE,
    actor_id bigint REFERENCES noc.operator_account(id),
    onu_port_id bigint NOT NULL CHECK (onu_port_id>0),
    olt_port_id bigint NOT NULL CHECK (olt_port_id>0 AND olt_port_id<>onu_port_id),
    technology text NOT NULL CHECK (technology IN ('GPON','XGS-PON')),
    direction text NOT NULL CHECK (direction IN ('downstream','upstream')),
    wavelength_nm smallint NOT NULL,
    path_hash text NOT NULL CHECK (length(path_hash)=64),
    estimated_rx_dbm double precision,
    field_rx_dbm double precision NOT NULL CHECK (field_rx_dbm BETWEEN -100 AND 40),
    field_tx_dbm double precision CHECK (field_tx_dbm BETWEEN -100 AND 40),
    budget_snapshot jsonb NOT NULL CHECK (jsonb_typeof(budget_snapshot)='object'),
    method text NOT NULL CHECK (method IN ('pon_meter','equipment_rx')),
    measured_at timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((technology='GPON' AND ((direction='downstream' AND wavelength_nm=1490)
                                OR (direction='upstream' AND wavelength_nm=1310)))
        OR (technology='XGS-PON' AND ((direction='downstream' AND wavelength_nm=1577)
                                   OR (direction='upstream' AND wavelength_nm=1270))))
);
CREATE INDEX optical_field_measurement_path_idx ON noc.optical_field_measurement
    (onu_port_id, olt_port_id, technology, direction, wavelength_nm, path_hash, measured_at DESC, id DESC);
INSERT INTO noc.schema_migration (version) VALUES (42);
