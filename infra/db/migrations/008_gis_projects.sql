CREATE TABLE noc.gis_project (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    city text NOT NULL,
    region text NOT NULL,
    site_id bigint NOT NULL REFERENCES noc.site(id),
    archived boolean NOT NULL DEFAULT false
);

ALTER TABLE noc.asset ADD COLUMN project_id bigint REFERENCES noc.gis_project(id);
ALTER TABLE noc.cable ADD COLUMN project_id bigint REFERENCES noc.gis_project(id);
ALTER TABLE noc.customer ADD COLUMN project_id bigint REFERENCES noc.gis_project(id);
CREATE INDEX asset_project_idx ON noc.asset (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX cable_project_idx ON noc.cable (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX customer_project_idx ON noc.customer (project_id) WHERE project_id IS NOT NULL;

CREATE TABLE noc.inventory_revision (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id bigint,
    request_id uuid,
    entity text NOT NULL,
    record_id bigint NOT NULL,
    operation text NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE')),
    fields text[] NOT NULL
);
CREATE INDEX inventory_revision_entity_idx ON noc.inventory_revision (entity, record_id, id DESC);

CREATE FUNCTION noc.record_inventory_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, noc AS $$
DECLARE
    previous jsonb;
    current_row jsonb;
    modified text[];
BEGIN
    previous := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
    current_row := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
    SELECT array_agg(field ORDER BY field) INTO modified
      FROM jsonb_object_keys(previous || current_row) AS fields(field)
      WHERE previous -> field IS DISTINCT FROM current_row -> field;
    IF modified IS NOT NULL THEN
        INSERT INTO noc.inventory_revision (actor_id, request_id, entity, record_id, operation, fields)
        VALUES (NULLIF(current_setting('soul.inventory_actor', true), '')::bigint,
                NULLIF(current_setting('soul.inventory_request', true), '')::uuid,
                TG_TABLE_NAME, COALESCE(current_row ->> 'id', previous ->> 'id')::bigint, TG_OP, modified);
    END IF;
    RETURN NULL;
END;
$$;

DO $$
DECLARE entity text;
BEGIN
    FOREACH entity IN ARRAY ARRAY['gis_project', 'site', 'asset', 'port', 'cable', 'fiber',
                                  'customer', 'access_service', 'optical_edge', 'equipment_template', 'cable_template']
    LOOP
        EXECUTE format('CREATE TRIGGER inventory_revision AFTER INSERT OR UPDATE OR DELETE ON noc.%I
                        FOR EACH ROW EXECUTE FUNCTION noc.record_inventory_revision()', entity);
    END LOOP;
END;
$$;

INSERT INTO noc.schema_migration (version) VALUES (8);
