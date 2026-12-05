-- Runs in one session. Negative cases leave the database unchanged.
BEGIN;

DO $test$
DECLARE
    impacted text[];
    test_source_id bigint;
BEGIN
    IF NOT EXISTS (SELECT FROM noc.schema_migration WHERE version = 1) THEN
        RAISE EXCEPTION 'Expected initial schema migration';
    END IF;
    IF (SELECT count(DISTINCT vendor) FROM noc.asset WHERE kind = 'olt'
        AND code IN ('OLT-HW-01', 'OLT-ZTE-01', 'OLT-PKS-01', 'OLT-INT-01')) <> 4 THEN
        RAISE EXCEPTION 'Expected four OLT vendors';
    END IF;
    IF NOT EXISTS (SELECT FROM noc.backbone_link WHERE capacity_bps = 100000000000) THEN
        RAISE EXCEPTION 'Expected a 100 Gbps link';
    END IF;
    IF (SELECT count(*) FROM noc.cable
        WHERE code IN ('FEEDER-DEMO', 'DIST-DEMO', 'DROP-01', 'DROP-02', 'DROP-03')
        AND ST_Intersects(geom, ST_MakeEnvelope(-46.62, -23.56, -46.59, -23.54, 4326))) <> 5 THEN
        RAISE EXCEPTION 'Expected five cable geometries in the viewport';
    END IF;

    WITH RECURSIVE reachable(port_id) AS (
        SELECT p.id FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
        WHERE a.code = 'OLT-HW-01' AND p.label = '0/1/0'
        UNION
        SELECT e.downstream_port_id FROM noc.optical_edge e
        JOIN reachable r ON r.port_id = e.upstream_port_id
    )
    SELECT array_agg(s.code ORDER BY s.code) INTO impacted
    FROM reachable r JOIN noc.access_service s ON s.ont_port_id = r.port_id
    WHERE s.active;
    IF impacted IS DISTINCT FROM ARRAY['ACS-DEMO-01', 'ACS-DEMO-02', 'ACS-DEMO-03'] THEN
        RAISE EXCEPTION 'Unexpected PON impact: %', impacted;
    END IF;

    WITH RECURSIVE reachable(port_id) AS (
        SELECT e.downstream_port_id FROM noc.optical_edge e
        JOIN noc.fiber f ON f.id = e.fiber_id
        JOIN noc.cable c ON c.id = f.cable_id
        WHERE c.code = 'DIST-DEMO'
        UNION
        SELECT e.downstream_port_id FROM noc.optical_edge e
        JOIN reachable r ON r.port_id = e.upstream_port_id
    )
    SELECT array_agg(s.code ORDER BY s.code) INTO impacted
    FROM reachable r JOIN noc.access_service s ON s.ont_port_id = r.port_id
    WHERE s.active;
    IF impacted IS DISTINCT FROM ARRAY['ACS-DEMO-01', 'ACS-DEMO-02'] THEN
        RAISE EXCEPTION 'Unexpected cable impact: %', impacted;
    END IF;

    IF (SELECT count(*) FROM noc.operational_event) <> 2 THEN
        RAISE EXCEPTION 'Expected two synthetic events';
    END IF;
    SELECT id INTO STRICT test_source_id FROM noc.integration_source WHERE code = 'RADIUS-DEMO';
    IF (SELECT e.access_service_id
        FROM noc.operational_event e
        WHERE e.source_id = test_source_id AND e.kind = 'pppoe_session_stopped') IS DISTINCT FROM
       (SELECT id FROM noc.access_service WHERE pppoe_login = 'demo01@example.test') THEN
        RAISE EXCEPTION 'PPPoE event is incorrectly correlated';
    END IF;
    BEGIN
        INSERT INTO noc.operational_event (source_id, dedup_key, kind, occurred_at)
        VALUES (test_source_id, 'accounting-demo-01-stop', 'pppoe_session_stopped', now());
        RAISE EXCEPTION 'Expected duplicate event to be rejected';
    EXCEPTION WHEN unique_violation THEN
        NULL;
    END;
    BEGIN
        INSERT INTO noc.external_reference (source_id, object_kind, external_key)
        VALUES (test_source_id, 'pppoe_login', 'invalid-demo-reference');
        RAISE EXCEPTION 'Expected a reference without a target to be rejected';
    EXCEPTION WHEN check_violation THEN
        NULL;
    END;
END
$test$;

ROLLBACK;
