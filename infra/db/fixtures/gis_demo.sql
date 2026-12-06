INSERT INTO noc.gis_project (code, name, city, region, site_id)
SELECT 'GIS-DEMO', 'Expansão FTTH fictícia', 'São Paulo', 'Centro', id FROM noc.site WHERE code = 'POP-DEMO';
