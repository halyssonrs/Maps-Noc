INSERT INTO noc.site (code, name, geom, notes, city)
VALUES (
    'POP-FTTH', 'POP FTTH Fortaleza',
    ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
    'POP de demonstração do editor de infraestrutura FTTH.',
    'Fortaleza/CE'
);

INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, capacity, slot_count, slot, geom, notes)
VALUES (
    'POSTE-FTTH-01', 'Poste FTTH 01', 'pole', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), NULL, 'Local', 'Poste 12 m',
    NULL, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.548), 4326),
    'Poste de suporte para DIO e CTO.'
);

INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, capacity, slot_count, slot, geom, notes)
VALUES (
    'RACK-FTTH-01', 'Rack 24U', 'rack', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), NULL, 'Ralco', 'Rack 24U',
    24, 24, NULL, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
    'Rack de equipamentos com 24 posições (U).'
);

INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, capacity, slot_count, slot, geom, notes)
VALUES
    ('OLT-FTTH-01', 'OLT FTTH 01', 'olt', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'RACK-FTTH-01'), 'Huawei', 'MA5800T',
     32, NULL, 1, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
     'OLT com 32 portas PON e 8 interfaces Ethernet, na posição 1 do rack.'),
    ('SW-FTTH-01', 'Switch 24G', 'switch', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'RACK-FTTH-01'), 'Huawei', 'S5720S-28X-LI-24S',
     24, NULL, 2, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
     'Switch de agregação na posição 2 do rack.'),
    ('NE8000-FTTH-01', 'Roteador NE8000', 'router', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'RACK-FTTH-01'), 'Huawei', 'NE8000E',
     16, NULL, 3, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
     'Roteador Huawei NE8000 na posição 3 do rack.'),
    ('SRV-FTTH-01', 'Servidor de monitoramento', 'server', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'RACK-FTTH-01'), 'Dell', 'PowerEdge R350',
     1, NULL, 4, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
     'Servidor na posição 4 do rack.'),
    ('MOD-FTTH-01', 'Módulo óptico SFP+', 'optical_module', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'RACK-FTTH-01'), 'Huawei', 'QUIDDPA1',
     1, NULL, 5, ST_SetSRID(ST_MakePoint(-46.633, -23.551), 4326),
     'Módulo óptico na posição 5 do rack.'),
    ('DIO-FTTH-01', 'DIO FTTH 01', 'dio', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'POSTE-FTTH-01'), 'Huawei', 'DIO-24F',
     24, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.548), 4326),
     'DIO com 24 portas ópticas no poste.'),
    ('PATCH-FTTH-01', 'Patch cord 2', 'patch_cord', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'POSTE-FTTH-01'), 'Commscope', 'PC-2-LES',
     2, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.548), 4326),
     'Patch cord de 2 portas Ethernet no poste.'),
    ('ONU-FTTH-01', 'ONU FTTH 01', 'ont', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), NULL, 'FiberHome', 'HG8240',
     1, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.540), 4326),
     'ONU do cliente fictício.'),
    ('CTO-FTTH-01', 'CTO FTTH 01', 'cto', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'POSTE-FTTH-01'), 'Huawei', 'CTO-8F',
     NULL, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.548), 4326),
     'CTO de 8 fibras no poste.');

INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, capacity, slot_count, slot, geom, notes)
VALUES (
    'SPLIT-FTTH-01', 'Splitter 1X8', 'splitter', (SELECT id FROM noc.site WHERE code = 'POP-FTTH'), (SELECT id FROM noc.asset WHERE code = 'CTO-FTTH-01'), 'Commscope', 'DCF-8-12',
    NULL, NULL, NULL, ST_SetSRID(ST_MakePoint(-46.630, -23.548), 4326),
    'Splitter 1x8 hospedado na CTO.'
);

