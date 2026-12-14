"""Conservative periodic reconciliation of already reviewed NetBox POPs.

Only stable name changes and wholly additive, disconnected equipment/racks
with known models are applied. Missing records, existing positions, coordinates,
existing interfaces and connection or identity changes remain review-only.
No remote writes, no automatic adoption, and no preview/token impersonation.
"""
from __future__ import annotations

import logging
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from time import sleep
from uuid import uuid4

from psycopg.types.json import Jsonb

from .db import connect_database
from .netbox_plan import SyncOptions, build_plan, reconcile_stamp, _object_id
from .netbox_review import assess, cable_ends, dump_stamp, location_blocked, project_local, scoped_dump
from .netbox_service import build_client, complete_dump
from .netbox_sync import fingerprint, source_id, _apply_create, _sync_rack_placement, load_local
from .security import audit_operation
from .topology import lock_topology

INTERVAL_SECONDS = 300
SYNC_LOCK = 821048
MAX_PENDING = 100
MAX_AUTO_MUTATIONS = 100
MAX_SCOPE = 2000
PHYSICAL = {"site", "rack", "device", "interface", "connection", "rack_placement"}
TABLES = {"site": "site", "rack": "asset", "device": "asset"}
logger = logging.getLogger("soul.netbox.periodic")


@dataclass
class Decision:
    scope: set[int]
    renames: list
    pending: list
    location_invalid: bool = False
    additions: list = field(default_factory=list)


def confirmed_scope(local, origin):
    # Never enroll a new POP merely because it appears in the source.
    # A previous application established the baseline. Legacy rows need review.
    if any(s.get("origin") != origin for s in local.review_snapshots.values()):
        raise RuntimeError("Fonte NetBox diferente da origem revisada.")
    return {rid for (kind, rid), value in local.objects.items()
            if kind == "site" and value[0] == "site" and value[1] is not None
            and ("site", rid) in local.review_snapshots}


def _only_name_changed(before, after):
    return (isinstance(before, dict) and isinstance(after, dict)
            and set(before) == set(after)
            and {k for k in before if before[k] != after[k]} == {"name"})


def _norm(value):
    return str(value or "").strip().casefold()


def analyze(dump, local, origin):
    scope = confirmed_scope(local, origin)
    if len(scope) > MAX_SCOPE:
        raise RuntimeError("Mais POPs revisados do que o limite da sincronização.")
    if not scope:
        return Decision(scope, [], [])
    opts = SyncOptions(selected_site_ids=scope)
    plan = build_plan(scoped_dump(dump, scope), local, opts)
    assess(plan, dump, local, opts)
    invalid = location_blocked(dump, scope)
    renames, pending = [], []
    current = project_local(local)
    # Count all aliases to a physical row, including stale/archived mappings.
    claims = Counter((kind, lid) for kind, lid in local.objects.values() if lid is not None)
    local_rows = {"site": local.sites, "asset": local.assets}
    names = Counter()
    for item in plan.items:
        if item.object_type in TABLES:
            observed = (item.review or {}).get("remote") or {}
            names[(TABLES[item.object_type], observed.get("site"), _norm(observed.get("name")))] += 1

    for item in plan.items:
        if item.object_type not in PHYSICAL:
            continue
        r = item.review or {}
        key = (item.object_type, item.netbox_id)
        old_local, old_remote = r.get("previous_local"), r.get("previous_remote")
        now_local, now_remote = current.get(key), r.get("remote")
        table = TABLES.get(item.object_type)
        new = (now_remote or {}).get("name")
        local_id = item.local_id
        candidate = (
            not invalid and table is not None and item.action == "skip" and not item.adopt_link
            and not item.conflicts and r.get("state") == "remote_changed"
            and old_local == now_local and _only_name_changed(old_remote, now_remote)
            and isinstance(new, str) and 0 < len(new) <= 160
            and bool(old_local and old_remote and old_local.get("name") == old_remote.get("name"))
            and local_id is not None and local.objects.get(key) == (table, local_id)
            and claims[table, local_id] == 1
        )
        if candidate:
            row = next((row for row in local_rows[table] if row["id"] == local_id), None)
            # Do not create an ambiguous name/code in the same POP or among POPs.
            candidate = (row is not None and row.get("name") == old_local["name"]
                         and names[(table, now_remote.get("site"), _norm(new))] == 1
                         and not any(other["id"] != local_id
                                     and (table == "site" or other.get("site_id") == row.get("site_id"))
                                     and _norm(new) in {_norm(other.get("name")), _norm(other.get("code"))}
                                     for other in local_rows[table]))
        if candidate:
            renames.append(item)
        elif (item.action in {"create", "update", "conflict"} or item.adopt_link
              or r.get("state") in {"legacy", "remote_changed", "local_changed", "both_changed",
                                    "missing", "outside_scope", "local_missing"}):
            pending.append({"type": item.object_type, "id": item.netbox_id, "title": item.title[:160],
                            "state": r.get("state") or item.action,
                            "reason": ("Sem localização válida no NetBox." if invalid else
                                       "Confirme ou reconcilie no inventário; nada foi alterado.")})
    additions = safe_additions(plan, dump, pending, local) if not invalid and not renames else []
    if len(renames) + len(additions) > MAX_AUTO_MUTATIONS:
        pending.extend({"type": i.object_type, "id": i.netbox_id, "title": i.title[:160],
                        "state": "remote_changed", "reason": "Limite de alterações automáticas por ciclo. Revise o lote."}
                       for i in renames)
        renames, additions = [], []
    added_keys = {(i.object_type, i.netbox_id) for i in additions}
    pending = [i for i in pending if (i["type"], i["id"]) not in added_keys]
    return Decision(scope, renames, pending, invalid, additions)


