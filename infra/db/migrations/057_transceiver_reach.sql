-- Nominal reference, not a guaranteed reach or the engineered span length.
ALTER TABLE noc.transceiver_profile ADD COLUMN IF NOT EXISTS nominal_reach_m integer
    CHECK (nominal_reach_m > 0);

UPDATE noc.transceiver_profile AS p SET nominal_reach_m = r.reach
FROM (VALUES
    ('ETH-SFP-EX',40000), ('ETH-SFP-ZX',70000),
    ('ETH-SFPPLUS-LR',10000), ('ETH-SFPPLUS-ER',40000), ('ETH-SFPPLUS-ZR',80000),
    ('ETH-QSFPPLUS-LR4',10000), ('ETH-QSFPPLUS-ER4',40000),
    ('ETH-QSFP28-LR4',10000), ('ETH-QSFP28-ER4',40000), ('ETH-QSFP28-ZR4',80000)
) AS r(code, reach) WHERE p.code = r.code;

-- Commercial references: the BiDi entries use LC simplex; the others LC duplex.
-- Matching the exact wavelength pair and part number remains essential.
INSERT INTO noc.transceiver_profile (code,label,family,form_factor,variant,commercial,nominal_reach_m) VALUES
    ('ETH-SFPPLUS-BIDI20','SFP+ 10G BiDi BX20','ETHERNET','SFP+','BiDi',true,20000),
    ('ETH-SFPPLUS-BIDI60','SFP+ 10G BiDi BX60','ETHERNET','SFP+','BiDi',true,60000),
    ('ETH-SFPPLUS-BIDI100','SFP+ 10G BiDi BX100','ETHERNET','SFP+','BiDi',true,100000),
    ('ETH-SFPPLUS-DUPLEX20','SFP+ 10G duplex SMF 20 km (comercial)','ETHERNET','SFP+','Duplex SMF',true,20000),
    ('ETH-SFPPLUS-DUPLEX60','SFP+ 10G duplex SMF 60 km (comercial)','ETHERNET','SFP+','Duplex SMF',true,60000),
    ('ETH-SFPPLUS-DUPLEX100','SFP+ 10G duplex SMF 100 km (comercial)','ETHERNET','SFP+','Duplex SMF',true,100000)
ON CONFLICT (code) DO NOTHING;

INSERT INTO noc.schema_migration(version) VALUES (57) ON CONFLICT (version) DO NOTHING;
