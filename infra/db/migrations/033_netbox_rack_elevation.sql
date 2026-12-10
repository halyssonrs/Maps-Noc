CREATE TABLE noc.netbox_rack_layout (
    rack_id bigint PRIMARY KEY REFERENCES noc.asset(id) ON DELETE CASCADE,
    start_unit integer NOT NULL CHECK (start_unit BETWEEN 0 AND 999),
    descending boolean NOT NULL
);

CREATE TABLE noc.netbox_rack_placement (
    asset_id bigint PRIMARY KEY REFERENCES noc.asset(id) ON DELETE CASCADE,
    rack_id bigint NOT NULL REFERENCES noc.netbox_rack_layout(rack_id) ON DELETE CASCADE,
    unit numeric(5,1) CHECK (unit >= 0 AND mod(unit, 0.5) = 0),
    height numeric(4,1) NOT NULL CHECK (height BETWEEN 0 AND 60 AND mod(height, 0.5) = 0),
    face text CHECK (face IN ('front', 'rear')),
    full_depth boolean,
    CHECK (asset_id <> rack_id),
    CHECK (unit IS NULL OR (height > 0 AND face IS NOT NULL AND full_depth IS NOT NULL))
);
CREATE INDEX netbox_rack_placement_rack ON noc.netbox_rack_placement(rack_id);

INSERT INTO noc.schema_migration (version) VALUES (33);
