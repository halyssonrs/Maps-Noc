-- A confirmed baseline keeps the two inventories separate. Old payloads
-- are incomplete projections; never manufacture a baseline from them.
ALTER TABLE noc.netbox_object ADD COLUMN review_snapshot jsonb
    CHECK (review_snapshot IS NULL OR jsonb_typeof(review_snapshot) = 'object');
INSERT INTO noc.schema_migration (version) VALUES (43);