def safe_additions(plan, dump, pending, local):
    """Only wholly additive disconnected equipment/racks in confirmed POPs.

    No partial batch may implicitly adopt a record or add a port to an existing
    device, and no optical graph / NetBox connection is ever created by this worker.
    Existing model, POP and mount prerequisites are checked by the regular planner.
    """
    keys = {(p["type"], p["id"]) for p in pending}
    changes = [i for i in plan.items if (i.object_type, i.netbox_id) in keys]
    if not changes or any(i.action != "create" or i.local_id is not None or i.adopt_link
                          or i.object_type not in {"rack", "device", "interface", "rack_placement"}
                          for i in changes):
        return []
    if any(i.action == "conflict" for i in plan.items):
        return []
    new_devices = {i.netbox_id: i for i in changes if i.object_type == "device"}
    # Unknown models, access endpoints and aerial plant are explicitly reviewed.
    if any(not i.payload.get("template_id") or i.payload.get("kind") not in
           {"olt", "switch", "router", "server", "odf", "dio", "equipment", "optical_module"}
           for i in new_devices.values()):
        return []
    if any(i.object_type == "interface" and i.payload.get("device_netbox_id") not in new_devices
           or i.object_type == "rack_placement" and i.netbox_id not in new_devices for i in changes):
        return []
    if any(i.object_type != "rack_placement" and (local.objects.get((i.object_type,i.netbox_id)) or (None,None))[1]
           is not None for i in changes):
        return []
    if any((i.review or {}).get("state") != "new" for i in changes if i.object_type != "rack_placement"):
        return []
    placements = {i.netbox_id for i in changes if i.object_type == "rack_placement"}
    if any(_object_id(d.get("id")) in new_devices and d.get("rack") is not None
           and _object_id(d.get("id")) not in placements for d in dump.devices):
        return []
    new_ports = [p for p in dump.interfaces if _object_id(p.get("device")) in new_devices]
    port_ids = {_object_id(p.get("id")) for p in new_ports}
    if any(p.get("cable") or p.get("connected_endpoints") or p.get("link_peers") for p in new_ports):
        return []
    # Mixed terminations cannot be safely attributed to new devices from the
    # scope alone, so fail closed instead of guessing a disconnected unit.
    if new_devices and any((ends := cable_ends(cable)) is None or port_ids.intersection(ends)
                           for cable in dump.cables):
        return []
    return changes


def _stamp(dump):
    return dump_stamp(dump, fingerprint)


def _status(db, state, *, message=None, decision=None, updated=0, success=False):
    # On failures preserve the previous successful pending list and result.
    if not success:
        db.execute("UPDATE noc.netbox_periodic_sync SET state=%s,message=%s WHERE singleton", (state, message))
        return
    db.execute("""UPDATE noc.netbox_periodic_sync SET state=%s,message=%s,last_success=now(),
                 scope_count=%s,updated_count=%s,pending_count=%s,pending=%s,
                 last_update=CASE WHEN %s > 0 THEN now() ELSE last_update END
                 WHERE singleton""",
               (state, message, len(decision.scope), updated, len(decision.pending),
                Jsonb(decision.pending[:MAX_PENDING]), updated))


