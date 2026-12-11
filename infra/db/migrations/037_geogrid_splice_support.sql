-- Include imported splice closures in the same guarded batch undo.
CREATE OR REPLACE FUNCTION noc.undo_geogrid_import(target bigint) RETURNS text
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
    DELETE FROM noc.asset WHERE kind IN ('cto', 'splice') AND id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'asset');
    DELETE FROM noc.asset WHERE kind = 'pole' AND id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'asset');
    DELETE FROM noc.site WHERE id IN (SELECT record_id FROM noc.geogrid_import_record WHERE batch_id = target AND entity = 'site');
    UPDATE noc.geogrid_import SET undone_at = now() WHERE id = target;
    RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION noc.undo_geogrid_import(bigint) FROM PUBLIC;

INSERT INTO noc.schema_migration (version) VALUES (37);
