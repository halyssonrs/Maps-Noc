from fastapi import HTTPException

from .port_compatibility import rack_media
from .cabling import COPPER_MODULE_RATES, endpoint, model_profile, compatible


def lock_topology(db):
    # The lock is acquired before reads so waiting writers validate the latest graph.
    db.execute("SELECT pg_advisory_xact_lock(821002)")


def read_port(db, port_id: int):
    port = db.execute(
        """SELECT p.id, p.label, p.asset_id, p.kind, p.direction, p.editor_fiber_id, a.mount_id,
                  a.kind AS asset_kind, a.cto_capacity, a.site_id, p.module_profile_code, p.connector, p.media, p.technology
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
    return rack_media(up, down)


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
    if (not rack_patch and (up.get("module_profile_code") in COPPER_MODULE_RATES
                           or down.get("module_profile_code") in COPPER_MODULE_RATES)):
        raise HTTPException(422, "Módulo RJ45 requer um cabo Ethernet no editor de cabeamento do rack.")
    if rack_patch:
        medium = rack_patch_media(up, down)
        valid = data.kind == "patch" and medium is not None
        if not valid or (medium == "optical" and data.cord_template_id is None):
            raise HTTPException(422, "Escolha portas compatíveis no mesmo POP e um modelo para o cordão óptico.")
        if db.execute(
            """SELECT 1 FROM noc.optical_edge e
               JOIN noc.port u ON u.id=e.upstream_port_id
               JOIN noc.port d ON d.id=e.downstream_port_id
               JOIN noc.asset a ON a.id=u.asset_id
               WHERE (e.upstream_port_id = ANY(%s) OR e.downstream_port_id = ANY(%s) OR e.secondary_dio_port_id = ANY(%s))
               AND NOT (u.asset_id=d.asset_id AND u.direction='in' AND d.direction='out'
                        AND ((e.kind='patch' AND a.kind IN ('dio','odf','cto','splice')
                              AND u.kind='optical' AND d.kind='optical')
                             OR (e.kind='split' AND a.kind IN ('splitter','dio')))) LIMIT 1""",
            ([up["id"], down["id"]], [up["id"], down["id"]], [up["id"], down["id"]]),
        ).fetchone():
            raise HTTPException(409, "Uma das portas já tem uma ligação registrada.")
    if not valid:
        raise HTTPException(422, "As direções e os tipos das portas são incompatíveis com essa ligação.")

    a, b = endpoint(up), endpoint(down)
    cord_profile = None
    if data.cord_template_id is not None:
        if not rack_patch and not (up["asset_kind"] == "olt" and rack_patch_media(up, down) == "optical"
                                   and down["asset_kind"] in ("dio", "odf")):
            raise HTTPException(422, "Use uma saída PON/óptica da OLT e uma entrada óptica do DIO/ODF no mesmo POP.")
        cord = db.execute(
            """SELECT id, code FROM noc.equipment_template
               WHERE id = %s AND kind = 'patch_cord' AND deleted_at IS NULL
                 AND jsonb_array_length(ports) >= 2
                 AND NOT EXISTS (SELECT FROM jsonb_array_elements(ports) p WHERE p->>'kind' IS DISTINCT FROM %s)
               FOR SHARE""", (data.cord_template_id, "ethernet" if rack_patch and medium == "ethernet" else "optical"),
        ).fetchone()
        if not cord:
            raise HTTPException(422, "Selecione um modelo ativo de cabo do meio correto no catálogo.")
        cord_profile = model_profile(cord)
        if rack_patch and medium == "ethernet" and cord_profile is None:
            raise HTTPException(422, "Selecione uma categoria Ethernet reconhecida no catálogo.")
    # Recheck server-side under the topology lock, including the legacy OLT→DIO
    # cord endpoint. Do not apply cord rules to internal splices or fibers.
    if (rack_patch or data.cord_template_id is not None or
            (enclosure_id is None and data.kind == "patch" and rack_patch_media(up,down) == "optical"
             and (a["module"] or b["module"]))):
        if (data.cord_template_id is None and a["medium"] == "optical" and (a["module"] or b["module"])) or not compatible(a,b,cord_profile):
            raise HTTPException(422, "Cabeamento incompatível ou não comprovado. Confira módulo, conectores, mídia e modelo de cabo nas duas pontas.")

    panels = ("dio", "odf")
    panel = up if up["asset_kind"] in panels else down if down["asset_kind"] in panels else None
    active = down if panel is up else up
    panel_duplex = panel is not None and cord_profile and cord_profile["form"] == "DUPLEX"
    rx_id = data.secondary_dio_port_id
    if panel_duplex:
        from .dio_panel import position_number
        if panel["direction"] not in ("in", "out"):
            raise HTTPException(422, "Identifique a face e a posição numerada do DIO/ODF antes de ligar o duplex.")
        if active["asset_kind"] not in ("switch", "router", "olt", "server", "equipment") or active["kind"] != "optical":
            raise HTTPException(422, "O cordão duplex no DIO/ODF exige uma interface óptica ativa na outra ponta.")
        if not rx_id:
            raise HTTPException(422, "Selecione duas posições distintas no DIO/ODF: uma para TX e outra para RX.")
        rx = read_port(db, rx_id)
        tx_position = position_number(panel["label"], panel["direction"])
        rx_position = position_number(rx["label"], rx["direction"])
        if (not tx_position or not rx_position or tx_position == rx_position
                or rx["asset_id"] != panel["asset_id"] or rx["kind"] != "optical"
                or rx["direction"] != panel["direction"] or rx["editor_fiber_id"] is not None
                or endpoint(rx)["connector"] != endpoint(panel)["connector"]
                or not compatible(endpoint(active), endpoint(rx), cord_profile)):
            raise HTTPException(422, "Escolha uma posição RX óptica compatível no mesmo DIO/ODF e na mesma face.")
    elif rx_id is not None:
        raise HTTPException(422, "A segunda posição é exclusiva de um cordão duplex entre equipamento ativo e DIO/ODF.")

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
