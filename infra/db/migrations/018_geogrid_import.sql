ALTER TABLE noc.cable
    ADD COLUMN origin_site_id bigint REFERENCES noc.site(id),
    ADD COLUMN destination_site_id bigint REFERENCES noc.site(id),
    ADD CHECK (origin_site_id IS NULL OR origin_asset_id IS NULL),
    ADD CHECK (destination_site_id IS NULL OR destination_asset_id IS NULL),
    ADD CHECK (origin_site_id <> destination_site_id);
CREATE INDEX cable_origin_site_idx ON noc.cable (origin_site_id) WHERE origin_site_id IS NOT NULL;
CREATE INDEX cable_destination_site_idx ON noc.cable (destination_site_id) WHERE destination_site_id IS NOT NULL;

CREATE TABLE noc.geogrid_import (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    filename text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    undone_at timestamptz,
    revision_end bigint NOT NULL,
    report jsonb NOT NULL
);
CREATE TABLE noc.geogrid_import_record (
    batch_id bigint NOT NULL REFERENCES noc.geogrid_import(id),
    entity text NOT NULL CHECK (entity IN ('site', 'asset', 'cable', 'fiber')),
    record_id bigint NOT NULL,
    source jsonb,
    PRIMARY KEY (batch_id, entity, record_id),
    UNIQUE (entity, record_id)
);

CREATE FUNCTION noc.lock_geogrid_inventory() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, noc AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(821002);
    LOCK TABLE noc.site, noc.asset, noc.cable, noc.fiber IN SHARE ROW EXCLUSIVE MODE;
END;
$$;
REVOKE ALL ON FUNCTION noc.lock_geogrid_inventory() FROM PUBLIC;

CREATE FUNCTION noc.undo_geogrid_import(target bigint) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, noc AS $$
DECLARE
    batch noc.geogrid_import;
BEGIN
    PERFORM noc.lock_geogrid_inventory();
    SELECT * INTO batch FROM noc.geogrid_import WHERE id = target FOR UPDATE;
    IF NOT FOUND THEN RETURN 'missing'; END IF;
    IF batch.undone_at IS NOT NULL THEN RETURN 'ok'; END IF;
    IF EXISTS (
        SELECT 1 FROM noc.geogrid_import_record i JOIN noc.inventory_revision r
          ON (r.entity, r.record_id) = (i.entity, i.record_id)
        WHERE i.batch_id = target AND r.id > batch.revision_end
    ) THEN RETURN 'changed'; END IF;

    -- Restrictive foreign keys block undo if an external dependent remains.
    DELETE FROM noc.fiber WHERE id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'fiber');
    DELETE FROM noc.cable WHERE id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'cable');
    DELETE FROM noc.asset WHERE kind = 'cto' AND id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'asset');
    DELETE FROM noc.asset WHERE kind = 'pole' AND id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'asset');
    DELETE FROM noc.site WHERE id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'site');
    UPDATE noc.geogrid_import SET undone_at = now() WHERE id = target;
    RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION noc.undo_geogrid_import(bigint) FROM PUBLIC;

INSERT INTO noc.schema_migration (version) VALUES (18);
