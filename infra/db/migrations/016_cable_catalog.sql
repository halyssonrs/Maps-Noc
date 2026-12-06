ALTER TABLE noc.cable_template
    DROP CONSTRAINT cable_template_check,
    DROP CONSTRAINT cable_template_fibers_per_tube_check,
    ADD CHECK (fibers_per_tube BETWEEN 1 AND 144 AND fibers_per_tube <= strand_count),
    ADD COLUMN fiber_type text CHECK (fiber_type IN ('G.652D', 'G.657A1', 'G.657A2')),
    ADD COLUMN attenuation_db_km jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(attenuation_db_km) = 'object'),
    ADD COLUMN color_standard text NOT NULL DEFAULT 'legacy' CHECK (color_standard IN ('legacy', 'abnt', 'tia598', 'custom')),
    ADD COLUMN fiber_marks text[] NOT NULL DEFAULT '{}',
    ADD COLUMN tube_marks text[] NOT NULL DEFAULT '{}';

ALTER TABLE noc.fiber ADD COLUMN inventory_state text NOT NULL DEFAULT 'free'
    CHECK (inventory_state IN ('free', 'reserved', 'maintenance'));

ALTER TABLE noc.optical_edge
    ADD COLUMN splice_in_edge_id bigint REFERENCES noc.optical_edge(id) ON DELETE CASCADE,
    ADD COLUMN splice_out_edge_id bigint REFERENCES noc.optical_edge(id) ON DELETE CASCADE,
    ADD CONSTRAINT optical_edge_splice_pair CHECK (
        (splice_in_edge_id IS NULL AND splice_out_edge_id IS NULL)
        OR (kind = 'patch' AND splice_in_edge_id IS NOT NULL AND splice_out_edge_id IS NOT NULL
            AND splice_in_edge_id <> splice_out_edge_id)
    );
CREATE INDEX optical_edge_splice_in_idx ON noc.optical_edge (splice_in_edge_id) WHERE splice_in_edge_id IS NOT NULL;
CREATE INDEX optical_edge_splice_out_idx ON noc.optical_edge (splice_out_edge_id) WHERE splice_out_edge_id IS NOT NULL;

INSERT INTO noc.schema_migration (version) VALUES (16);
