-- Provenance is independent of the last sync action. Never infer import
-- ownership from name alone or from a previously adopted local record.
ALTER TABLE noc.netbox_object ADD COLUMN import_owned boolean NOT NULL DEFAULT false;

UPDATE noc.netbox_object o SET import_owned=true
WHERE (o.object_type, o.local_kind) IN (('site','site'),('rack','asset'),('device','asset'),('interface','port'))
  AND o.local_id IS NOT NULL
  AND (
    o.last_action='created'
    OR EXISTS (
      SELECT 1 FROM noc.netbox_preview p
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.plan)='array' THEN p.plan ELSE '[]'::jsonb END) item
      WHERE p.source_id=o.source_id AND p.applied_at=o.first_seen_at
        AND item->>'object_type'=o.object_type AND item->>'netbox_id'=o.object_id::text
        AND item->>'action'='create'
        AND NOT EXISTS (
          SELECT 1 FROM noc.netbox_preview later
          CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(later.plan)='array' THEN later.plan ELSE '[]'::jsonb END) adoption
          WHERE later.source_id=o.source_id AND later.applied_at>p.applied_at
            AND adoption->>'object_type'=o.object_type AND adoption->>'netbox_id'=o.object_id::text
            AND adoption->>'adopt_link'='true'
        )
    )
    OR EXISTS (
      SELECT 1 FROM noc.audit_event a
      WHERE a.action='netbox_periodic_create' AND a.entity_type=o.object_type AND a.entity_id=o.local_id
        AND a.details->>'netbox_id'=o.object_id::text
    )
  );
INSERT INTO noc.schema_migration(version) VALUES (49);
