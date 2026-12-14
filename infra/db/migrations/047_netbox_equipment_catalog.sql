ALTER TABLE noc.asset DROP CONSTRAINT IF EXISTS asset_kind_check;
ALTER TABLE noc.asset ADD CONSTRAINT asset_kind_check CHECK (kind IN (
    'olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch', 'pole',
    'rack', 'dio', 'server', 'patch_cord', 'optical_module', 'equipment'
));
ALTER TABLE noc.equipment_template DROP CONSTRAINT IF EXISTS equipment_template_kind_check;
ALTER TABLE noc.equipment_template ADD CONSTRAINT equipment_template_kind_check CHECK (kind IN (
    'olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch', 'pole',
    'rack', 'dio', 'server', 'patch_cord', 'optical_module', 'equipment'
));
ALTER TABLE noc.catalog_type_code DROP CONSTRAINT IF EXISTS catalog_type_code_kind_check;
ALTER TABLE noc.catalog_type_code ADD CONSTRAINT catalog_type_code_kind_check CHECK (kind IN (
    'pop', 'pole', 'olt', 'cto', 'splice', 'splitter', 'ont', 'odf', 'router', 'switch',
    'rack', 'dio', 'server', 'patch_cord', 'optical_module', 'equipment', 'cable',
    'pon', 'optical', 'ethernet', 'customer', 'service', 'backbone'
));

-- Enable documented optical uplinks on switches and routers without changing existing equipment.
CREATE OR REPLACE FUNCTION noc.validate_port_kind() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    asset_kind text;
BEGIN
    SELECT kind INTO asset_kind FROM noc.asset WHERE id = NEW.asset_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Equipamento não encontrado.';
    END IF;
    IF NEW.kind = 'pon' AND (asset_kind <> 'olt' OR NEW.direction IS DISTINCT FROM 'out') THEN
        RAISE EXCEPTION 'Somente OLTs aceitam portas PON de saída.';
    ELSIF NEW.kind = 'ethernet' AND asset_kind NOT IN ('olt', 'switch', 'router', 'server', 'patch_cord', 'equipment') THEN
        RAISE EXCEPTION 'Este equipamento não aceita interfaces Ethernet.';
    ELSIF NEW.kind = 'optical' AND asset_kind NOT IN (
        'olt', 'switch', 'router', 'dio', 'splitter', 'cto', 'splice', 'ont', 'odf', 'patch_cord', 'optical_module', 'equipment'
    ) THEN
        RAISE EXCEPTION 'Este equipamento não aceita portas ópticas.';
    END IF;
    RETURN NEW;
END;
$$;

-- NetBox IP addresses keep host bits and prefix (CIDR is for network prefixes).
ALTER TABLE noc.netbox_ip_address ALTER COLUMN address TYPE inet USING address::inet;

INSERT INTO noc.schema_migration(version) VALUES (47);
