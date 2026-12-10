-- Extend the existing palette without recoloring records or changing map layers.
ALTER TABLE noc.asset DROP CONSTRAINT asset_check2;
ALTER TABLE noc.asset ADD CONSTRAINT asset_marker_color_check CHECK (
    marker_color IN ('graphite', 'white', 'gray', 'yellow', 'orange', 'green', 'blue', 'red', 'purple')
);
ALTER TABLE noc.asset ADD COLUMN marker_style text CHECK (
    marker_style IS NULL OR
    (kind = 'olt' AND marker_style IN ('compact', 'rack', 'modular')) OR
    (kind IN ('router', 'switch') AND marker_style IN ('compact', 'rack'))
);

INSERT INTO noc.schema_migration (version) VALUES (32);
