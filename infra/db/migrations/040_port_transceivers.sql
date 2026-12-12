-- Generic module profiles, not physical units or guaranteed device compatibility.
CREATE TABLE noc.transceiver_profile (
    code text PRIMARY KEY,
    label text NOT NULL,
    family text NOT NULL CHECK (family IN ('GPON','XGS-PON','ETHERNET')),
    form_factor text NOT NULL CHECK (form_factor IN ('SFP','SFP+','SFP28','QSFP+','QSFP28','QSFP56','QSFP-DD','OSFP','XFP')),
    variant text,
    commercial boolean NOT NULL DEFAULT false
);

INSERT INTO noc.transceiver_profile (code, label, family, form_factor, variant, commercial) VALUES
    ('GPON-BP','GPON SFP B+','GPON','SFP','B+',false),
    ('GPON-CP','GPON SFP C+','GPON','SFP','C+',false),
    ('GPON-CPP','GPON SFP C++ (comercial)','GPON','SFP','C++',true),
    ('GPON-CPPP','GPON SFP C+++ (comercial)','GPON','SFP','C+++',true),
    ('GPON-D','GPON SFP classe D','GPON','SFP','D',false),
    ('GPON-SFP','GPON SFP (classe a confirmar)','GPON','SFP',NULL,false),
    ('XGS-N1','XGS-PON SFP+ N1','XGS-PON','SFP+','N1',false),
    ('XGS-N2','XGS-PON SFP+ N2','XGS-PON','SFP+','N2',false),
    ('XGS-E1','XGS-PON SFP+ E1','XGS-PON','SFP+','E1',false),
    ('XGS-E2','XGS-PON SFP+ E2','XGS-PON','SFP+','E2',false),
    ('XGS-SFPPLUS','XGS-PON SFP+ (classe a confirmar)','XGS-PON','SFP+',NULL,false),
    ('ETH-SFP','SFP 1G (tipo a confirmar)','ETHERNET','SFP',NULL,false),
    ('ETH-SFP-SX','SFP 1G SX','ETHERNET','SFP','SX',false),
    ('ETH-SFP-LX','SFP 1G LX','ETHERNET','SFP','LX',false),
    ('ETH-SFP-EX','SFP 1G EX','ETHERNET','SFP','EX',true),
    ('ETH-SFP-ZX','SFP 1G ZX','ETHERNET','SFP','ZX',true),
    ('ETH-SFP-BIDI','SFP 1G BiDi','ETHERNET','SFP','BiDi',false),
    ('ETH-SFP-CWDM','SFP 1G CWDM','ETHERNET','SFP','CWDM',false),
    ('ETH-SFP-DWDM','SFP 1G DWDM','ETHERNET','SFP','DWDM',false),
    ('ETH-SFPPLUS','SFP+ 10G (tipo a confirmar)','ETHERNET','SFP+',NULL,false),
    ('ETH-SFPPLUS-SR','SFP+ 10G SR','ETHERNET','SFP+','SR',false),
    ('ETH-SFPPLUS-LR','SFP+ 10G LR','ETHERNET','SFP+','LR',false),
    ('ETH-SFPPLUS-ER','SFP+ 10G ER','ETHERNET','SFP+','ER',false),
    ('ETH-SFPPLUS-ZR','SFP+ 10G ZR','ETHERNET','SFP+','ZR',true),
    ('ETH-SFPPLUS-BIDI','SFP+ 10G BiDi','ETHERNET','SFP+','BiDi',false),
    ('ETH-SFPPLUS-CWDM','SFP+ 10G CWDM','ETHERNET','SFP+','CWDM',false),
    ('ETH-SFPPLUS-DWDM','SFP+ 10G DWDM','ETHERNET','SFP+','DWDM',false),
    ('ETH-SFP28','SFP28 25G (tipo a confirmar)','ETHERNET','SFP28',NULL,false),
    ('ETH-SFP28-SR','SFP28 25G SR','ETHERNET','SFP28','SR',false),
    ('ETH-SFP28-LR','SFP28 25G LR','ETHERNET','SFP28','LR',false),
    ('ETH-SFP28-ER','SFP28 25G ER','ETHERNET','SFP28','ER',false),
    ('ETH-SFP28-BIDI','SFP28 25G BiDi','ETHERNET','SFP28','BiDi',false),
    ('ETH-QSFPPLUS','QSFP+ 40G (tipo a confirmar)','ETHERNET','QSFP+',NULL,false),
    ('ETH-QSFPPLUS-SR4','QSFP+ 40G SR4','ETHERNET','QSFP+','SR4',false),
    ('ETH-QSFPPLUS-LR4','QSFP+ 40G LR4','ETHERNET','QSFP+','LR4',false),
    ('ETH-QSFPPLUS-ER4','QSFP+ 40G ER4','ETHERNET','QSFP+','ER4',false),
    ('ETH-QSFP28','QSFP28 100G (tipo a confirmar)','ETHERNET','QSFP28',NULL,false),
    ('ETH-QSFP28-SR4','QSFP28 100G SR4','ETHERNET','QSFP28','SR4',false),
    ('ETH-QSFP28-LR4','QSFP28 100G LR4','ETHERNET','QSFP28','LR4',false),
    ('ETH-QSFP28-ER4','QSFP28 100G ER4','ETHERNET','QSFP28','ER4',false),
    ('ETH-QSFP28-ZR4','QSFP28 100G ZR4 (comercial)','ETHERNET','QSFP28','ZR4',true),
    ('ETH-QSFP28-CWDM4','QSFP28 100G CWDM4','ETHERNET','QSFP28','CWDM4',false),
    ('ETH-QSFP28-PSM4','QSFP28 100G PSM4','ETHERNET','QSFP28','PSM4',false),
    ('ETH-QSFP28-DR','QSFP28 100G DR','ETHERNET','QSFP28','DR',false),
    ('ETH-QSFP28-FR1','QSFP28 100G FR1','ETHERNET','QSFP28','FR1',false),
    ('ETH-QSFP28-LR1','QSFP28 100G LR1','ETHERNET','QSFP28','LR1',false),
    ('ETH-QSFP56','QSFP56 200G (tipo a confirmar)','ETHERNET','QSFP56',NULL,false),
    ('ETH-QSFP56-SR4','QSFP56 200G SR4','ETHERNET','QSFP56','SR4',false),
    ('ETH-QSFP56-FR4','QSFP56 200G FR4','ETHERNET','QSFP56','FR4',false),
    ('ETH-QSFPDD','QSFP-DD (taxa/tipo a confirmar)','ETHERNET','QSFP-DD',NULL,false),
    ('ETH-QSFPDD-DR4','QSFP-DD 400G DR4','ETHERNET','QSFP-DD','DR4',false),
    ('ETH-QSFPDD-FR4','QSFP-DD 400G FR4','ETHERNET','QSFP-DD','FR4',false),
    ('ETH-OSFP','OSFP (taxa/tipo a confirmar)','ETHERNET','OSFP',NULL,false),
    ('ETH-XFP','XFP 10G (tipo a confirmar)','ETHERNET','XFP',NULL,false);

