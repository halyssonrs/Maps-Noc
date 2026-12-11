-- Chassis dimensions are catalog metadata, not installed boards or ports.
-- Existing models, installed assets and NetBox placements remain unchanged.
ALTER TABLE noc.equipment_template ADD COLUMN rack_height_u integer
    CHECK (rack_height_u IS NULL OR (rack_height_u BETWEEN 1 AND 60 AND kind <> 'rack'));
ALTER TABLE noc.asset ADD COLUMN rack_height_u integer
    CHECK (rack_height_u IS NULL OR (rack_height_u BETWEEN 1 AND 60 AND kind <> 'rack'));

SELECT pg_advisory_xact_lock(821014);
WITH profiles(vendor, model, height_u, height_mm, width_mm, depth_mm) AS (VALUES
    ('Huawei','MA5800-X2',2,88.1,442,268.7),
    ('Huawei','MA5800-X7',6,263.9,442,268.7),
    ('Huawei','MA5800-X15',11,486,442,287),
    ('Huawei','MA5800-X17',11,486,493,287),
    ('Huawei','EA5800-X2',2,88.1,442,268.7),
    ('Huawei','EA5800-X7',6,263.9,442,268.7),
    ('Huawei','EA5800-X15',11,486,442,287),
    ('Huawei','EA5800-X17',11,486,493,287),
    ('Huawei','MA5801-GP08',1,43.6,442,220),
    ('Huawei','MA5801-GP16',1,43.6,442,220),
    ('Huawei','MA5801-FL04',1,43.6,442,220),
    ('Huawei','MA5801-FL16',1,43.6,442,220),
    ('Huawei','MA5603T',6,263.9,442,283.2),
    ('Huawei','MA5608T',2,NULL,NULL,NULL),
    ('ZTE','ZXA10 C320',2,NULL,NULL,NULL),
    ('ZTE','ZXA10 C610',1,NULL,NULL,NULL),
    ('ZTE','ZXA10 C620',2,88.1,482.6,283.5),
    ('ZTE','ZXA10 C650',6,263.9,482.6,285.3),
    ('ZTE','ZXA10 C600',11,486.1,482.6,288.5),
    ('Parks','Fiberlink 30024',1,NULL,NULL,NULL),
    ('Parks','Fiberlink 30028',1,44,483,240),
    ('Parks','Fiberlink 40016',1,NULL,NULL,NULL),
    ('Intelbras','OLT 8820 I',1,44,440,255),
    ('Intelbras','OLT 8820 G',1,43.7,439.9,230.2),
    ('Intelbras','OLT G08',1,44,437,280),
    ('Intelbras','AN6001-G16',1,NULL,NULL,NULL),
    ('Intelbras','AN6000-2',2,NULL,NULL,NULL),
    ('Intelbras','AN6000-7',6,NULL,NULL,NULL),
    ('Intelbras','AN6000-15',11,NULL,NULL,NULL),
    ('FiberHome','AN6000-2',2,NULL,NULL,NULL),
    ('FiberHome','AN6000-7',6,266,480,253.8),
    ('FiberHome','AN6000-15',11,NULL,NULL,NULL),
    ('FiberHome','AN6001-G16',1,NULL,NULL,NULL),
    ('FiberHome','AN6001-GF16',1,NULL,NULL,NULL),
    ('TP-Link','DS-P7001-08',1,44,440,260),
    ('TP-Link','DS-P7001-16',1,44,440,440),
    ('Ubiquiti','UF-OLT',1,43.7,442.4,285.6),
    ('Ubiquiti','UF-OLT-4',1,42.55,299.8,258.95)
), models AS (
    SELECT *, 'OLT-' || upper(regexp_replace(vendor || '-' || model, '[^A-Za-z0-9-]+', '-', 'g')) AS code,
        vendor || ' ' || model AS name FROM profiles
), existing AS (
    UPDATE noc.equipment_template e SET rack_height_u=m.height_u
    FROM models m WHERE e.kind='olt' AND e.deleted_at IS NULL AND e.rack_height_u IS NULL
      AND lower(btrim(e.vendor))=lower(m.vendor) AND lower(btrim(e.model))=lower(m.model)
    RETURNING e.id
)
INSERT INTO noc.equipment_template (code, name, kind, vendor, model, ports, rack_height_u, dimensions_mm)
SELECT code, name, 'olt', vendor, model, '[]'::jsonb, height_u,
    NULLIF(jsonb_strip_nulls(jsonb_build_object('height', height_mm, 'width', width_mm, 'depth', depth_mm)), '{}'::jsonb)
