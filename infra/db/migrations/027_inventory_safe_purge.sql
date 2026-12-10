-- The API may purge only a confirmed, archived inventory record. Keep broad
-- DELETE privileges off the operational inventory tables.
CREATE FUNCTION noc.purge_inventory_record(entity text, target_id bigint, confirmation text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, noc AS $$
DECLARE
    target_table text;
    archived_at timestamptz;
    target_code text;
BEGIN
    target_table := CASE entity
        WHEN 'sites' THEN 'site'
        WHEN 'assets' THEN 'asset'
        WHEN 'customers' THEN 'customer'
        WHEN 'cables' THEN 'cable'
        WHEN 'equipment-templates' THEN 'equipment_template'
        WHEN 'cable-templates' THEN 'cable_template'
    END;
    IF target_table IS NULL OR target_id IS NULL OR target_id <= 0 THEN
        RETURN 'missing';
    END IF;

    PERFORM pg_advisory_xact_lock(821002);
    EXECUTE format('SELECT deleted_at, code FROM noc.%I WHERE id = $1 FOR UPDATE', target_table)
        INTO archived_at, target_code USING target_id;
    IF target_code IS NULL THEN RETURN 'missing'; END IF;
    IF archived_at IS NULL THEN RETURN 'active'; END IF;
    IF target_code IS DISTINCT FROM confirmation THEN RETURN 'confirmation'; END IF;

    -- Only intrinsic children, as in the existing API. Database triggers and
    -- foreign keys still block referenced records and roll back every delete.
    IF entity = 'assets' THEN
        DELETE FROM noc.port WHERE asset_id = target_id;
    ELSIF entity = 'cables' THEN
        DELETE FROM noc.cable_pole WHERE cable_id = target_id;
        DELETE FROM noc.fiber WHERE cable_id = target_id;
    END IF;
    EXECUTE format('DELETE FROM noc.%I WHERE id = $1', target_table) USING target_id;
    RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION noc.purge_inventory_record(text, bigint, text) FROM PUBLIC;

INSERT INTO noc.schema_migration (version) VALUES (27);
