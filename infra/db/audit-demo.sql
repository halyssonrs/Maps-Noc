-- Candidatos, não prova de origem. Compare antes de arquivar qualquer registro.
BEGIN READ ONLY;

WITH candidate(kind, code) AS (
    SELECT 'POP', code FROM noc.site WHERE code IN ('POP-DEMO','POP-FTTH')
    UNION ALL
    SELECT 'Equipamento', code FROM noc.asset WHERE code IN (
        'OLT-HW-01','OLT-ZTE-01','OLT-PKS-01','OLT-INT-01','CORE-01','CORE-02',
        'SPLIT-N1','SPLIT-N2','ONT-DEMO-01','ONT-DEMO-02','ONT-DEMO-03',
        'POSTE-DEMO-01','CEO-DEMO-01','CTO-DEMO-01','POSTE-FTTH-01','RACK-FTTH-01',
        'OLT-FTTH-01','SW-FTTH-01','NE8000-FTTH-01','SRV-FTTH-01','MOD-FTTH-01',
        'DIO-FTTH-01','PATCH-FTTH-01','ONU-FTTH-01','CTO-FTTH-01','SPLIT-FTTH-01')
    UNION ALL
    SELECT 'Cabo', code FROM noc.cable WHERE code IN (
        'FEEDER-DEMO','DIST-DEMO','DROP-01','DROP-02','DROP-03','CTO-FEED-01','CABO-FTTH-01','CABO-FTTH-02')
    UNION ALL
    SELECT 'Cliente', code FROM noc.customer WHERE code IN ('CLI-DEMO-01','CLI-DEMO-02','CLI-DEMO-03','CLI-FTTH-01')
    UNION ALL
    SELECT 'Serviço', code FROM noc.access_service WHERE (code, pppoe_login) IN (
        ('ACS-DEMO-01','demo01@example.test'),('ACS-DEMO-02','demo02@example.test'),
        ('ACS-DEMO-03','demo03@example.test'),('ACS-FTTH-01','cliente.ftth@example.test'))
    UNION ALL
    SELECT 'Backbone', code FROM noc.backbone_link WHERE code = 'BB-DEMO-100G'
    UNION ALL
    SELECT 'Projeto', code FROM noc.gis_project WHERE code = 'GIS-DEMO'
    UNION ALL
    SELECT 'Modelo de equipamento', model FROM noc.equipment_template
        WHERE vendor = 'Fabricante fictício' AND model IN ('OLT-8P','CTO-8','ONU-1P','PLC-1X8')
    UNION ALL
    SELECT 'Modelo de cabo', model FROM noc.cable_template
        WHERE vendor = 'Fabricante fictício' AND model IN ('ASU-12','DUT-24','DROP-1')
    UNION ALL
    SELECT 'Fonte', code FROM noc.integration_source WHERE code IN ('ZABBIX-DEMO','RADIUS-DEMO')
    UNION ALL
    SELECT 'Host simulado Zabbix', id FROM noc.zabbix_host WHERE id IN ('demo:1','demo:2','demo:3','demo:4')
)
SELECT kind AS tipo, code AS identificador_candidato FROM candidate ORDER BY 1, 2;

COMMIT;
