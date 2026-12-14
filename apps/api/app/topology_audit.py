"""Read-only audit of registered topology, never a detector of physical outages."""
from collections import Counter, defaultdict, deque
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from psycopg import Connection

from .db import database

Category = Literal["cto", "cable", "fiber", "port"]
State = Literal["review", "free", "reserved", "maintenance"]

router = APIRouter(prefix="/api/v1/inventory", tags=["Inventário"])
Database = Annotated[Connection, Depends(database, scope="function")]
PASSIVE = {"cto", "splice", "dio", "odf", "splitter"}


def documented_sources(assets, ports, edges):
    """Propagate up to two sources per port, quarantining cycles/conflicting inputs.

    No optical budget, GPON technology sample, or geographic inference is needed.
    Only physical PON outputs and explicitly registered usable edges are considered.
    """
    optical = {pid: p for pid, p in ports.items() if p["kind"] in ("pon", "optical")}
    source_ids = {
        pid for pid, p in optical.items()
        if p["kind"] == "pon" and p["direction"] == "out"
        and p["editor_fiber_id"] is None and assets[p["asset_id"]]["kind"] == "olt"
    }
    incoming = Counter()
    outgoing = defaultdict(list)
    for e in edges:
        u, d = e["upstream_port_id"], e["downstream_port_id"]
        if u not in optical or d not in optical:
            continue
        up_kind = assets[ports[u]["asset_id"]]["kind"]
        if up_kind not in PASSIVE and u not in source_ids:
            continue
        outgoing[u].append(d)
        incoming[d] += 1

    pending = incoming.copy()
    queue = deque(p for p in optical if not pending[p])
    sources = {p: {p} for p in source_ids if not pending[p]}
    ambiguous = set()
    processed = set()
    while queue:
        u = queue.popleft()
        processed.add(u)
        for d in outgoing[u]:
            if u in ambiguous or incoming[d] > 1:
                ambiguous.add(d)
            if u in sources:
                known = sources.setdefault(d, set())
                known.update(sources[u])
                if len(known) > 2:
                    sources[d] = set(sorted(known)[:2])
            pending[d] -= 1
            if pending[d] == 0:
                queue.append(d)

    # Anything left waits for a cycle or for a port downstream of that cycle.
    ambiguous.update(optical.keys() - processed)
    return sources, ambiguous


