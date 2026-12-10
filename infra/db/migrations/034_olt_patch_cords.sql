-- Optical patch cord references document a link; they never create physical assets or fibers.
ALTER TABLE noc.optical_edge ADD COLUMN cord_template_id bigint
    REFERENCES noc.equipment_template (id) ON DELETE RESTRICT,
    ADD CONSTRAINT optical_edge_cord_is_patch CHECK (cord_template_id IS NULL OR kind = 'patch');
CREATE INDEX optical_edge_cord_template_idx ON noc.optical_edge (cord_template_id) WHERE cord_template_id IS NOT NULL;

SELECT pg_advisory_xact_lock(821014);
WITH singlemode(a, b) AS (VALUES
    ('SC-APC','SC-APC'), ('SC-UPC','SC-UPC'), ('SC-APC','SC-UPC'),
    ('LC-UPC','LC-UPC'), ('LC-APC','LC-APC'), ('LC-APC','LC-UPC'),
    ('LC-UPC','SC-UPC'), ('LC-UPC','SC-APC'), ('LC-APC','SC-APC'), ('LC-APC','SC-UPC'),
    ('FC-UPC','FC-UPC'), ('FC-APC','FC-APC'), ('FC-UPC','SC-UPC'), ('FC-APC','SC-APC'),
    ('ST-UPC','ST-UPC'), ('ST-UPC','SC-UPC'), ('E2000-UPC','E2000-UPC'),
    ('E2000-APC','E2000-APC'), ('E2000-APC','SC-APC'), ('E2000-UPC','LC-UPC')
), multimode(a, b) AS (VALUES
    ('LC-UPC','LC-UPC'), ('SC-UPC','SC-UPC'), ('LC-UPC','SC-UPC'),
    ('ST-UPC','ST-UPC'), ('ST-UPC','SC-UPC'), ('LC-UPC','ST-UPC')
), profiles(mode, form, a, b) AS (
    SELECT 'OS2', 'Simplex', a, b FROM singlemode
    UNION ALL SELECT 'OS2','Duplex',a,b FROM singlemode WHERE a LIKE 'LC-%' OR (a LIKE 'SC-%' AND b LIKE 'SC-%')
    UNION ALL SELECT m, 'Duplex', a, b FROM multimode CROSS JOIN unnest(ARRAY['OM1','OM2','OM3','OM4','OM5']) m
    UNION ALL SELECT m, 'Duplex', a, b FROM (VALUES ('CS-UPC','LC-UPC'), ('SN-UPC','LC-UPC'), ('MDC-UPC','LC-UPC')) pairs(a,b)
        CROSS JOIN unnest(ARRAY['OS2','OM4']) m
    UNION ALL SELECT mode, format('MPO %sF tipo %s', count, polarity), connector, connector
        FROM (VALUES ('OS2','MPO-APC'), ('OM3','MPO-UPC'), ('OM4','MPO-UPC'), ('OM5','MPO-UPC')) trunk(mode, connector)
        CROSS JOIN unnest(ARRAY[8,12,24]) count CROSS JOIN unnest(ARRAY['A','B','C']) polarity
    UNION ALL SELECT m,'Breakout 12F',a,b FROM (VALUES ('OS2','MPO-APC','6×LC-UPC'),
        ('OM3','MPO-UPC','6×LC-UPC'), ('OM4','MPO-UPC','6×LC-UPC')) breakout(m,a,b)
), models AS (
    SELECT 'COR-' || mode || '-' || replace(upper(form),' ','-') || '-' || a || '-' || replace(b,'×','X') AS code,
           'Cordão ' || mode || ' ' || form || ' · ' || a || ' ↔ ' || b AS name,
           mode || ' ' || form || ' ' || a || '/' || b AS model
    FROM profiles
)
INSERT INTO noc.equipment_template (code, name, model, kind, ports)
SELECT d.code, d.name, d.model, 'patch_cord',
       '[{"label":"A","kind":"optical","direction":"in"},{"label":"Z","kind":"optical","direction":"out"}]'::jsonb
FROM models d
WHERE NOT EXISTS (SELECT FROM noc.equipment_template x WHERE upper(x.code) = d.code OR lower(btrim(x.name)) = lower(d.name))
  AND NOT EXISTS (SELECT FROM noc.cable_template x WHERE upper(x.code) = d.code)
  AND NOT EXISTS (SELECT FROM noc.catalog_type_code x WHERE upper(x.code) = d.code);

INSERT INTO noc.schema_migration (version) VALUES (34);
