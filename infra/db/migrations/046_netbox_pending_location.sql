-- A missing coordinate is unknown, never a fabricated POINT(0 0).
ALTER TABLE noc.site ALTER COLUMN geom DROP NOT NULL;
ALTER TABLE noc.asset ALTER COLUMN geom DROP NOT NULL;
ALTER TABLE noc.asset ADD CONSTRAINT asset_pending_location_site_check
    CHECK (geom IS NOT NULL OR site_id IS NOT NULL);

-- A POP's first confirmed location completes only assets with no geometry.
-- Existing physical locations are never moved by this trigger.
CREATE FUNCTION noc.complete_pending_pop_location() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE noc.asset SET geom = NEW.geom
     WHERE site_id = NEW.id AND geom IS NULL AND deleted_at IS NULL;
    RETURN NEW;
END;
$$;
CREATE TRIGGER complete_pending_pop_location
AFTER UPDATE OF geom ON noc.site FOR EACH ROW
WHEN (OLD.geom IS DISTINCT FROM NEW.geom AND NEW.geom IS NOT NULL
      AND NOT ST_Equals(NEW.geom, ST_SetSRID(ST_MakePoint(0,0),4326)))
EXECUTE FUNCTION noc.complete_pending_pop_location();

INSERT INTO noc.schema_migration(version) VALUES (46);
