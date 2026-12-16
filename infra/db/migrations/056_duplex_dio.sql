-- A duplex cord is one link. Its RX termination is a physical-only
-- reservation, not a second edge in the directed optical service graph.
ALTER TABLE noc.optical_edge ADD COLUMN secondary_dio_port_id bigint
    REFERENCES noc.port(id) ON DELETE RESTRICT;
ALTER TABLE noc.optical_edge ADD CONSTRAINT optical_edge_duplex_shape CHECK (
    secondary_dio_port_id IS NULL OR (
        kind = 'patch' AND cord_template_id IS NOT NULL
        AND secondary_dio_port_id NOT IN (upstream_port_id, downstream_port_id)
    )
);
CREATE UNIQUE INDEX optical_edge_duplex_rx_idx ON noc.optical_edge(secondary_dio_port_id)
WHERE secondary_dio_port_id IS NOT NULL;

CREATE FUNCTION noc.validate_duplex_dio_occupancy() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  up noc.port%ROWTYPE;
  dn noc.port%ROWTYPE;
  rx noc.port%ROWTYPE;
  panel noc.port%ROWTYPE;
BEGIN
  -- Primary and secondary endpoints use the same lock as rack writers.
  PERFORM pg_advisory_xact_lock(821002);
  SELECT * INTO up FROM noc.port WHERE id = NEW.upstream_port_id;
  SELECT * INTO dn FROM noc.port WHERE id = NEW.downstream_port_id;
  -- Same-position pass-through consumes the internal face, not the jack.
  IF up.asset_id = dn.asset_id AND up.kind = 'optical' AND dn.kind = 'optical'
     AND up.direction = 'in' AND dn.direction = 'out'
     AND NEW.kind IN ('patch', 'split')
     AND EXISTS (SELECT FROM noc.asset WHERE id = up.asset_id AND kind IN ('dio','odf'))
     AND NEW.secondary_dio_port_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT FROM noc.optical_edge e WHERE e.id <> NEW.id
       AND e.secondary_dio_port_id IN (up.id, dn.id)) THEN
    RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='A porta está reservada pelo RX de um cordão duplex.';
  END IF;
  IF NEW.secondary_dio_port_id IS NOT NULL THEN
    SELECT * INTO rx FROM noc.port WHERE id = NEW.secondary_dio_port_id;
    IF rx.asset_id = dn.asset_id THEN panel := dn; ELSE panel := up; END IF;
    IF rx.asset_id IS DISTINCT FROM panel.asset_id OR up.asset_id = dn.asset_id
       OR rx.kind IS DISTINCT FROM 'optical' OR panel.kind IS DISTINCT FROM 'optical'
       OR rx.direction IS DISTINCT FROM panel.direction
       OR rx.editor_fiber_id IS NOT NULL OR panel.editor_fiber_id IS NOT NULL
       OR NOT EXISTS (SELECT FROM noc.asset WHERE id = rx.asset_id AND kind IN ('dio','odf')) THEN
      RAISE EXCEPTION USING ERRCODE='23514', MESSAGE='Escolha duas posições ópticas do mesmo DIO/ODF e da mesma face.';
    END IF;
    IF EXISTS (
        SELECT FROM noc.optical_edge e
        JOIN noc.port a ON a.id = e.upstream_port_id
        JOIN noc.port b ON b.id = e.downstream_port_id
        WHERE e.id <> NEW.id AND rx.id IN (a.id,b.id)
          AND NOT (a.asset_id = b.asset_id AND a.kind = 'optical' AND b.kind = 'optical'
                   AND a.direction = 'in' AND b.direction = 'out' AND e.kind IN ('patch','split'))
    ) THEN
      RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='A posição RX do DIO/ODF já está ocupada.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_duplex_dio_occupancy
BEFORE INSERT OR UPDATE OF upstream_port_id, downstream_port_id, secondary_dio_port_id, kind
ON noc.optical_edge FOR EACH ROW EXECUTE FUNCTION noc.validate_duplex_dio_occupancy();


-- Port edits or periodic imports cannot silently invalidate the physical pair.
CREATE FUNCTION noc.protect_duplex_cord_port() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(OLD.asset_id, OLD.kind, OLD.direction, OLD.label, OLD.editor_fiber_id,
         OLD.connector, OLD.media, OLD.module_profile_code, OLD.module_form_factor)
     IS DISTINCT FROM
     ROW(NEW.asset_id, NEW.kind, NEW.direction, NEW.label, NEW.editor_fiber_id,
         NEW.connector, NEW.media, NEW.module_profile_code, NEW.module_form_factor) THEN
    PERFORM pg_advisory_xact_lock(821002);
    IF EXISTS (SELECT FROM noc.optical_edge e WHERE e.secondary_dio_port_id IS NOT NULL
               AND OLD.id IN (e.upstream_port_id, e.downstream_port_id, e.secondary_dio_port_id)) THEN
      RAISE EXCEPTION USING ERRCODE='23505', CONSTRAINT='connected_duplex_port',
        MESSAGE='Remova o vínculo duplex antes de editar os dados físicos da porta.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_duplex_cord_port
BEFORE UPDATE OF asset_id, kind, direction, label, editor_fiber_id, connector, media, module_profile_code, module_form_factor
ON noc.port FOR EACH ROW EXECUTE FUNCTION noc.protect_duplex_cord_port();

INSERT INTO noc.schema_migration(version) VALUES (56);
