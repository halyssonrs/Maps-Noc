CREATE SEQUENCE noc.catalog_model_code_seq;

ALTER TABLE noc.equipment_template
    ADD COLUMN code text,
    ADD COLUMN dimensions_mm jsonb,
    ADD COLUMN image_data text;
ALTER TABLE noc.cable_template
    ADD COLUMN code text,
    ADD COLUMN dimensions_mm jsonb,
    ADD COLUMN image_data text;

UPDATE noc.equipment_template SET code = 'AUTO-EQ-' || id;
UPDATE noc.cable_template SET code = 'AUTO-CB-' || id;

ALTER TABLE noc.equipment_template ALTER COLUMN code SET NOT NULL;
ALTER TABLE noc.cable_template ALTER COLUMN code SET NOT NULL;
ALTER TABLE noc.equipment_template ADD UNIQUE (code);
ALTER TABLE noc.cable_template ADD UNIQUE (code);
CREATE INDEX equipment_template_identity_idx ON noc.equipment_template (lower(btrim(vendor)), lower(btrim(model)));
CREATE INDEX cable_template_identity_idx ON noc.cable_template (lower(btrim(vendor)), lower(btrim(model)));

CREATE FUNCTION noc.validate_catalog_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, noc AS $$
DECLARE
    duplicate boolean;
BEGIN
    PERFORM pg_advisory_xact_lock(821014);
    NEW.code := COALESCE(upper(btrim(NEW.code)), 'AUTO-M-' || nextval('noc.catalog_model_code_seq'));
    IF EXISTS (SELECT FROM noc.equipment_template WHERE code = NEW.code AND (TG_TABLE_NAME <> 'equipment_template' OR id <> NEW.id))
       OR EXISTS (SELECT FROM noc.cable_template WHERE code = NEW.code AND (TG_TABLE_NAME <> 'cable_template' OR id <> NEW.id)) THEN
        RAISE unique_violation USING MESSAGE = 'Código de catálogo em uso.';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.vendor, NEW.model, NEW.name) IS NOT DISTINCT FROM (OLD.vendor, OLD.model, OLD.name) THEN
        RETURN NEW;
    END IF;
    EXECUTE format('SELECT EXISTS (SELECT FROM noc.%I WHERE id <> $1 AND
                    (lower(btrim(name)) = lower(btrim($2)) OR
                     (lower(btrim(vendor)) = lower(btrim($3)) AND lower(btrim(model)) = lower(btrim($4)))))',
                   TG_TABLE_NAME)
        INTO duplicate USING NEW.id, NEW.name, NEW.vendor, NEW.model;
    IF duplicate THEN
        RAISE unique_violation USING MESSAGE = 'Modelo de catálogo em uso.';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER equipment_catalog_identity
    BEFORE INSERT OR UPDATE OF code, vendor, model, name ON noc.equipment_template
    FOR EACH ROW EXECUTE FUNCTION noc.validate_catalog_identity();
CREATE TRIGGER cable_catalog_identity
    BEFORE INSERT OR UPDATE OF code, vendor, model, name ON noc.cable_template
    FOR EACH ROW EXECUTE FUNCTION noc.validate_catalog_identity();

ALTER TABLE noc.asset ADD COLUMN ip_address inet
    CHECK (ip_address IS NULL OR masklen(ip_address) = CASE family(ip_address) WHEN 4 THEN 32 ELSE 128 END);

INSERT INTO noc.schema_migration (version) VALUES (14);
