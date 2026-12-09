CREATE TABLE noc.catalog_type_code (
    kind text PRIMARY KEY CHECK (kind IN (
        'pop', 'pole', 'olt', 'cto', 'splice', 'splitter', 'ont', 'odf', 'router', 'switch',
        'rack', 'dio', 'server', 'patch_cord', 'optical_module', 'cable',
        'pon', 'optical', 'ethernet', 'customer', 'service', 'backbone'
    )),
    code text NOT NULL UNIQUE CHECK (
        code ~ '^[A-Z0-9][A-Z0-9._-]{0,79}$' AND code NOT LIKE 'AUTO-%'
    )
);

-- The model triggers from migration 014 already hold this same lock.
CREATE FUNCTION noc.validate_catalog_type_code() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, noc AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(821014);
    IF TG_TABLE_NAME = 'catalog_type_code' THEN
        IF EXISTS (SELECT FROM noc.equipment_template WHERE code = NEW.code)
            OR EXISTS (SELECT FROM noc.cable_template WHERE code = NEW.code) THEN
            RAISE unique_violation USING MESSAGE = 'Código já atribuído a um modelo de catálogo.';
        END IF;
    ELSIF EXISTS (SELECT FROM noc.catalog_type_code WHERE code = NEW.code) THEN
        RAISE unique_violation USING MESSAGE = 'Código já atribuído a um tipo de inventário.';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_type_code_identity
    BEFORE INSERT OR UPDATE OF code ON noc.catalog_type_code
    FOR EACH ROW EXECUTE FUNCTION noc.validate_catalog_type_code();
-- These run after the *_catalog_identity triggers have normalized NEW.code.
CREATE TRIGGER equipment_catalog_type_code
    BEFORE INSERT OR UPDATE OF code ON noc.equipment_template
    FOR EACH ROW EXECUTE FUNCTION noc.validate_catalog_type_code();
CREATE TRIGGER cable_catalog_type_code
    BEFORE INSERT OR UPDATE OF code ON noc.cable_template
    FOR EACH ROW EXECUTE FUNCTION noc.validate_catalog_type_code();

CREATE FUNCTION noc.resolve_catalog_code(model_code text, type_code text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN CASE WHEN model_code NOT LIKE 'AUTO-%' THEN model_code ELSE COALESCE(type_code, model_code) END;

INSERT INTO noc.schema_migration (version) VALUES (23);
