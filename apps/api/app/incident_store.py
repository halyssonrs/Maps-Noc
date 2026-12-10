"""Incident transitions are transactional and never depend on a browser connection."""
from collections import defaultdict

from psycopg.types.json import Jsonb

from .incident_locator import AlarmKind


LOCK = 821028
ALERTABLE = {"candidate", "ambiguous"}
BLOCKING: set[AlarmKind] = {"los", "olt_down", "pon_down", "power_loss"}


def enqueue(db, row, event, destination, now):
    if not destination:
        return
    if event == "recovery" and not db.execute(
        """SELECT 1 FROM noc.incident_telegram_outbox
           WHERE incident_id = %s AND event_kind = 'opening' AND destination_key = %s""", (row["id"], destination),
    ).fetchone():
        return
    payload = {"id": row["id"], "count": len(row["affected_onu_ids"]), **row["details"]}
    db.execute(
        """INSERT INTO noc.incident_telegram_outbox
           (incident_id, event_kind, destination_key, payload, created_at, not_before)
           VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT (incident_id, event_kind) DO NOTHING""",
        (row["id"], event, destination, Jsonb(payload), now, now),
    )


def _recoverable_by_scope(paths, readings, now):
    scopes = defaultdict(set)
    for path in paths:
        if path.olt_id is not None and path.pon_id is not None:
            scopes[path.onu_id].add((path.olt_id, path.pon_id))
    services = {path.service_id: path for path in paths if path.complete and len(scopes[path.onu_id]) == 1}
    scoped = defaultdict(lambda: defaultdict(dict))
    for reading in readings:
        path = services.get(reading.service_id)
        at = reading.observed_at
        if not path or at is None or not now - 900 <= at <= now:
            continue
        states = scoped[(path.olt_id, path.pon_id)][path.onu_id]
        states.setdefault(at, set()).add(reading.state)
    return {
        key: {onu_id: max(times) for onu_id, times in onus.items() if times[max(times)] == {"online"}}
        for key, onus in scoped.items()
    }


