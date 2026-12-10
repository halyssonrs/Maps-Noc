-- Generic profiles only. No vendor specifications or installed assets are inferred.
ALTER TABLE noc.equipment_template ADD COLUMN splitter_catalog jsonb CHECK (
    splitter_catalog IS NULL OR (
        kind = 'splitter' AND jsonb_typeof(splitter_catalog) = 'object'
        AND splitter_catalog ?& ARRAY['technology', 'inputs', 'outputs', 'shares']
    )
);

SELECT pg_advisory_xact_lock(821014);
WITH balanced(technology, inputs, counts) AS (VALUES
    ('PLC', 1, ARRAY[2,3,4,5,6,7,8,9,12,16,24,32,48,64,128]),
    ('PLC', 2, ARRAY[2,4,8,16,32,64,128]),
    ('FBT', 1, ARRAY[2,3,4]),
    ('FBT', 2, ARRAY[2])
), ratios(technology, inputs, outputs, suffix, ratio, shares) AS (
    SELECT technology, inputs, n, '', '', ARRAY[]::numeric[]
      FROM balanced CROSS JOIN LATERAL unnest(counts) variants(n)
    UNION ALL
    SELECT technology, inputs, 2, '-' || low || '-' || (100 - low), ' · ' || low || '/' || (100 - low) || '%',
           ARRAY[low, 100 - low]::numeric[]
      FROM (VALUES
          ('FBT', 1, ARRAY[1,2,5,10,15,20,25,30,35,40]),
          ('FBT', 2, ARRAY[1,10,30]),
          ('PLC', 1, ARRAY[2,5,10,20,30,40])
      ) AS taps(technology, inputs, percents) CROSS JOIN LATERAL unnest(percents) variants(low)
    UNION ALL
    SELECT 'PLC', 1, n, '-' || main || '-' || (100 - main),
           ' · ' || main || '/' || (100 - main) || '% (passagem/derivações)',
           ARRAY[main]::numeric[] || array_fill((100 - main)::numeric / (n - 1), ARRAY[n - 1])
      FROM (VALUES (5,85), (9,60), (9,70), (9,80), (9,85), (17,70), (17,80)) branches(n, main)
), profiles AS (
    SELECT 'SPL-' || technology || '-' || inputs || 'X' || outputs || suffix AS code,
           'Splitter ' || technology || ' ' || inputs || 'x' || outputs || ratio AS name,
           jsonb_build_object('technology', technology, 'inputs', inputs, 'outputs', outputs, 'shares', shares) AS profile,
           (SELECT jsonb_agg(jsonb_build_object(
               'label', CASE WHEN n > 0 THEN 'OUT-' || n WHEN inputs = 1 THEN 'IN' ELSE 'IN-' || (1 - n) END,
               'kind', 'optical', 'direction', CASE WHEN n <= 0 THEN 'in' ELSE 'out' END
           ) ORDER BY (n > 0), abs(n)) FROM generate_series(1 - inputs, outputs) n) AS ports
    FROM ratios
)
INSERT INTO noc.equipment_template (code, name, kind, ports, splitter_catalog)
SELECT d.code, d.name, 'splitter', d.ports, d.profile FROM profiles d
WHERE NOT EXISTS (SELECT 1 FROM noc.equipment_template x WHERE upper(x.code) = d.code OR lower(btrim(x.name)) = lower(d.name))
  AND NOT EXISTS (SELECT 1 FROM noc.cable_template x WHERE upper(x.code) = d.code)
  AND NOT EXISTS (SELECT 1 FROM noc.catalog_type_code x WHERE upper(x.code) = d.code);

INSERT INTO noc.schema_migration (version) VALUES (29);