FROM models m
WHERE NOT EXISTS (SELECT 1 FROM noc.equipment_template x WHERE upper(x.code) = m.code
    OR lower(btrim(x.name)) = lower(m.name)
    OR (lower(btrim(x.vendor)) = lower(m.vendor) AND lower(btrim(x.model)) = lower(m.model)))
  AND NOT EXISTS (SELECT 1 FROM noc.cable_template x WHERE upper(x.code) = m.code)
  AND NOT EXISTS (SELECT 1 FROM noc.catalog_type_code x WHERE upper(x.code) = m.code);
-- Validate complete occupied ranges (including imported NetBox placements).
-- Unrelated edits do not retroactively resize or reject legacy equipment.
CREATE FUNCTION noc.validate_manual_rack_range() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, noc AS $$
DECLARE
    units integer;
    first_u integer;
    occupied integer := COALESCE(NEW.rack_height_u, 1);
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.mount_id, NEW.slot, NEW.rack_height_u, NEW.slot_count, NEW.deleted_at)
        IS NOT DISTINCT FROM (OLD.mount_id, OLD.slot, OLD.rack_height_u, OLD.slot_count, OLD.deleted_at) THEN
        RETURN NEW;
    END IF;
    IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
    IF NEW.slot IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(821002);
        SELECT a.slot_count, COALESCE(l.start_unit, 1) INTO units, first_u
        FROM noc.asset a LEFT JOIN noc.netbox_rack_layout l ON l.rack_id=a.id
        WHERE a.id=NEW.mount_id AND a.kind='rack' AND a.deleted_at IS NULL;
        IF NOT FOUND OR NEW.slot < first_u OR NEW.slot + occupied > first_u + units THEN
            RAISE check_violation USING CONSTRAINT = 'manual_rack_range', MESSAGE = 'O equipamento não cabe no rack na posição e altura informadas.';
        END IF;
        IF EXISTS (SELECT 1 FROM noc.asset a WHERE a.mount_id=NEW.mount_id AND a.id<>NEW.id
            AND a.deleted_at IS NULL AND a.slot IS NOT NULL
            AND a.slot < NEW.slot+occupied AND NEW.slot < a.slot+COALESCE(a.rack_height_u,1))
        OR EXISTS (SELECT 1 FROM noc.netbox_rack_placement p JOIN noc.asset a ON a.id=p.asset_id
            WHERE p.rack_id=NEW.mount_id AND p.asset_id<>NEW.id AND a.deleted_at IS NULL
            AND p.unit < NEW.slot+occupied AND NEW.slot < p.unit+p.height) THEN
            RAISE check_violation USING CONSTRAINT = 'manual_rack_overlap', MESSAGE = 'A posição ou parte da altura em U já está ocupada no rack.';
        END IF;
    END IF;
    IF TG_OP='UPDATE' AND NEW.kind='rack' AND NEW.slot_count IS DISTINCT FROM OLD.slot_count THEN
        PERFORM pg_advisory_xact_lock(821002);
        SELECT COALESCE((SELECT start_unit FROM noc.netbox_rack_layout WHERE rack_id=NEW.id),1) INTO first_u;
        IF EXISTS (SELECT 1 FROM noc.asset a WHERE a.mount_id=NEW.id AND a.deleted_at IS NULL
            AND a.slot + COALESCE(a.rack_height_u,1) > first_u+NEW.slot_count)
        OR EXISTS (SELECT 1 FROM noc.netbox_rack_placement p JOIN noc.asset a ON a.id=p.asset_id
            WHERE p.rack_id=NEW.id AND a.deleted_at IS NULL AND p.unit+p.height > first_u+NEW.slot_count) THEN
            RAISE check_violation USING CONSTRAINT = 'manual_rack_resize', MESSAGE = 'A nova altura do rack colide com equipamentos montados.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER asset_manual_rack_range_biu BEFORE INSERT OR UPDATE ON noc.asset
    FOR EACH ROW EXECUTE FUNCTION noc.validate_manual_rack_range();

INSERT INTO noc.schema_migration (version) VALUES (39);