def evaluate_topology(asset_rows, port_rows, cable_rows, fiber_rows, edge_rows, service_ports,
                      *, category=None, state=None, offset=0, limit=50, backbone_ports=()):
    assets = {r["id"]: r for r in asset_rows}
    ports = {r["id"]: r for r in port_rows if r["asset_id"] in assets}
    cables = {r["id"]: r for r in cable_rows}
    fibers = {r["id"]: r for r in fiber_rows if r["cable_id"] in cables}
    edges = [
        r for r in edge_rows if r["upstream_port_id"] in ports and r["downstream_port_id"] in ports
        and (r["fiber_id"] is None or r["fiber_id"] in fibers)
    ]
    edge_by_fiber = {r["fiber_id"]: r for r in edges if r["fiber_id"] is not None}
    usable = [r for r in edges if r["fiber_id"] is None or fibers[r["fiber_id"]]["inventory_state"] == "free"]
    sources, ambiguous = documented_sources(assets, ports, usable)
    ports_by_asset = defaultdict(list)
    children = defaultdict(list)
    links_by_port = defaultdict(list)
    for p in ports.values():
        ports_by_asset[p["asset_id"]].append(p)
    for a in assets.values():
        if a["kind"] == "splitter" and a["mount_id"] is not None:
            children[a["mount_id"]].append(a["id"])
    for e in edges:
        links_by_port[e["upstream_port_id"]].append(e)
        links_by_port[e["downstream_port_id"]].append(e)

    counts = {kind: {status: 0 for status in ("review", "free", "reserved", "maintenance")}
              for kind in ("cto", "cable", "fiber", "port")}
    items = []
    filtered_count = 0

    def item(kind, status, item_id, code, reason, detail, *, parent_id=None):
        nonlocal filtered_count
        counts[kind][status] += 1
        if (category is None or kind == category) and (state is None or status == state):
            if offset <= filtered_count < offset + limit:
                items.append({"category": kind, "state": status, "id": item_id, "label": code, "reason": reason,
                              "detail": detail, "parent_id": parent_id})
            filtered_count += 1

    for a in assets.values():
        if a["kind"] != "cto":
            continue
        inlet_ids = [
            p["id"] for aid in (a["id"], *children[a["id"]]) for p in ports_by_asset[aid]
            if p["kind"] == "optical" and p["direction"] == "in" and p["editor_fiber_id"] is None
        ]
        feeds = {source for p in inlet_ids for source in sources.get(p, ())}
        if len(feeds) > 1 or any(p in ambiguous for p in inlet_ids):
            item("cto", "review", a["id"], a["code"], "ambiguous_feed",
                 "Há múltiplas origens ou conflito no caminho. Confira as entradas e a topologia cadastrada.")
        elif not feeds:
            item("cto", "review", a["id"], a["code"], "no_documented_feed",
                 "Nenhum caminho documentado de uma saída PON até uma entrada da CTO ou do splitter instalado.")

    fiber_counts = Counter(f["cable_id"] for f in fibers.values())
    for c in cables.values():
        missing = [side for endpoint, side in (("origin", "A"), ("destination", "Z"))
                   if c[f"{endpoint}_asset_id"] is None and c[f"{endpoint}_site_id"] is None]
        if missing:
            item("cable", "review", c["id"], c["code"], "missing_cable_endpoints",
                 f"Ponta {' e '.join(missing)} sem equipamento ou POP cadastrado.")
        if not fiber_counts[c["id"]]:
            item("cable", "review", c["id"], c["code"], "missing_fibers", "O cabo ainda não tem fibras cadastradas.")

    for f in fibers.values():
        edge = edge_by_fiber.get(f["id"])
        cable = cables[f["cable_id"]]
        label = f'{cable["code"]} · Fibra {f["strand"]}'
        fstate = f["inventory_state"]
        if fstate != "free":
            item("fiber", fstate, f["id"], label, fstate,
                 "Fibra marcada em reserva." if fstate == "reserved" else "Fibra marcada em manutenção.",
                 parent_id=cable["id"])
            continue
        if edge is None:
            item("fiber", "free", f["id"], label, "unused_fiber", "Sem ligação registrada; pode ser uma fibra livre.",
                 parent_id=cable["id"])
            continue
        missing = []
        for side, key, continuation in (
            ("A", "upstream_port_id", "downstream_port_id"),
            ("Z", "downstream_port_id", "upstream_port_id"),
        ):
            pid = edge[key]
            if ports[pid]["editor_fiber_id"] == f["id"] and not any(
                e["id"] != edge["id"] and e[continuation] == pid for e in links_by_port[pid]
            ):
                missing.append(side)
        if missing:
            item("fiber", "review", f["id"], label, "pending_fiber_continuity",
                 f"Ponta {' e '.join(missing)} sem fusão ou continuidade registrada na caixa.", parent_id=cable["id"])

    for p in ports.values():
        if p["editor_fiber_id"] is not None or p["id"] in backbone_ports:
            continue
        # Internal continuity of an adapter/splitter is not the external usage
        # of either face; a cord/fiber between real terminals is.
        if any(
            e["fiber_id"] is not None or e["cord_template_id"] is not None
            or ports[e["upstream_port_id"]]["asset_id"] != ports[e["downstream_port_id"]]["asset_id"]
            or ports[e["upstream_port_id"]]["editor_fiber_id"] is not None
            or ports[e["downstream_port_id"]]["editor_fiber_id"] is not None
            for e in links_by_port[p["id"]]
        ):
            continue
        a = assets[p["asset_id"]]
        label = f'{a["code"]} · {p["label"]}'
        if p["id"] in service_ports and a["kind"] == "ont":
            item("port", "review", p["id"], label, "service_without_port_link",
                 "Porta associada a serviço ativo sem ligação externa registrada.", parent_id=a["id"])
        else:
            item("port", "free", p["id"], label, "unused_port",
                 "Sem ligação externa registrada; isso não indica falha.", parent_id=a["id"])

    return {
        "counts": counts, "items": items, "total": filtered_count, "offset": offset,
        "next_offset": offset + limit if offset + limit < filtered_count else None,
        "coverage": {"assets": len(assets), "ports": len(ports), "cables": len(cables), "fibers": len(fibers)},
    }


@router.get("/topology-audit")
def topology_audit(db: Database, category: Category | None = None, state: State | None = None,
                   offset: Annotated[int, Query(ge=0, le=10000000)] = 0,
                   limit: Annotated[int, Query(ge=1, le=100)] = 50):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    assets = db.execute("SELECT id, code, kind, mount_id FROM noc.asset WHERE deleted_at IS NULL ORDER BY code, id").fetchall()
    ports = db.execute("""SELECT p.id, p.asset_id, p.kind, p.label, p.direction, p.editor_fiber_id FROM noc.port p
                          JOIN noc.asset a ON a.id = p.asset_id WHERE a.deleted_at IS NULL ORDER BY p.asset_id, p.label, p.id""").fetchall()
    cables = db.execute("""SELECT id, code, origin_asset_id, origin_site_id, destination_asset_id, destination_site_id
                            FROM noc.cable WHERE deleted_at IS NULL ORDER BY code, id""").fetchall()
    fibers = db.execute("""SELECT f.id, f.cable_id, f.strand, f.inventory_state FROM noc.fiber f
                            JOIN noc.cable c ON c.id = f.cable_id WHERE c.deleted_at IS NULL
                            ORDER BY f.cable_id, f.strand, f.id""").fetchall()
    edges = db.execute("""SELECT id, upstream_port_id, downstream_port_id, fiber_id, cord_template_id
                           FROM noc.optical_edge ORDER BY id""").fetchall()
    service_ports = {r["ont_port_id"] for r in db.execute(
        "SELECT DISTINCT ont_port_id FROM noc.access_service WHERE active AND ont_port_id IS NOT NULL"
    ).fetchall()}
    backbone_ports = {port for row in db.execute("SELECT port_a_id, port_z_id FROM noc.backbone_link").fetchall()
                      for port in (row["port_a_id"], row["port_z_id"])}
    return evaluate_topology(assets, ports, cables, fibers, edges, service_ports,
                             category=category, state=state, offset=offset, limit=limit, backbone_ports=backbone_ports)
