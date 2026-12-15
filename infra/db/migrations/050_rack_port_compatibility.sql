-- Expand only explicitly documented physical interfaces. Preserve existing rows and topology.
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
    ELSIF NEW.kind = 'ethernet' AND asset_kind NOT IN ('olt', 'switch', 'router', 'server', 'patch_cord', 'equipment', 'ont', 'dio', 'odf') THEN
        RAISE EXCEPTION 'Este equipamento não aceita interfaces Ethernet.';
    ELSIF NEW.kind = 'optical' AND asset_kind NOT IN (
        'olt', 'switch', 'router', 'dio', 'splitter', 'cto', 'splice', 'ont', 'odf', 'patch_cord', 'optical_module', 'equipment', 'server'
    ) THEN
        RAISE EXCEPTION 'Este equipamento não aceita portas ópticas.';
    END IF;
    RETURN NEW;
END;
$$;

INSERT INTO noc.schema_migration(version) VALUES (50);