INSERT INTO noc.port (asset_id, label, kind, direction, notes)
SELECT a.id, x.label, x.kind, x.direction, x.notes
FROM noc.asset a
JOIN (VALUES
    ('OLT-FTTH-01', 'PON 1', 'pon', 'out', 'Porta PON 1'),
    ('OLT-FTTH-01', 'PON 2', 'pon', 'out', 'Porta PON 2'),
    ('OLT-FTTH-01', 'ETH 1', 'ethernet', 'out', 'Interface Ethernet 1'),
    ('OLT-FTTH-01', 'ETH 2', 'ethernet', 'out', 'Interface Ethernet 2'),
    ('OLT-FTTH-01', 'ETH 3', 'ethernet', 'out', 'Interface Ethernet 3'),
    ('OLT-FTTH-01', 'ETH 4', 'ethernet', 'out', 'Interface Ethernet 4'),
    ('SW-FTTH-01', 'ETH 1', 'ethernet', 'out', 'Porta de agregação 1'),
    ('SW-FTTH-01', 'ETH 2', 'ethernet', 'out', 'Porta de agregação 2'),
    ('SW-FTTH-01', 'ETH 3', 'ethernet', 'out', 'Porta de agregação 3'),
    ('SW-FTTH-01', 'ETH 4', 'ethernet', 'out', 'Porta de agregação 4'),
    ('NE8000-FTTH-01', 'ETH 1', 'ethernet', 'out', 'Interface WAN 1'),
    ('NE8000-FTTH-01', 'ETH 2', 'ethernet', 'out', 'Interface LAN 1'),
    ('SRV-FTTH-01', 'ETH 1', 'ethernet', 'out', 'Interface de gestão'),
    ('SRV-FTTH-01', 'ETH 2', 'ethernet', 'out', 'Interface de dados'),
    ('DIO-FTTH-01', 'IN 1', 'optical', 'in', 'Recepção da OLT'),
    ('DIO-FTTH-01', 'IN 2', 'optical', 'in', 'Recepção da OLT'),
    ('DIO-FTTH-01', 'OUT 13', 'optical', 'out', 'Distribuição para o splitter'),
    ('DIO-FTTH-01', 'OUT 14', 'optical', 'out', 'Distribuição reservada'),
    ('CTO-FTTH-01', 'OUT 1', 'optical', 'out', 'Porta de saída da CTO'),
    ('CTO-FTTH-01', 'OUT 2', 'optical', 'out', 'Porta de saída da CTO'),
    ('SPLIT-FTTH-01', 'IN', 'optical', 'in', 'Entrada do splitter'),
    ('SPLIT-FTTH-01', 'OUT-1', 'optical', 'out', 'Saída do splitter'),
    ('SPLIT-FTTH-01', 'OUT-2', 'optical', 'out', 'Saída do splitter'),
    ('PATCH-FTTH-01', 'A', 'ethernet', 'out', 'Porta do lado da OLT'),
    ('PATCH-FTTH-01', 'B', 'ethernet', 'in', 'Porta do lado do switch'),
    ('MOD-FTTH-01', 'OPT 1', 'optical', 'out', 'Porta do módulo óptico'),
    ('ONU-FTTH-01', 'GPON', 'optical', 'in', 'Porta de entrada da ONU')
) AS x(code, label, kind, direction, notes)
ON a.code = x.code;

WITH cable AS (
    INSERT INTO noc.cable (code, geom, notes)
    VALUES (
        'CABO-FTTH-01', ST_GeomFromGeoJSON('{"type":"LineString","coordinates":[[-46.633,-23.551],[-46.630,-23.548]]}'),
        'Alimentador 12 fibras do POP ao poste.'
    ) RETURNING id
)
INSERT INTO noc.fiber (cable_id, strand)
SELECT cable.id, s FROM cable, generate_series(1, 12) AS s;

WITH cable AS (
    INSERT INTO noc.cable (code, geom, notes)
    VALUES (
        'CABO-FTTH-02', ST_GeomFromGeoJSON('{"type":"LineString","coordinates":[[-46.630,-23.548],[-46.630,-23.540]]}'),
        'Drop de 2 fibras do poste à ONU.'
    ) RETURNING id
)
INSERT INTO noc.fiber (cable_id, strand)
SELECT cable.id, s FROM cable, generate_series(1, 2) AS s;

