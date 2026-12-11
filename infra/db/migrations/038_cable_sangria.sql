-- A continuous uncut fibre is represented by a zero-loss internal link.
-- The physical cable reference survives subdivision of the route.
ALTER TABLE noc.optical_edge ADD COLUMN continuous boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT optical_edge_continuous_patch CHECK (
        NOT continuous OR (kind='patch' AND fiber_id IS NULL AND cord_template_id IS NULL));
ALTER TABLE noc.cable ADD COLUMN physical_cable_code text;
INSERT INTO noc.schema_migration (version) VALUES (38);
