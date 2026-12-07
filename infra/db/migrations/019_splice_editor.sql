ALTER TABLE noc.asset ADD COLUMN splitter_profile jsonb CHECK (jsonb_typeof(splitter_profile) = 'object');
ALTER TABLE noc.port ADD COLUMN editor_fiber_id bigint REFERENCES noc.fiber(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX port_editor_termination_idx ON noc.port (asset_id, editor_fiber_id, direction)
    WHERE editor_fiber_id IS NOT NULL;

CREATE TABLE noc.splice_layout (
    enclosure_id bigint PRIMARY KEY REFERENCES noc.asset(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 1,
    positions jsonb NOT NULL CHECK (jsonb_typeof(positions) = 'object')
);

INSERT INTO noc.schema_migration (version) VALUES (19);