ALTER TABLE noc.port
    ADD COLUMN module_profile_code text REFERENCES noc.transceiver_profile(code),
    ADD COLUMN module_form_factor text CHECK (module_form_factor IS NULL OR module_form_factor IN
        ('SFP','SFP+','SFP28','QSFP+','QSFP28','QSFP56','QSFP-DD','OSFP','XFP')),
    ADD COLUMN module_part_number text CHECK (module_part_number IS NULL OR
        (module_profile_code IS NOT NULL AND length(btrim(module_part_number)) BETWEEN 1 AND 160));

-- Do not infer modules on historical ports. Only enforce when an assignment exists.
CREATE FUNCTION noc.validate_port_transceiver() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    asset_kind text;
    profile noc.transceiver_profile%ROWTYPE;
BEGIN
    IF NEW.module_profile_code IS NULL AND NEW.module_form_factor IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT kind INTO asset_kind FROM noc.asset WHERE id = NEW.asset_id AND deleted_at IS NULL;
    IF NEW.editor_fiber_id IS NOT NULL OR asset_kind IS NULL OR
       NOT ((NEW.kind = 'pon' AND asset_kind = 'olt') OR
            (NEW.kind = 'optical' AND asset_kind IN ('olt','switch','router'))) THEN
        RAISE EXCEPTION 'Interface incompatível com módulo óptico'
            USING ERRCODE = '23514', CONSTRAINT = 'port_transceiver_compatibility';
    END IF;
    IF NEW.module_profile_code IS NOT NULL THEN
        SELECT * INTO profile FROM noc.transceiver_profile WHERE code = NEW.module_profile_code;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Perfil de módulo não encontrado'
                USING ERRCODE = '23503', CONSTRAINT = 'port_module_profile_code_fkey';
        END IF;
        IF (NEW.kind = 'pon' AND profile.family NOT IN ('GPON','XGS-PON')) OR
           (NEW.kind = 'optical' AND profile.family <> 'ETHERNET') OR
           (NEW.module_form_factor IS NOT NULL AND NEW.module_form_factor <> profile.form_factor) THEN
            RAISE EXCEPTION 'Perfil de módulo incompatível com porta ou formato'
                USING ERRCODE = '23514', CONSTRAINT = 'port_transceiver_compatibility';
        END IF;
    ELSIF NEW.kind = 'pon' AND NEW.module_form_factor NOT IN ('SFP','SFP+') THEN
        RAISE EXCEPTION 'Formato incompatível com PON'
            USING ERRCODE = '23514', CONSTRAINT = 'port_transceiver_compatibility';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER port_transceiver_validation BEFORE INSERT OR UPDATE OF
    module_profile_code, module_form_factor, module_part_number, kind, asset_id, editor_fiber_id
    ON noc.port FOR EACH ROW EXECUTE FUNCTION noc.validate_port_transceiver();

INSERT INTO noc.schema_migration (version) VALUES (40);