def persist(db, frame, paths, readings, alarms, *, mode, now, destination=None):
    report = frame["localization"]
    captured = frame.get("localization_at", frame["generated_at"])
    if report["mode"] != mode or report["quality"] != "ok" or not now - 90 <= captured <= now:
        return
    # A single transition transaction across workers; no network calls while holding this lock.
    db.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
    by_scope = {(row["olt_id"], row["pon_id"]): row for row in report["results"]}
    if not by_scope:
        return
    last_by_scope = {(row["olt_id"], row["pon_id"]): row for row in db.execute(
        """SELECT DISTINCT ON (olt_id, pon_id) * FROM noc.optical_incident
           WHERE source_mode = %s AND pon_id = ANY(%s) ORDER BY olt_id, pon_id, id DESC""",
        (mode, sorted({pon for _, pon in by_scope})),
    ).fetchall()}
    cable_ids = sorted({candidate["cable_id"] for row in by_scope.values()
                        if row["outcome"] in ALERTABLE for candidate in row["candidates"]})
    codes = {row["id"]: row["code"] for row in db.execute(
        "SELECT id, code FROM noc.cable WHERE id = ANY(%s) AND deleted_at IS NULL", (cable_ids,),
    ).fetchall()} if cable_ids else {}
    olts = {olt["id"]: olt["code"] for olt in frame["olts"]}
    ports = {port["id"]: port["label"] for port in frame["ports"]}
    ctos = {cto["id"]: cto["code"] for cto in frame["ctos"]}
    recovered = _recoverable_by_scope(paths, readings, now)
    zabbix_fresh = frame["zabbix"]["state"] == "fresh"
    destination = destination if mode == "live" else None

    for scope, result in by_scope.items():
        old = last_by_scope.get(scope)
        if old and captured <= old["evaluated_at"]:
            continue
        opened = old if old and old["resolved_at"] is None else None
        if result["outcome"] in ALERTABLE and result["candidates"]:
            stop_times = [row["observed_at"] for row in result["evidence"] if row["kind"] == "confirmed_stops_in_window"]
            if not stop_times:
                continue
            last_stop = min(max(stop_times), captured)
            if old and old["resolved_at"] is not None and last_stop <= old["resolved_at"]:
                continue  # A replay of the same stops cannot reopen a recovered incident.
            candidates = [
                {**candidate, "code": codes[candidate["cable_id"]]} for candidate in result["candidates"]
                if candidate["cable_id"] in codes
            ]
            if not candidates:
                continue
            affected = set(result["affected_onu_ids"])
            if opened:
                affected.update(opened["affected_onu_ids"])
                last_stop = max(last_stop, opened["last_stop_at"])
            details = {
                "olt": olts.get(scope[0], f"OLT {scope[0]}"), "pon": ports.get(scope[1], f"PON {scope[1]}"),
                "ctos": sorted({ctos[i] for i in result["affected_cto_ids"] if i in ctos}),
                "candidates": candidates, "confidence": result["confidence"],
            }
            if not opened:
                current = db.execute(
                    """INSERT INTO noc.optical_incident
                       (source_mode, olt_id, pon_id, opened_at, evaluated_at, last_stop_at, affected_onu_ids, details)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                    (mode, *scope, captured, captured, last_stop, sorted(affected), Jsonb(details)),
                ).fetchone()
            else:
                current = db.execute(
                    """UPDATE noc.optical_incident SET evaluated_at=%s, last_stop_at=%s, affected_onu_ids=%s, details=%s
                       WHERE id=%s RETURNING *""",
                    (captured, last_stop, sorted(affected), Jsonb(details), opened["id"]),
                ).fetchone()
            # PPPoE alone can be inspected in the history but cannot send a Telegram opening.
            if zabbix_fresh and result["confidence"] == "medium":
                enqueue(db, current, "opening", destination, captured)
        elif opened and result["outcome"] in ("no_event", "isolated", "insufficient_data", "no_common_segment") and zabbix_fresh:
            affected = set(opened["affected_onu_ids"])
            online = recovered.get(scope, {})
            if not all(online.get(onu_id, 0) > opened["last_stop_at"] for onu_id in affected):
                continue
            if any(alarm.active and alarm.kind in BLOCKING and alarm.olt_id == scope[0]
                   and alarm.pon_id in (None, scope[1]) and (alarm.onu_id is None or alarm.onu_id in affected)
                   for alarm in alarms):
                continue
            closed = db.execute(
                """UPDATE noc.optical_incident SET resolved_at=%s, evaluated_at=%s WHERE id=%s RETURNING *""",
                (captured, captured, opened["id"]),
            ).fetchone()
            enqueue(db, closed, "recovery", destination, captured)


def public_row(row):
    return {
        "id": row["id"], "pon_id": row["pon_id"], "olt_id": row["olt_id"], "opened_at": row["opened_at"],
        "resolved_at": row["resolved_at"], "mode": row["source_mode"],
        "affected_onus": len(row["affected_onu_ids"]), **row["details"],
        "telegram": {"opening": row["opening_state"], "recovery": row["recovery_state"]},
    }


def read_incidents(db, mode, *, incident_id=None):
    if db.execute("SELECT to_regclass('noc.optical_incident') AS incidents").fetchone()["incidents"] is None:
        return []
    rows = db.execute(
        """SELECT i.*,
           (SELECT state FROM noc.incident_telegram_outbox o WHERE o.incident_id = i.id AND o.event_kind = 'opening') AS opening_state,
           (SELECT state FROM noc.incident_telegram_outbox o WHERE o.incident_id = i.id AND o.event_kind = 'recovery') AS recovery_state
           FROM noc.optical_incident i
           WHERE i.source_mode = %(mode)s AND (%(id)s::bigint IS NULL OR i.id = %(id)s)
           ORDER BY (i.resolved_at IS NULL) DESC, i.id DESC LIMIT 40""",
        {"mode": mode, "id": incident_id},
    ).fetchall()
    return [public_row(row) for row in rows]
