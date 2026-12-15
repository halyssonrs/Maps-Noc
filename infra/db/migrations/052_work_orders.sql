-- Work order operations are independent of telemetry incident recovery.
CREATE TABLE noc.work_order (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    incident_id bigint NOT NULL UNIQUE REFERENCES noc.optical_incident(id),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 4 AND 160),
    team text CHECK (char_length(btrim(team)) BETWEEN 2 AND 100),
    status text NOT NULL DEFAULT 'new'
        CHECK (status IN ('new','acknowledged','in_progress','resolved','cancelled')),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    acknowledged_at timestamptz,
    started_at timestamptz,
    closed_at timestamptz,
    created_by bigint REFERENCES noc.operator_account(id),
    CHECK (updated_at >= created_at),
    CHECK (acknowledged_at IS NULL OR acknowledged_at BETWEEN created_at AND updated_at),
    CHECK (started_at IS NULL OR (acknowledged_at IS NOT NULL AND started_at BETWEEN acknowledged_at AND updated_at)),
    CHECK (closed_at IS NULL OR closed_at BETWEEN coalesce(started_at, acknowledged_at, created_at) AND updated_at),
    CHECK ((status IN ('resolved','cancelled')) = (closed_at IS NOT NULL)),
    CHECK (status != 'new' OR acknowledged_at IS NULL),
    CHECK (status NOT IN ('acknowledged','in_progress','resolved') OR acknowledged_at IS NOT NULL),
    CHECK (status NOT IN ('in_progress','resolved') OR (started_at IS NOT NULL AND team IS NOT NULL))
);

CREATE INDEX work_order_status_page ON noc.work_order (status, id DESC);

CREATE FUNCTION noc.guard_work_order() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'new' OR NEW.revision <> 1 OR NOT EXISTS (
            SELECT FROM noc.optical_incident WHERE id=NEW.incident_id AND source_mode='live'
        ) THEN
            RAISE EXCEPTION 'Abra uma ordem nova apenas para um incidente real.'
                USING ERRCODE='23514';
        END IF;
    ELSE
        IF NEW.incident_id <> OLD.incident_id OR NEW.created_at <> OLD.created_at
           OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.revision <> OLD.revision + 1
           OR OLD.status IN ('resolved','cancelled') OR NEW.updated_at < OLD.updated_at
           OR (OLD.acknowledged_at IS NOT NULL AND OLD.acknowledged_at IS DISTINCT FROM NEW.acknowledged_at)
           OR (OLD.started_at IS NOT NULL AND OLD.started_at IS DISTINCT FROM NEW.started_at)
           OR (NEW.status <> OLD.status AND NEW.status <> 'cancelled' AND NOT (
               (OLD.status='new' AND NEW.status='acknowledged') OR
               (OLD.status='acknowledged' AND NEW.status='in_progress') OR
               (OLD.status='in_progress' AND NEW.status='resolved')
           )) THEN
            RAISE EXCEPTION 'Alteração inválida na ordem de serviço.'
                USING ERRCODE='23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER work_order_guard BEFORE INSERT OR UPDATE ON noc.work_order
    FOR EACH ROW EXECUTE FUNCTION noc.guard_work_order();

CREATE TABLE noc.work_order_event (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id bigint NOT NULL REFERENCES noc.work_order(id),
    actor_id bigint REFERENCES noc.operator_account(id),
    kind text NOT NULL CHECK (kind IN ('created','assignment','transition','note','measurement','photo')),
    happened_at timestamptz NOT NULL DEFAULT now(),
    note text CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
    status text CHECK (status IN ('new','acknowledged','in_progress','resolved','cancelled')),
    team text CHECK (char_length(btrim(team)) BETWEEN 2 AND 100),
    measured_dbm numeric(5,2) CHECK (measured_dbm BETWEEN -100 AND 30),
    wavelength_nm smallint CHECK (wavelength_nm IN (1270,1310,1490,1550,1577,1625,1650)),
    photo_jpeg bytea CHECK (octet_length(photo_jpeg) BETWEEN 4 AND 750000),
    CHECK ((kind IN ('created','transition')) = (status IS NOT NULL)),
    CHECK (kind NOT IN ('note','measurement','photo') OR note IS NOT NULL),
    CHECK ((kind='measurement') = (measured_dbm IS NOT NULL)),
    CHECK ((kind='measurement') = (wavelength_nm IS NOT NULL)),
    CHECK ((kind='photo') = (photo_jpeg IS NOT NULL))
);
CREATE INDEX work_order_event_page ON noc.work_order_event (order_id,id DESC);
CREATE INDEX work_order_event_evidence ON noc.work_order_event (order_id,kind)
    WHERE kind IN ('note','measurement','photo');


INSERT INTO noc.schema_migration (version) VALUES (52);
