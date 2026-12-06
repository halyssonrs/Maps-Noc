-- Migração 012: CTO e caixa de emenda aérea exigem suporte em poste.
CREATE OR REPLACE FUNCTION noc.validate_aerial_support() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent_kind text;
    label text := CASE NEW.kind WHEN 'cto' THEN 'CTO' ELSE 'Caixa de emenda' END;
BEGIN
    IF NEW.kind IN ('cto', 'splice') THEN
        IF NEW.mount_id IS NULL THEN
            RAISE EXCEPTION '% deve ser apoiada em um poste existente.', label;
        END IF;
        SELECT kind INTO parent_kind FROM noc.asset WHERE id = NEW.mount_id;
        IF NOT FOUND OR parent_kind <> 'pole' THEN
            RAISE EXCEPTION '% deve ser apoiada em um poste existente.', label;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS asset_aerial_support_bi ON noc.asset;
CREATE TRIGGER asset_aerial_support_bi
    BEFORE INSERT OR UPDATE ON noc.asset
    FOR EACH ROW EXECUTE FUNCTION noc.validate_aerial_support();

INSERT INTO noc.schema_migration (version) VALUES (12)
ON CONFLICT (version) DO NOTHING;