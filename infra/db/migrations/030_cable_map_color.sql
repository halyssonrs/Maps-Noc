-- Visual override only; existing cables continue to inherit the capacity palette.
ALTER TABLE noc.cable ADD COLUMN map_color text
    CHECK (map_color ~ '^#[0-9A-Fa-f]{6}$');

INSERT INTO noc.schema_migration (version) VALUES (30);