INSERT INTO noc.cable_pole (cable_id, pole_id, position)
SELECT c.id, p.id, 1
FROM noc.cable c, noc.asset p
WHERE c.code = 'CABO-FTTH-01' AND p.code = 'POSTE-FTTH-01';

INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id)
SELECT up.id, down.id, x.kind, fiber.id
FROM (VALUES
    ('OLT-FTTH-01', 'PON 1', 'DIO-FTTH-01', 'IN 1', 'fiber', 'CABO-FTTH-01', 1),
    ('OLT-FTTH-01', 'PON 2', 'DIO-FTTH-01', 'IN 2', 'fiber', 'CABO-FTTH-01', 2),
    ('DIO-FTTH-01', 'OUT 13', 'SPLIT-FTTH-01', 'IN', 'fiber', 'CABO-FTTH-01', 3),
    ('SPLIT-FTTH-01', 'OUT-1', 'ONU-FTTH-01', 'GPON', 'fiber', 'CABO-FTTH-02', 1),
    ('OLT-FTTH-01', 'ETH 1', 'PATCH-FTTH-01', 'A', 'patch', NULL, NULL),
    ('PATCH-FTTH-01', 'B', 'SW-FTTH-01', 'ETH 1', 'patch', NULL, NULL),
    ('OLT-FTTH-01', 'ETH 2', 'SW-FTTH-01', 'ETH 2', 'patch', NULL, NULL),
    ('NE8000-FTTH-01', 'ETH 1', 'SW-FTTH-01', 'ETH 3', 'patch', NULL, NULL),
    ('SRV-FTTH-01', 'ETH 1', 'SW-FTTH-01', 'ETH 4', 'patch', NULL, NULL)
) AS x(upstream_code, upstream_label, downstream_code, downstream_label, kind, cable_code, strand)
JOIN noc.port up
  ON up.asset_id = (SELECT id FROM noc.asset WHERE code = x.upstream_code)
 AND up.label = x.upstream_label
JOIN noc.port down
  ON down.asset_id = (SELECT id FROM noc.asset WHERE code = x.downstream_code)
 AND down.label = x.downstream_label
LEFT JOIN noc.fiber fiber
  ON fiber.cable_id = (SELECT id FROM noc.cable WHERE code = x.cable_code)
 AND fiber.strand = x.strand
WHERE (x.kind = 'patch' AND fiber.id IS NULL)
   OR (x.kind = 'fiber' AND fiber.id IS NOT NULL);

INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind)
SELECT up.id, down.id, 'split'
FROM noc.port up
JOIN noc.port down ON down.asset_id = up.asset_id AND down.label = 'OUT-1'
JOIN noc.asset a ON a.id = up.asset_id AND a.code = 'SPLIT-FTTH-01' AND up.label = 'IN'
WHERE up.kind = 'optical' AND up.direction = 'in';

INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind)
SELECT up.id, down.id, 'split'
FROM noc.port up
JOIN noc.port down ON down.asset_id = up.asset_id
    AND down.label = CASE up.label WHEN 'IN 1' THEN 'OUT 13' WHEN 'IN 2' THEN 'OUT 14' END
JOIN noc.asset a ON a.id = up.asset_id AND a.code = 'DIO-FTTH-01'
WHERE up.kind = 'optical' AND up.direction = 'in' AND up.label IN ('IN 1', 'IN 2');

INSERT INTO noc.customer (code, name, geom, notes)
VALUES (
    'CLI-FTTH-01', 'Cliente fictício FTTH',
    ST_SetSRID(ST_MakePoint(-46.630, -23.540), 4326),
    'Cliente fictício vinculado à ONU-FTTH-01.'
);

INSERT INTO noc.access_service (code, pppoe_login, ont_port_id, customer_id)
SELECT 'ACS-FTTH-01', 'cliente.ftth@example.test', ont.id, customer.id
FROM noc.port ont
JOIN noc.asset a ON a.id = ont.asset_id
JOIN noc.customer customer ON customer.code = 'CLI-FTTH-01'
WHERE a.code = 'ONU-FTTH-01' AND ont.label = 'GPON' AND ont.kind = 'optical' AND ont.direction = 'in';