def synchronize(db, client, *, read_dump=complete_dump):
    """One run, under a session lock. No local write lock spans network I/O."""
    origin = fingerprint({"url": client.base_url})
    with db.transaction():
        old = load_snapshot(db)
        scope = confirmed_scope(old, origin)
    if not scope:
        with db.transaction():
            _status(db, "waiting", message="Importe e confirme um POP antes de sincronizar.",
                    decision=Decision(set(), [], []), success=True)
        return 0
    dump = read_dump(client)
    decision = analyze(dump, old, origin)
    if (decision.renames or decision.additions) and _stamp(read_dump(client)) != _stamp(dump):
        raise RuntimeError("O NetBox mudou durante a leitura.")
    with db.transaction():
        db.execute("SET LOCAL lock_timeout = '5s'")
        db.execute("SET LOCAL statement_timeout = '30s'")
        lock_topology(db)
        db.execute("LOCK TABLE noc.site, noc.asset, noc.port, noc.equipment_template IN SHARE ROW EXCLUSIVE MODE")
        current = load_snapshot(db)
        if reconcile_stamp(current) != reconcile_stamp(old):
            raise RuntimeError("O inventário mudou durante a leitura.")
        # Recheck all names and identities under the same inventory lock used
        # by manual imports. No optical edge or existing mount is writable.
        source = source_id(db)
        request = str(uuid4())
        db.execute("SELECT set_config('soul.inventory_request', %s, true)", (request,))
        for item in decision.renames:
            table = TABLES[item.object_type]
            review = item.review
            name = review["remote"]["name"]
            previous = review["previous_local"]["name"]
            row = db.execute(f"UPDATE noc.{table} SET name=%s WHERE id=%s AND name=%s AND deleted_at IS NULL RETURNING id",
                             (name, item.local_id, previous)).fetchone()
            if not row:
                raise RuntimeError("Nome local mudou durante a sincronização.")
            snapshot = {"version": 1, "origin": origin, "remote": review["remote"],
                        "local": {**review["local"], "name": name}, "sites": review["sites"]}
            # Preserve every other metadata field in the original payload.
            link = (source, item.object_type, item.netbox_id, table, item.local_id)
            recorded = db.execute("""SELECT payload FROM noc.netbox_object
                WHERE source_id=%s AND object_type=%s AND object_id=%s AND local_kind=%s AND local_id=%s FOR UPDATE""",
                link).fetchone()
            if not recorded:
                raise RuntimeError("Vínculo local mudou durante a sincronização.")
            payload = {**recorded["payload"], "name": name}
            result = db.execute("""UPDATE noc.netbox_object
                SET review_snapshot=%s, last_action='updated', last_seen_at=now(),payload=%s,fingerprint=%s
                WHERE source_id=%s AND object_type=%s AND object_id=%s AND local_kind=%s AND local_id=%s
                RETURNING id""",
                (Jsonb(snapshot), Jsonb(payload), fingerprint(payload), *link)).fetchone()
            if not result:
                raise RuntimeError("Vínculo local mudou durante a sincronização.")
            audit_operation(db, None, "netbox_periodic_rename", 200, request, table, item.local_id,
                            {"field": "name", "source": "netbox", "netbox_id": item.netbox_id})
        # The planner's dependency order is rack -> device -> placement -> port.
        for item in decision.additions:
            record = {"object_type": item.object_type, "netbox_id": item.netbox_id, "payload": item.payload}
            if item.object_type == "rack_placement":
                _sync_rack_placement(db, source, record)
            else:
                new_id = _apply_create(db, source, record)
                audit_operation(db, None, "netbox_periodic_create", 200, request, item.object_type, new_id,
                                {"source": "netbox", "netbox_id": item.netbox_id})
        if decision.additions:
            physical = project_local(load_snapshot(db))
            for item in decision.additions:
                key = (item.object_type,item.netbox_id)
                if item.object_type == "rack_placement":
                    continue
                review = item.review
                snapshot = {"version": 1, "origin": origin, "remote": review["remote"],
                            "local": physical[key], "sites": review["sites"]}
                db.execute("""UPDATE noc.netbox_object SET review_snapshot=%s WHERE source_id=%s
                              AND object_type=%s AND object_id=%s""", (Jsonb(snapshot), source,*key))
        count = len(decision.renames) + len(decision.additions)
        _status(db, "review" if decision.pending or decision.location_invalid else "ok",
                message=("POP sem localização válida na origem; lote bloqueado." if decision.location_invalid
                         else "Há alterações que exigem revisão." if decision.pending else None),
                decision=decision, updated=count, success=True)
        return count


def load_snapshot(db):
    return load_local(db)


def run_once(connection=connect_database, client_factory=build_client):
    # Session lock across fetch + recheck. The transaction is committed before
    # the HTTP read so manual imports never wait on a remote server.
    with connection() as db:
        with db.transaction():
            acquired = db.execute("SELECT pg_try_advisory_lock(%s) AS locked", (SYNC_LOCK,)).fetchone()["locked"]
        if not acquired:
            return None
        try:
            with db.transaction():
                db.execute("UPDATE noc.netbox_periodic_sync SET last_attempt=now(), state='running',message=NULL WHERE singleton")
            with client_factory(timeout_limit=10) as client:
                return synchronize(db, client)
        except Exception as error:
            # Never persist URLs, tokens, raw exception messages or response bodies.
            logger.warning("Sincronização NetBox não aplicada (%s).", type(error).__name__)
            with db.transaction():
                _status(db, "error", message="Leitura ou reconciliação falhou. Inventário preservado; verifique a conexão e a origem.")
            return None
        finally:
            with db.transaction():
                db.execute("SELECT pg_advisory_unlock(%s)", (SYNC_LOCK,))


def status(db):
    row = db.execute("SELECT * FROM noc.netbox_periodic_sync WHERE singleton").fetchone()
    now = datetime.now(timezone.utc)
    last = row["last_attempt"]
    stale = last is not None and (now - last).total_seconds() > INTERVAL_SECONDS * 3
    return {**row, "interval_seconds": INTERVAL_SECONDS, "stale": stale}


def main():
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    while True:
        try:
            run_once()
        except Exception as error:
            logger.warning("Sincronização NetBox indisponível (%s).", type(error).__name__)
        sleep(INTERVAL_SECONDS)


if __name__ == "__main__":
    main()
