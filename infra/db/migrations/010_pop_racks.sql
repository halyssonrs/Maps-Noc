ALTER TABLE noc.asset DROP CONSTRAINT asset_kind_check;
ALTER TABLE noc.asset ADD CONSTRAINT asset_kind_check CHECK (kind IN (
    'olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch', 'pole',
    'rack', 'dio', 'server', 'patch_cord', 'optical_module'
));

ALTER TABLE noc.asset
    ADD COLUMN capacity integer CHECK (capacity BETWEEN 1 AND 256),
    ADD COLUMN slot_count integer CHECK (slot_count BETWEEN 1 AND 60),
    ADD COLUMN slot integer CHECK (slot BETWEEN 1 AND 60),
    ADD CONSTRAINT asset_rack_no_mount CHECK (kind <> 'rack' OR mount_id IS NULL),
    ADD CONSTRAINT asset_rack_capacity CHECK (kind <> 'rack' OR (capacity = slot_count AND slot_count IS NOT NULL)),
    ADD CONSTRAINT asset_slot_count_capacity CHECK (slot_count IS NULL OR capacity IS NULL OR slot_count <= capacity);

CREATE UNIQUE INDEX asset_mount_slot_idx ON noc.asset (mount_id, slot) WHERE slot IS NOT NULL;
CREATE INDEX asset_site_kind_idx ON noc.asset (site_id, kind);

CREATE OR REPLACE FUNCTION noc.validate_asset_layout() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent noc.asset;
BEGIN
    IF NEW.kind = 'rack' AND NEW.mount_id IS NOT NULL THEN
        RAISE EXCEPTION 'Um rack não pode ser montado em outro equipamento.';
    END IF;
    IF NEW.slot IS NOT NULL THEN
        IF NEW.mount_id IS NULL THEN
            RAISE EXCEPTION 'Informe o rack (mount_id) ao definir o slot.';
        END IF;
        SELECT * INTO parent FROM noc.asset WHERE id = NEW.mount_id;
        IF NOT FOUND OR parent.kind <> 'rack' THEN
            RAISE EXCEPTION 'O slot só é válido em equipamento montado em um rack.';
        END IF;
        IF parent.slot_count IS NULL OR NEW.slot > parent.slot_count THEN
            RAISE EXCEPTION 'O slot % excede o número de posições do rack.', NEW.slot;
        END IF;
    END IF;
    IF NEW.capacity IS NOT NULL AND NEW.slot_count IS NOT NULL AND NEW.slot_count > NEW.capacity THEN
        RAISE EXCEPTION 'O número de posições não pode exceder a capacidade.';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.kind = 'rack' AND NEW.slot_count IS DISTINCT FROM OLD.slot_count
       AND NEW.slot_count IS NOT NULL
       AND EXISTS (
           SELECT 1 FROM noc.asset
           WHERE id <> NEW.id AND mount_id = NEW.id AND slot > NEW.slot_count
       ) THEN
        RAISE EXCEPTION 'A capacidade do rack é menor que o slot já utilizado.';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER asset_layout_biu
    BEFORE INSERT OR UPDATE ON noc.asset
    FOR EACH ROW EXECUTE FUNCTION noc.validate_asset_layout();

ALTER TABLE noc.equipment_template DROP CONSTRAINT IF EXISTS equipment_template_kind_check;
ALTER TABLE noc.equipment_template ADD CONSTRAINT equipment_template_kind_check CHECK (kind IN (
    'olt', 'splitter', 'cto', 'splice', 'odf', 'ont', 'router', 'switch', 'pole',
    'rack', 'dio', 'server', 'patch_cord', 'optical_module'
));

ALTER TABLE noc.equipment_template
    ADD COLUMN capacity integer CHECK (capacity BETWEEN 1 AND 256),
    ADD COLUMN slot_count integer CHECK (slot_count BETWEEN 1 AND 60),
    ADD CONSTRAINT equipment_template_rack_capacity
        CHECK (kind <> 'rack' OR (capacity = slot_count AND slot_count IS NOT NULL)),
    ADD CONSTRAINT equipment_template_slot_capacity
        CHECK (slot_count IS NULL OR capacity IS NULL OR slot_count <= capacity);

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
    ELSIF NEW.kind = 'ethernet' AND asset_kind NOT IN ('olt', 'switch', 'router', 'server', 'patch_cord') THEN
        RAISE EXCEPTION 'Este equipamento não aceita interfaces Ethernet.';
    ELSIF NEW.kind = 'optical' AND asset_kind NOT IN (
        'olt', 'dio', 'splitter', 'cto', 'splice', 'ont', 'odf', 'patch_cord', 'optical_module'
    ) THEN
        RAISE EXCEPTION 'Este equipamento não aceita portas ópticas.';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER port_kind_bi
    BEFORE INSERT OR UPDATE ON noc.port
    FOR EACH ROW EXECUTE FUNCTION noc.validate_port_kind();

ALTER TABLE noc.asset DROP CONSTRAINT IF EXISTS asset_slot_capacity;

INSERT INTO noc.schema_migration (version) VALUES (10);