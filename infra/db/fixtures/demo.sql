-- All names, routes, logins and events below are synthetic.
INSERT INTO noc.site (code, name, geom)
VALUES ('POP-DEMO', 'POP Demonstração', ST_SetSRID(ST_MakePoint(-46.6100, -23.5500), 4326));

INSERT INTO noc.asset (code, site_id, kind, vendor, geom)
SELECT demo.code, site.id, demo.kind, demo.vendor, ST_SetSRID(ST_MakePoint(demo.lon, demo.lat), 4326)
FROM (VALUES
    ('OLT-HW-01',    'POP-DEMO',      'olt',      'Huawei',    -46.6100, -23.5500),
    ('OLT-ZTE-01',   'POP-DEMO',      'olt',      'ZTE',       -46.6100, -23.5500),
    ('OLT-PKS-01',   'POP-DEMO',      'olt',      'Parks',     -46.6100, -23.5500),
    ('OLT-INT-01',   'POP-DEMO',      'olt',      'Intelbras', -46.6100, -23.5500),
    ('CORE-01',      'POP-DEMO',      'router',   NULL,        -46.6100, -23.5500),
    ('CORE-02',      NULL,            'router',   NULL,        -46.6250, -23.5400),
    ('SPLIT-N1',     NULL,            'splitter', NULL,        -46.6050, -23.5500),
    ('SPLIT-N2',     NULL,            'splitter', NULL,        -46.6010, -23.5500),
    ('ONT-DEMO-01',  NULL,            'ont',      NULL,        -46.5980, -23.5480),
    ('ONT-DEMO-02',  NULL,            'ont',      NULL,        -46.5980, -23.5520),
    ('ONT-DEMO-03',  NULL,            'ont',      NULL,        -46.6030, -23.5530)
) AS demo(code, site_code, kind, vendor, lon, lat)
LEFT JOIN noc.site AS site ON site.code = demo.site_code;

INSERT INTO noc.port (asset_id, label, kind)
SELECT asset.id, demo.label, demo.kind
FROM (VALUES
    ('OLT-HW-01', '0/1/0', 'pon'),
    ('OLT-ZTE-01', '1/1/1', 'pon'),
    ('OLT-PKS-01', '1', 'pon'),
    ('OLT-INT-01', '1', 'pon'),
    ('CORE-01', '100G-1', 'ethernet'),
    ('CORE-02', '100G-1', 'ethernet'),
    ('SPLIT-N1', 'IN', 'optical'),
    ('SPLIT-N1', 'OUT-1', 'optical'),
    ('SPLIT-N1', 'OUT-2', 'optical'),
    ('SPLIT-N2', 'IN', 'optical'),
    ('SPLIT-N2', 'OUT-1', 'optical'),
    ('SPLIT-N2', 'OUT-2', 'optical'),
    ('ONT-DEMO-01', 'GPON', 'optical'),
    ('ONT-DEMO-02', 'GPON', 'optical'),
    ('ONT-DEMO-03', 'GPON', 'optical')
) AS demo(asset_code, label, kind)
JOIN noc.asset AS asset ON asset.code = demo.asset_code;

INSERT INTO noc.cable (code, geom)
VALUES
    ('FEEDER-DEMO', ST_GeomFromText('LINESTRING(-46.6100 -23.5500,-46.6070 -23.5490,-46.6050 -23.5500)', 4326)),
    ('DIST-DEMO', ST_GeomFromText('LINESTRING(-46.6050 -23.5500,-46.6010 -23.5500)', 4326)),
    ('DROP-01', ST_GeomFromText('LINESTRING(-46.6010 -23.5500,-46.5980 -23.5480)', 4326)),
    ('DROP-02', ST_GeomFromText('LINESTRING(-46.6010 -23.5500,-46.5980 -23.5520)', 4326)),
    ('DROP-03', ST_GeomFromText('LINESTRING(-46.6050 -23.5500,-46.6030 -23.5530)', 4326));

INSERT INTO noc.fiber (cable_id, strand)
SELECT id, 1 FROM noc.cable;

INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id)
SELECT upstream.id, downstream.id, demo.kind, fiber.id
FROM (VALUES
    ('OLT-HW-01', '0/1/0',  'SPLIT-N1', 'IN',       'fiber', 'FEEDER-DEMO'),
    ('SPLIT-N1',  'IN',     'SPLIT-N1', 'OUT-1',    'split', NULL),
    ('SPLIT-N1',  'IN',     'SPLIT-N1', 'OUT-2',    'split', NULL),
    ('SPLIT-N1',  'OUT-1',  'SPLIT-N2', 'IN',       'fiber', 'DIST-DEMO'),
    ('SPLIT-N1',  'OUT-2',  'ONT-DEMO-03', 'GPON',  'fiber', 'DROP-03'),
    ('SPLIT-N2',  'IN',     'SPLIT-N2', 'OUT-1',    'split', NULL),
    ('SPLIT-N2',  'IN',     'SPLIT-N2', 'OUT-2',    'split', NULL),
    ('SPLIT-N2',  'OUT-1',  'ONT-DEMO-01', 'GPON',  'fiber', 'DROP-01'),
    ('SPLIT-N2',  'OUT-2',  'ONT-DEMO-02', 'GPON',  'fiber', 'DROP-02')
) AS demo(up_asset, up_label, down_asset, down_label, kind, cable_code)
JOIN noc.asset AS upstream_asset ON upstream_asset.code = demo.up_asset
JOIN noc.port AS upstream ON upstream.asset_id = upstream_asset.id AND upstream.label = demo.up_label
JOIN noc.asset AS downstream_asset ON downstream_asset.code = demo.down_asset
JOIN noc.port AS downstream ON downstream.asset_id = downstream_asset.id AND downstream.label = demo.down_label
LEFT JOIN noc.cable AS cable ON cable.code = demo.cable_code
LEFT JOIN noc.fiber AS fiber ON fiber.cable_id = cable.id AND fiber.strand = 1;

INSERT INTO noc.backbone_link (code, port_a_id, port_z_id, capacity_bps, geom)
SELECT 'BB-DEMO-100G', a.id, z.id, 100000000000, ST_MakeLine(core_a.geom, core_z.geom)
FROM noc.asset AS core_a
JOIN noc.port AS a ON a.asset_id = core_a.id AND a.label = '100G-1'
CROSS JOIN noc.asset AS core_z
JOIN noc.port AS z ON z.asset_id = core_z.id AND z.label = '100G-1'
WHERE core_a.code = 'CORE-01' AND core_z.code = 'CORE-02';

INSERT INTO noc.access_service (code, pppoe_login, ont_port_id)
SELECT demo.code, demo.login, port.id
FROM (VALUES
    ('ACS-DEMO-01', 'demo01@example.test', 'ONT-DEMO-01'),
    ('ACS-DEMO-02', 'demo02@example.test', 'ONT-DEMO-02'),
    ('ACS-DEMO-03', 'demo03@example.test', 'ONT-DEMO-03')
) AS demo(code, login, asset_code)
JOIN noc.asset AS asset ON asset.code = demo.asset_code
JOIN noc.port AS port ON port.asset_id = asset.id AND port.label = 'GPON';

INSERT INTO noc.integration_source (code, kind)
VALUES ('ZABBIX-DEMO', 'zabbix'), ('RADIUS-DEMO', 'radius');

INSERT INTO noc.external_reference (source_id, object_kind, external_key, asset_id)
SELECT source.id, 'host', 'host-demo-01', asset.id
FROM noc.integration_source AS source
CROSS JOIN noc.asset AS asset
WHERE source.code = 'ZABBIX-DEMO' AND asset.code = 'OLT-HW-01';

INSERT INTO noc.external_reference (source_id, object_kind, external_key, access_service_id)
SELECT source.id, 'pppoe_login', service.pppoe_login, service.id
FROM noc.integration_source AS source
CROSS JOIN noc.access_service AS service
WHERE source.code = 'RADIUS-DEMO';

INSERT INTO noc.operational_event (source_id, dedup_key, kind, occurred_at, received_at, asset_id)
SELECT source.id, 'problem-demo-01', 'device_unreachable', '2026-01-01 12:00:00+00',
       '2026-01-01 12:00:05+00', ref.asset_id
FROM noc.integration_source AS source
JOIN noc.external_reference AS ref ON ref.source_id = source.id
WHERE source.code = 'ZABBIX-DEMO' AND ref.external_key = 'host-demo-01';

INSERT INTO noc.operational_event (source_id, dedup_key, kind, occurred_at, received_at, access_service_id)
SELECT source.id, 'accounting-demo-01-stop', 'pppoe_session_stopped', '2026-01-01 12:00:20+00',
       '2026-01-01 12:00:25+00', ref.access_service_id
FROM noc.integration_source AS source
JOIN noc.external_reference AS ref ON ref.source_id = source.id
WHERE source.code = 'RADIUS-DEMO' AND ref.external_key = 'demo01@example.test';
