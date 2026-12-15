from fastapi import HTTPException


def lock_topology(db):
    # The lock is acquired before reads so waiting writers validate the latest graph.
    db.execute("SELECT pg_advisory_xact_lock(821002)")


def read_port(db, port_id: int):
    port = db.execute(
        """SELECT p.id, p.asset_id, p.kind, p.direction, p.editor_fiber_id, a.mount_id,
                  a.kind AS asset_kind, a.cto_capacity, a.site_id
           FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id WHERE p.id = %s AND a.deleted_at IS NULL""",
        (port_id,),
    ).fetchone()
    if not port:
        raise HTTPException(404, "Porta não encontrada.")
    return port


def output_count(db, asset_id: int):
    return db.execute(
        "SELECT count(*) AS count FROM noc.port WHERE asset_id = %s AND direction = 'out' AND editor_fiber_id IS NULL",
        (asset_id,),
    ).fetchone()["count"]


def rack_patch_media(up, down):
    if (up["asset_id"] == down["asset_id"] or up["site_id"] is None
            or up["site_id"] != down["site_id"]
            or up["editor_fiber_id"] is not None or down["editor_fiber_id"] is not None):
        return None
    kinds = {up["asset_kind"], down["asset_kind"]}
    if (up["asset_kind"] == "olt" and up["kind"] in ("pon", "optical")
            and down["asset_kind"] in ("dio", "odf") and down["kind"] == "optical"
            and (up["direction"], down["direction"]) == ("out", "in")):
        return "optical"
    # Two distinct switches are legitimate peers, including two face
    # ports documented as "out" on bidirectional network interfaces.
    # Same asset, different POP and internal editor ports were rejected above.
    if "switch" not in kinds or not kinds <= {"switch", "olt", "router", "dio", "odf"}:
        return None
    if up["kind"] == down["kind"] == "optical":
        return "optical"
    if up["kind"] == down["kind"] == "ethernet" and kinds <= {"switch", "olt", "router"}:
        return "ethernet"
    return None


def validate_link(db, data, enclosure_id=None, *, rack_patch=False):
    up = read_port(db, data.upstream_port_id)
    down = read_port(db, data.downstream_port_id)
    internal = up["asset_id"] == down["asset_id"]
    direction = (up["direction"], down["direction"])
    if data.kind == "split":
        valid = internal and up["asset_kind"] in ("splitter", "dio") and direction == ("in", "out")
    elif internal:
        valid = data.kind == "patch" and up["asset_kind"] in ("cto", "splice", "odf", "dio") and direction == ("in", "out")
    else:
        valid = direction == ("out", "in") and down["asset_kind"] != "olt" and up["asset_kind"] != "ont"
    if enclosure_id is not None and data.kind == "patch":
        up_root, down_root = up["asset_id"] == enclosure_id, down["asset_id"] == enclosure_id
        local = (up_root or up["mount_id"] == enclosure_id) and (down_root or down["mount_id"] == enclosure_id)
        valid = local and up["kind"] == down["kind"] == "optical" and (
            direction == ("in" if up_root else "out", "out" if down_root else "in")
            or (up_root and down_root and direction == ("out", "out") and down["editor_fiber_id"] is not None)
            or (up_root and down_root and direction == ("in", "in") and up["editor_fiber_id"] is not None)
        )
    if rack_patch:
        medium = rack_patch_media(up, down)
        valid = data.kind == "patch" and medium is not None
        if not valid or (medium == "optical") != (data.cord_template_id is not None):
            raise HTTPException(422, "Escolha portas compatíveis no mesmo POP e um modelo para o cordão óptico.")
        if db.execute(
            """SELECT 1 FROM noc.optical_edge e
               JOIN noc.port u ON u.id=e.upstream_port_id
               JOIN noc.port d ON d.id=e.downstream_port_id
               JOIN noc.asset a ON a.id=u.asset_id
               WHERE (e.upstream_port_id = ANY(%s) OR e.downstream_port_id = ANY(%s))
               AND NOT (e.kind='patch' AND u.asset_id=d.asset_id AND a.kind IN ('dio','odf')
                        AND u.direction='in' AND d.direction='out') LIMIT 1""",
            ([up["id"], down["id"]], [up["id"], down["id"]]),
        ).fetchone():
            raise HTTPException(409, "Uma das portas já tem uma ligação registrada.")
    if not valid:
        raise HTTPException(422, "As direções e os tipos das portas são incompatíveis com essa ligação.")

    if data.cord_template_id is not None:
        if not rack_patch and not (up["asset_kind"] == "olt" and rack_patch_media(up, down) == "optical"
                                   and down["asset_kind"] in ("dio", "odf")):
            raise HTTPException(422, "Use uma saída PON/óptica da OLT e uma entrada óptica do DIO/ODF no mesmo POP.")
        cord = db.execute(
            """SELECT id FROM noc.equipment_template
               WHERE id = %s AND kind = 'patch_cord' AND deleted_at IS NULL
                 AND jsonb_array_length(ports) >= 2
                 AND NOT EXISTS (SELECT FROM jsonb_array_elements(ports) p WHERE p->>'kind' IS DISTINCT FROM 'optical')
               FOR SHARE""", (data.cord_template_id,),
        ).fetchone()
        if not cord:
            raise HTTPException(422, "Selecione um modelo ativo de cordão óptico no catálogo.")

    cycle = db.execute(
        """WITH RECURSIVE descendants(port_id) AS (
               VALUES (%s::bigint)
               UNION
               SELECT e.downstream_port_id FROM noc.optical_edge e
               JOIN descendants d ON d.port_id = e.upstream_port_id
           )
           SELECT EXISTS (SELECT FROM descendants WHERE port_id = %s) AS found""",
        (down["id"], up["id"]),
    ).fetchone()["found"]
    if cycle:
        raise HTTPException(409, "A ligação criaria um ciclo no caminho óptico.")


