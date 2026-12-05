INSERT INTO noc.equipment_template (name, kind, vendor, model, cto_capacity, ports)
VALUES
    ('OLT demo · 8 portas PON', 'olt', 'Fabricante fictício', 'OLT-8P', NULL, (
        SELECT jsonb_agg(jsonb_build_object('kind', 'pon', 'label', '0/1/' || p, 'direction', 'out') ORDER BY p)
        FROM generate_series(0, 7) AS p
    )),
    ('CTO demo · 8 saídas', 'cto', 'Fabricante fictício', 'CTO-8', 8, (
        SELECT jsonb_build_array(jsonb_build_object('kind', 'optical', 'label', 'IN-1', 'direction', 'in'))
            || jsonb_agg(jsonb_build_object('kind', 'optical', 'label', 'OUT-' || p, 'direction', 'out') ORDER BY p)
        FROM generate_series(1, 8) AS p
    )),
    ('ONU demo · 1 entrada óptica', 'ont', 'Fabricante fictício', 'ONU-1P', NULL,
        '[{"kind":"optical","label":"GPON","direction":"in"}]'),
    ('Splitter demo · 1:8', 'splitter', 'Fabricante fictício', 'PLC-1X8', NULL, (
        SELECT jsonb_build_array(jsonb_build_object('kind', 'optical', 'label', 'IN', 'direction', 'in'))
            || jsonb_agg(jsonb_build_object('kind', 'optical', 'label', 'OUT-' || p, 'direction', 'out') ORDER BY p)
        FROM generate_series(1, 8) AS p
    ));

INSERT INTO noc.cable_template (name, construction, vendor, model, strand_count, fibers_per_tube)
VALUES
    ('ASU demo · 12 FO', 'asu', 'Fabricante fictício', 'ASU-12', 12, 6),
    ('Duto demo · 24 FO', 'duct', 'Fabricante fictício', 'DUT-24', 24, 12),
    ('Drop demo · 1 FO', 'drop', 'Fabricante fictício', 'DROP-1', 1, NULL);
