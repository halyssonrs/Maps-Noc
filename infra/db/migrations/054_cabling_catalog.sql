-- Reference copper patch leads. Existing undocumented Ethernet edges remain unchanged.
SELECT pg_advisory_xact_lock(821014);
INSERT INTO noc.equipment_template(code,name,model,kind,ports)
SELECT code, 'Cabo Ethernet RJ45 ' || category, category, 'patch_cord',
       '[{"label":"A","kind":"ethernet","direction":"in"},{"label":"Z","kind":"ethernet","direction":"out"}]'::jsonb
FROM (VALUES ('COR-ETH-CAT5E','Cat5e'), ('COR-ETH-CAT6','Cat6'), ('COR-ETH-CAT6A','Cat6A')) AS p(code,category)
WHERE NOT EXISTS (SELECT FROM noc.equipment_template x WHERE upper(x.code)=p.code OR lower(x.name)=lower('Cabo Ethernet RJ45 ' || p.category))
  AND NOT EXISTS (SELECT FROM noc.cable_template x WHERE upper(x.code)=p.code)
  AND NOT EXISTS (SELECT FROM noc.catalog_type_code x WHERE upper(x.code)=p.code);
INSERT INTO noc.schema_migration(version) VALUES (54);
