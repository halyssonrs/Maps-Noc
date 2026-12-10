CREATE SEQUENCE noc.quick_inventory_code_seq AS bigint;

-- Respect existing automatic-looking identifiers in either table, even archived rows.
SELECT setval('noc.quick_inventory_code_seq',
    COALESCE(MAX(substring(code FROM '[0-9]+$')::bigint), 0) + 1, false)
FROM (
    SELECT code FROM noc.site WHERE code ~* '^POP-[0-9]{1,12}$'
    UNION ALL SELECT code FROM noc.asset WHERE code ~* '^(CTO|ONU|OLT|SW)-[0-9]{1,12}$'
) occupied;

SELECT pg_advisory_xact_lock(821014);

-- A default must not replace the operator's existing type or reuse another model's code.
WITH defaults(kind, code) AS (VALUES
    ('pole', '01'), ('cto', '02'), ('pop', 'CAT-POP'), ('ont', 'CAT-ONU'),
    ('olt', 'CAT-OLT'), ('switch', 'CAT-SW'), ('splice', 'CAT-EMENDA'),
    ('splitter', 'CAT-SPLITTER'), ('odf', 'CAT-ODF'), ('router', 'CAT-ROTEADOR'),
    ('rack', 'CAT-RACK'), ('dio', 'CAT-DIO'), ('server', 'CAT-SERVIDOR'),
    ('patch_cord', 'CAT-PATCHCORD'), ('optical_module', 'CAT-MODULO'),
    ('cable', 'CAT-CABO'), ('pon', 'CAT-PON'), ('optical', 'CAT-OPTICA'),
    ('ethernet', 'CAT-ETHERNET'), ('customer', 'CAT-CLIENTE'),
    ('service', 'CAT-PPPOE'), ('backbone', 'CAT-BACKBONE')
)
INSERT INTO noc.catalog_type_code (kind, code)
SELECT d.kind, d.code FROM defaults d
WHERE NOT EXISTS (SELECT 1 FROM noc.catalog_type_code x WHERE x.kind = d.kind OR x.code = d.code)
  AND NOT EXISTS (SELECT 1 FROM noc.equipment_template x WHERE x.code = d.code)
  AND NOT EXISTS (SELECT 1 FROM noc.cable_template x WHERE x.code = d.code);

-- Generic profile combinations, not records of physical infrastructure or manufacturer specifications.
WITH families(slug, label, construction, counts) AS (VALUES
    ('DROP-FLAT', 'Drop plano', 'drop', ARRAY[1,2,4]),
    ('DROP-CIRC', 'Drop circular', 'drop', ARRAY[1,2,4,6,12]),
    ('ASU', 'Aéreo ASU compacto', 'asu', ARRAY[6,12,24,36,48,72,96,144]),
    ('ADSS', 'Aéreo AS/ADSS', 'as', ARRAY[12,24,36,48,72,96,144]),
    ('FIG8', 'Aéreo figura 8', 'other', ARRAY[6,12,24,48,96,144]),
    ('DUTO', 'Subterrâneo para duto', 'duct', ARRAY[6,12,24,36,48,72,96,144]),
    ('MICRODUTO', 'Microcabo para microduto', 'duct', ARRAY[6,12,24,48,72,96,144]),
    ('ARMADO', 'Armado para enterramento direto', 'other', ARRAY[12,24,48,72,96,144]),
    ('INDOOR', 'Interno para distribuição', 'other', ARRAY[1,2,4,6,12,24,48]),
    ('RISER', 'Interno vertical (riser)', 'other', ARRAY[4,6,12,24,48])
), profiles AS (
    SELECT 'FTTX-' || slug || '-' || lpad(n::text, 3, '0') AS code,
           'FTTx · ' || label || ' · ' || n || ' FO' AS name, construction, n AS strands
    FROM families CROSS JOIN LATERAL unnest(counts) AS variants(n)
)
INSERT INTO noc.cable_template (code, name, construction, strand_count)
SELECT d.code, d.name, d.construction, d.strands FROM profiles d
WHERE NOT EXISTS (SELECT 1 FROM noc.cable_template x WHERE x.code = d.code OR lower(btrim(x.name)) = lower(btrim(d.name)))
  AND NOT EXISTS (SELECT 1 FROM noc.equipment_template x WHERE x.code = d.code)
  AND NOT EXISTS (SELECT 1 FROM noc.catalog_type_code x WHERE x.code = d.code);

INSERT INTO noc.schema_migration (version) VALUES (26);
