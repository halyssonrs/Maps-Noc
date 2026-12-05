-- Extends only the first synthetic branch of the stage 1 fixture.
INSERT INTO noc.asset (code, kind, name, geom, notes)
VALUES
    ('POSTE-DEMO-01', 'pole', 'Poste da distribuição', ST_SetSRID(ST_MakePoint(-46.6004, -23.5486), 4326), 'Suporte fictício da CTO e da caixa de emenda.');

INSERT INTO noc.asset (code, kind, name, geom, mount_id, cto_capacity, notes)
SELECT demo.code, demo.kind, demo.name, pole.geom, pole.id, demo.capacity, demo.notes
FROM noc.asset AS pole
CROSS JOIN (VALUES
    ('CEO-DEMO-01', 'splice', 'Caixa de emenda da distribuição', NULL, 'Passagem de uma fibra de demonstração.'),
    ('CTO-DEMO-01', 'cto', 'CTO da distribuição', 8, 'Uma saída ocupada e uma saída spare cadastrada.')
) AS demo (code, kind, name, capacity, notes)
WHERE pole.code = 'POSTE-DEMO-01';

INSERT INTO noc.port (asset_id, label, kind, direction)
SELECT a.id, demo.label, 'optical', demo.direction
FROM (VALUES
    ('CEO-DEMO-01', 'IN-1', 'in'), ('CEO-DEMO-01', 'OUT-1', 'out'),
    ('CTO-DEMO-01', 'IN-1', 'in'), ('CTO-DEMO-01', 'OUT-1', 'out'), ('CTO-DEMO-01', 'OUT-2', 'out')
) AS demo(code, label, direction)
JOIN noc.asset AS a ON a.code = demo.code;

INSERT INTO noc.cable (code, name, geom)
VALUES ('CTO-FEED-01', 'Alimentação da CTO fictícia',
        ST_GeomFromText('LINESTRING(-46.6010 -23.5500,-46.6004 -23.5486)', 4326));

INSERT INTO noc.fiber (cable_id, strand)
SELECT id, 1 FROM noc.cable WHERE code = 'CTO-FEED-01';

INSERT INTO noc.cable_pole (cable_id, pole_id, position)
SELECT cable.id, pole.id, 1
FROM noc.cable AS cable CROSS JOIN noc.asset AS pole
WHERE cable.code IN ('CTO-FEED-01', 'DROP-01') AND pole.code = 'POSTE-DEMO-01';

UPDATE noc.optical_edge AS edge
SET upstream_port_id = output.id
FROM noc.asset AS original
JOIN noc.port AS old_output ON old_output.asset_id = original.id AND old_output.label = 'OUT-1'
CROSS JOIN noc.asset AS cto
JOIN noc.port AS output ON output.asset_id = cto.id AND output.label = 'OUT-1'
JOIN noc.fiber AS fiber ON fiber.strand = 1
JOIN noc.cable AS cable ON cable.id = fiber.cable_id AND cable.code = 'DROP-01'
WHERE original.code = 'SPLIT-N2' AND cto.code = 'CTO-DEMO-01'
  AND edge.upstream_port_id = old_output.id AND edge.fiber_id = fiber.id;

UPDATE noc.cable
SET geom = ST_GeomFromText('LINESTRING(-46.6004 -23.5486,-46.5980 -23.5480)', 4326)
WHERE code = 'DROP-01';

INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id)
SELECT upstream.id, downstream.id, demo.kind, fiber.id
FROM (VALUES
    ('SPLIT-N2', 'OUT-1', 'CEO-DEMO-01', 'IN-1', 'fiber', 'CTO-FEED-01'),
    ('CEO-DEMO-01', 'IN-1', 'CEO-DEMO-01', 'OUT-1', 'patch', NULL),
    ('CEO-DEMO-01', 'OUT-1', 'CTO-DEMO-01', 'IN-1', 'patch', NULL),
    ('CTO-DEMO-01', 'IN-1', 'CTO-DEMO-01', 'OUT-1', 'patch', NULL)
) AS demo(up_asset, up_label, down_asset, down_label, kind, cable_code)
JOIN noc.asset AS ua ON ua.code = demo.up_asset
JOIN noc.port AS upstream ON upstream.asset_id = ua.id AND upstream.label = demo.up_label
JOIN noc.asset AS da ON da.code = demo.down_asset
JOIN noc.port AS downstream ON downstream.asset_id = da.id AND downstream.label = demo.down_label
LEFT JOIN noc.cable AS cable ON cable.code = demo.cable_code
LEFT JOIN noc.fiber AS fiber ON fiber.cable_id = cable.id AND fiber.strand = 1;

INSERT INTO noc.customer (code, name, geom, notes)
SELECT replace(service.code, 'ACS-', 'CLI-'), demo.name, asset.geom, 'Registro e endereço fictícios.'
FROM (VALUES ('ACS-DEMO-01', 'Cliente Aurora'), ('ACS-DEMO-02', 'Cliente Horizonte'), ('ACS-DEMO-03', 'Cliente Ipê')) AS demo(code, name)
JOIN noc.access_service AS service ON service.code = demo.code
JOIN noc.port AS port ON port.id = service.ont_port_id
JOIN noc.asset AS asset ON asset.id = port.asset_id;

UPDATE noc.access_service AS service
SET customer_id = customer.id
FROM noc.customer AS customer
WHERE customer.code = replace(service.code, 'ACS-', 'CLI-')
  AND service.code IN ('ACS-DEMO-01', 'ACS-DEMO-02', 'ACS-DEMO-03');