CTO_OCCUPANCY = """
SELECT a.id, a.cto_capacity AS capacity, count(p.id) AS registered,
       count(p.id) FILTER (WHERE peer.id IS NOT NULL) AS occupied,
       a.cto_capacity - count(p.id) FILTER (WHERE peer.id IS NOT NULL) AS available
FROM noc.asset a
LEFT JOIN noc.port p ON p.asset_id = a.id AND p.direction = 'out' AND p.editor_fiber_id IS NULL
LEFT JOIN noc.optical_edge e ON e.upstream_port_id = p.id AND e.kind IN ('fiber', 'patch')
LEFT JOIN noc.port peer ON peer.id = e.downstream_port_id AND peer.asset_id <> a.id
WHERE a.kind = 'cto' AND a.deleted_at IS NULL
GROUP BY a.id
ORDER BY a.id
"""


def trace_customer(db, customer_id: int, service_id: int | None):
    customer = db.execute(
        "SELECT id, code, name, notes, ST_AsGeoJSON(geom, 9)::jsonb AS geometry FROM noc.customer WHERE id = %s",
        (customer_id,),
    ).fetchone()
    if not customer:
        raise HTTPException(404, "Cliente não encontrado.")
    service = db.execute(
        """SELECT id, code, ont_port_id FROM noc.access_service
           WHERE customer_id = %(customer)s AND active AND (%(service)s::bigint IS NULL OR id = %(service)s)
           ORDER BY id LIMIT 1""",
        {"customer": customer_id, "service": service_id},
    ).fetchone()
    if not service:
        return {"complete": False, "customer": customer, "service": None, "steps": []}

    steps = trace_steps(db, service["ont_port_id"])
    complete = bool(steps) and steps[0]["port_kind"] == "pon" and steps[0]["asset_kind"] == "olt"
    return {"complete": complete, "customer": customer, "service": service["code"], "steps": steps}


def trace_steps(db, ont_port_id: int, *, include_locator_ids: bool = False):
    rows = db.execute(
        """WITH RECURSIVE path(port_id, edge_id, depth, visited) AS (
               SELECT %s::bigint, NULL::bigint, 0, ARRAY[%s::bigint]
               UNION ALL
               SELECT e.upstream_port_id, e.id, path.depth + 1, path.visited || e.upstream_port_id
               FROM path JOIN noc.optical_edge e ON e.downstream_port_id = path.port_id
               WHERE NOT e.upstream_port_id = ANY(path.visited)
           )
           SELECT p.id AS port_id, p.label AS port_label, p.kind AS port_kind,
                  a.id AS asset_id, a.kind AS asset_kind, a.code AS asset_code,
                  COALESCE(a.name, a.code) AS asset_name, ST_AsGeoJSON(a.geom, 9)::jsonb AS geometry,
                  e.kind AS next_kind, COALESCE(e.continuous,false) AS continuous, c.code AS cable_code, f.strand,
                  ST_AsGeoJSON(c.geom, 9)::jsonb AS cable_geometry,
                  c.id AS cable_id, f.id AS fiber_id,
                  mounted.id AS mounted_cto_id,
                  (a.deleted_at IS NULL AND (c.id IS NULL OR c.deleted_at IS NULL)
                    AND (mounted.id IS NULL OR mounted.deleted_at IS NULL)) AS locator_active
           FROM path
           JOIN noc.port p ON p.id = path.port_id
           JOIN noc.asset a ON a.id = p.asset_id
           LEFT JOIN noc.asset mounted ON mounted.id = a.mount_id AND mounted.kind = 'cto'
           LEFT JOIN noc.optical_edge e ON e.id = path.edge_id
           LEFT JOIN noc.fiber f ON f.id = e.fiber_id
           LEFT JOIN noc.cable c ON c.id = f.cable_id
           ORDER BY path.depth DESC""",
        (ont_port_id, ont_port_id),
    ).fetchall()
    if include_locator_ids:
        return rows
    locator_fields = {"cable_id", "fiber_id", "mounted_cto_id", "locator_active"}
    return [{key: value for key, value in row.items() if key not in locator_fields} for row in rows]
