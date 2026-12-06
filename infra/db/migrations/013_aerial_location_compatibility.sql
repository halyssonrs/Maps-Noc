DROP TRIGGER asset_aerial_support_bi ON noc.asset;
CREATE TRIGGER asset_aerial_support_bi
    BEFORE INSERT OR UPDATE OF kind, mount_id ON noc.asset
    FOR EACH ROW EXECUTE FUNCTION noc.validate_aerial_support();

INSERT INTO noc.schema_migration (version) VALUES (13);
