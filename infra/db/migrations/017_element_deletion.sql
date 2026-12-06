-- Migração 017: lixeira de inventário, validação de dependências no PostgreSQL
-- e auditoria detalhada de operações de exclusão.
--
-- Registros são arquivados com deleted_at, nunca apagados automaticamente. A
-- exclusão definitiva é separada, exige administrador e confirmação do código.

ALTER TABLE noc.site ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE noc.asset ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE noc.cable ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE noc.customer ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE noc.equipment_template ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE noc.cable_template ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS site_deleted_idx ON noc.site (deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS asset_deleted_idx ON noc.asset (deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS cable_deleted_idx ON noc.cable (deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_deleted_idx ON noc.customer (deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS equipment_template_deleted_idx
    ON noc.equipment_template (deleted_at DESC) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS cable_template_deleted_idx
    ON noc.cable_template (deleted_at DESC) WHERE deleted_at IS NOT NULL;

-- O histórico de inventário passa a distinguir arquivamento e restauração.
ALTER TABLE noc.inventory_revision DROP CONSTRAINT IF EXISTS inventory_revision_operation_check;
ALTER TABLE noc.inventory_revision ADD CONSTRAINT inventory_revision_operation_check
    CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE', 'ARCHIVE', 'RESTORE'));

CREATE OR REPLACE FUNCTION noc.record_inventory_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, noc AS $$
DECLARE
    previous jsonb;
    current_row jsonb;
    modified text[];
    operation text;
BEGIN
    previous := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE '{}'::jsonb END;
    current_row := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE '{}'::jsonb END;
    SELECT array_agg(field ORDER BY field) INTO modified
      FROM jsonb_object_keys(previous || current_row) AS fields(field)
     WHERE previous -> field IS DISTINCT FROM current_row -> field;
    IF modified IS NOT NULL THEN
        IF TG_OP = 'UPDATE'
           AND to_jsonb(NEW) ? 'deleted_at'
           AND to_jsonb(NEW) ->> 'deleted_at' IS DISTINCT FROM to_jsonb(OLD) ->> 'deleted_at' THEN
            operation := CASE WHEN to_jsonb(NEW) ->> 'deleted_at' IS NULL THEN 'RESTORE' ELSE 'ARCHIVE' END;
        ELSE
            operation := TG_OP;
        END IF;
        INSERT INTO noc.inventory_revision (actor_id, request_id, entity, record_id, operation, fields)
        VALUES (NULLIF(current_setting('soul.inventory_actor', true), '')::bigint,
                NULLIF(current_setting('soul.inventory_request', true), '')::uuid,
                TG_TABLE_NAME, COALESCE(current_row ->> 'id', previous ->> 'id')::bigint, operation, modified);
    END IF;
    RETURN NULL;
END;
$$;

-- Última linha de defesa: um DELETE direto no PostgreSQL não remove um registro
-- com dependências ativas. A API também valida antes e devolve 409 com os detalhes.
CREATE OR REPLACE FUNCTION noc.reject_dependent_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, noc AS $$
DECLARE
    dependent_count integer;
BEGIN
    CASE TG_TABLE_NAME
        WHEN 'site' THEN
            SELECT count(*) INTO dependent_count FROM (
                SELECT 1 FROM noc.asset WHERE site_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.gis_project WHERE site_id = OLD.id
            ) dependents;
        WHEN 'asset' THEN
            SELECT count(*) INTO dependent_count FROM (
                SELECT 1 FROM noc.asset WHERE mount_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.port WHERE asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.optical_edge e
                    JOIN noc.port p ON p.id IN (e.upstream_port_id, e.downstream_port_id)
                   WHERE p.asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.access_service s
                    JOIN noc.port p ON p.id = s.ont_port_id
                   WHERE p.asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.cable c
                 WHERE c.origin_asset_id = OLD.id OR c.destination_asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.onu_registration r
                    JOIN noc.port p ON p.id = r.pon_port_id
                   WHERE p.asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.service_correlation sc
                    JOIN noc.access_service s ON s.id = sc.service_id
                    JOIN noc.port p ON p.id = s.ont_port_id
                   WHERE p.asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.external_reference x WHERE x.asset_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.cable_pole cp WHERE cp.pole_id = OLD.id AND OLD.kind = 'pole'
            ) dependents;
        WHEN 'cable' THEN
            SELECT count(*) INTO dependent_count FROM (
                SELECT 1 FROM noc.optical_edge e
                    JOIN noc.fiber f ON f.id = e.fiber_id
                   WHERE f.cable_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.optical_edge e
                    JOIN noc.optical_edge base
                      ON base.id IN (e.splice_in_edge_id, e.splice_out_edge_id)
                    JOIN noc.fiber f ON f.id = base.fiber_id
                   WHERE f.cable_id = OLD.id
            ) dependents;
        WHEN 'customer' THEN
            SELECT count(*) INTO dependent_count FROM (
                SELECT 1 FROM noc.access_service WHERE customer_id = OLD.id
                UNION ALL
                SELECT 1 FROM noc.service_correlation sc
                    JOIN noc.access_service s ON s.id = sc.service_id
                   WHERE s.customer_id = OLD.id
            ) dependents;
        WHEN 'equipment_template' THEN
            SELECT count(*) INTO dependent_count FROM noc.asset WHERE template_id = OLD.id;
        WHEN 'cable_template' THEN
            SELECT count(*) INTO dependent_count FROM noc.cable WHERE template_id = OLD.id;
        ELSE
            dependent_count := 0;
    END CASE;

    IF dependent_count > 0 THEN
        RAISE EXCEPTION 'Registro possui % dependência(s) ativa(s); resolva antes de excluir.', dependent_count;
    END IF;
    RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS asset_delete_dependencies_bi ON noc.asset;
CREATE TRIGGER asset_delete_dependencies_bi
    BEFORE DELETE ON noc.asset
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

DROP TRIGGER IF EXISTS site_delete_dependencies_bi ON noc.site;
CREATE TRIGGER site_delete_dependencies_bi
    BEFORE DELETE ON noc.site
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

DROP TRIGGER IF EXISTS cable_delete_dependencies_bi ON noc.cable;
CREATE TRIGGER cable_delete_dependencies_bi
    BEFORE DELETE ON noc.cable
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

DROP TRIGGER IF EXISTS customer_delete_dependencies_bi ON noc.customer;
CREATE TRIGGER customer_delete_dependencies_bi
    BEFORE DELETE ON noc.customer
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

DROP TRIGGER IF EXISTS equipment_template_delete_dependencies_bi ON noc.equipment_template;
CREATE TRIGGER equipment_template_delete_dependencies_bi
    BEFORE DELETE ON noc.equipment_template
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

DROP TRIGGER IF EXISTS cable_template_delete_dependencies_bi ON noc.cable_template;
CREATE TRIGGER cable_template_delete_dependencies_bi
    BEFORE DELETE ON noc.cable_template
    FOR EACH ROW EXECUTE FUNCTION noc.reject_dependent_delete();

-- Auditoria com o registro e os detalhes da operação.
ALTER TABLE noc.audit_event ADD COLUMN IF NOT EXISTS entity_type text;
ALTER TABLE noc.audit_event ADD COLUMN IF NOT EXISTS entity_id bigint;
ALTER TABLE noc.audit_event ADD COLUMN IF NOT EXISTS details jsonb;
CREATE INDEX IF NOT EXISTS audit_event_entity_idx
    ON noc.audit_event (entity_type, entity_id, id DESC);


-- Editar um modelo sem informar código não pode gerar um novo código; o código
-- existente é preservado e apenas inserções sem código recebem AUTO-.
CREATE OR REPLACE FUNCTION noc.validate_catalog_identity() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, noc AS $$
DECLARE
    duplicate boolean;
BEGIN
    PERFORM pg_advisory_xact_lock(821014);
    IF TG_OP = 'INSERT' THEN
        NEW.code := COALESCE(upper(btrim(NEW.code)), 'AUTO-M-' || nextval('noc.catalog_model_code_seq'));
    END IF;
    IF EXISTS (SELECT FROM noc.equipment_template WHERE code = NEW.code AND (TG_TABLE_NAME <> 'equipment_template' OR id <> NEW.id))
       OR EXISTS (SELECT FROM noc.cable_template WHERE code = NEW.code AND (TG_TABLE_NAME <> 'cable_template' OR id <> NEW.id)) THEN
        RAISE unique_violation USING MESSAGE = 'Código de catálogo em uso.';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.vendor, NEW.model, NEW.name) IS NOT DISTINCT FROM (OLD.vendor, OLD.model, OLD.name) THEN
        RETURN NEW;
    END IF;
    EXECUTE format('SELECT EXISTS (SELECT FROM noc.%I WHERE id <> $1 AND
                    (lower(btrim(name)) = lower(btrim($2)) OR
                     (lower(btrim(vendor)) = lower(btrim($3)) AND lower(btrim(model)) = lower(btrim($4)))))',
                   TG_TABLE_NAME)
        INTO duplicate USING NEW.id, NEW.name, NEW.vendor, NEW.model;
    IF duplicate THEN
        RAISE unique_violation USING MESSAGE = 'Modelo de catálogo em uso.';
    END IF;
    RETURN NEW;
END;
$$;

INSERT INTO noc.schema_migration (version) VALUES (17)
ON CONFLICT (version) DO NOTHING;
