-- A genuine PON alarm may arrive before any subscriber observation.
-- Retain the >=2 ONU requirement for old optical hypotheses.
ALTER TABLE noc.optical_incident DROP CONSTRAINT optical_incident_affected_onu_ids_check;
ALTER TABLE noc.optical_incident ADD CONSTRAINT optical_incident_affected_onu_ids_check
    CHECK (cardinality(affected_onu_ids) >= 2
        OR (details ? 'impact' AND COALESCE(details->'impact'->>'kind' IN ('pon_down','pon_partial'), false)));

INSERT INTO noc.schema_migration (version) VALUES (36);
