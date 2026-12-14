"""Incident transitions are transactional and never depend on a browser connection."""
from collections import defaultdict

from psycopg.types.json import Jsonb

from .incident_locator import AlarmKind
from .maintenance import WINDOW_LOCK, active_windows, matching_windows, muted_until


LOCK = WINDOW_LOCK
ALERTABLE = {"candidate", "ambiguous"}
BLOCKING: set[AlarmKind] = {"los", "olt_down", "pon_down", "pon_partial", "power_loss"}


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


def maintenance_details(details, opened, windows, onset, *, can_mute):
    """Freeze incident onset, and record expected scope without changing telemetry."""
    prior = opened["details"] if opened else {}
    onset = prior.get("maintenance_onset", opened["last_stop_at"] if opened else onset)
    current = [row for row in windows if row["starts_at"] <= onset < row["ends_at"]]
    recorded = sorted(set(prior.get("maintenance_windows", ())) | {row["id"] for row in current})
    muted = sorted(set(prior.get("maintenance_muted", ())) |
                   {row["id"] for row in current if row["suppress_telegram"] and can_mute})
    details["maintenance_onset"] = onset
    if recorded:
        details["maintenance_windows"] = recorded
    if muted:
        details["maintenance_muted"] = muted


def enqueue_maintenance_aware(db, row, destination, captured, observed_at, now, *, verified_scope, site_id):
    if not destination:
        return
    muted = row["details"].get("maintenance_muted", ())
    # Do not block an already published/queued opening or its recovery.
    if muted and verified_scope:
        deadline = muted_until(db, muted, pon_id=row["pon_id"], olt_id=row["olt_id"], site_id=site_id)
        if now < deadline or observed_at < deadline:
            return
    enqueue(db, row, "opening", destination, captured)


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


def impact_recovery_blocker(opened, impact, scope, recovered, alarms, *, captured, zabbix_fresh, quality):
    """Shared recovery decision for alarm-scoped incidents, with no I/O."""
    if not (impact and zabbix_fresh and quality == "ok" and impact["radius_available"]):
        return "sources"
    stop = opened["last_stop_at"]
    if not (impact["total"] > 0 and impact["online"] == impact["total"]
            and impact["total"] >= opened["details"].get("max_total", 0)
            and (impact.get("oldest_online_at") or 0) > stop):
        return "sessions"
    old_kinds = opened["details"].get("alarm_kinds", [opened["details"]["impact"]["kind"]])
    clear_kinds = {alarm.kind for alarm in alarms
                   if not alarm.active and (alarm.olt_id, alarm.pon_id) == scope
                   and stop < alarm.observed_at <= captured}
    if not set(old_kinds).issubset(clear_kinds):
        return "clear"
    online = recovered.get(scope, {})
    if not all(online.get(onu, 0) > stop for onu in opened["affected_onu_ids"]):
        return "paths"
    if any(a.active and a.kind in BLOCKING and a.olt_id == scope[0] and a.pon_id in (None, scope[1])
           for a in alarms):
        return "alarm"
    return None


def keep_history_codes(details, opened):
    prior = opened["details"] if opened else {}
    details["historical_ctos"] = sorted(set(prior.get("historical_ctos", prior.get("ctos", []))) |
                                       set(prior.get("cto_labels", {}).values()) | set(details["ctos"]) |
                                       set(details.get("cto_labels", {}).values()))
    details["historical_cables"] = sorted(set(prior.get("historical_cables", [c["code"] for c in prior.get("candidates", [])])) |
                                         {c["code"] for c in details["candidates"]})


def observed_cto_ids(impact):
    if not isinstance(impact, dict) or impact.get("radius_available") is not True:
        return set()
    boxes = impact.get("ctos")
    if not isinstance(boxes, (list, tuple)):
        return set()
    return {box["id"] for box in boxes
            if isinstance(box, dict) and type(box.get("id")) is int and box["id"] > 0
            and box.get("status") in ("affected", "mixed")
            and type(box.get("offline")) is int and box["offline"] > 0}


def persist(db, frame, paths, readings, alarms, *, mode, now, destination=None):
    report = frame["localization"]
    captured = frame.get("localization_at", frame["generated_at"])
    if report["mode"] != mode or report["quality"] not in ("ok", "unavailable") or not now - 90 <= captured <= now:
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
    site_by_id = {site["id"]: site for site in frame.get("sites", ())}
    olt_sites = {olt["id"]: olt.get("site_id") for olt in frame["olts"]}
    zabbix_fresh = frame["zabbix"]["state"] == "fresh"
    destination = destination if mode == "live" else None
    windows = active_windows(db, now) if mode == "live" else []
    port_olts = {port["id"]: port.get("olt_id") for port in frame["ports"]}

    for scope, result in by_scope.items():
        old = last_by_scope.get(scope)
        if old and captured <= old["evaluated_at"]:
            continue
        opened = old if old and old["resolved_at"] is None else None
        verified_scope = port_olts.get(scope[1]) == scope[0] and scope[0] in olts
        site_id = olt_sites.get(scope[0])
        scoped_windows = matching_windows(windows, pon_id=scope[1], olt_id=scope[0],
                                          site_id=site_id) if verified_scope else []
        # If an opening already exists, maintenance cannot retroactively mute it.
        already_queued = bool(opened and scoped_windows and db.execute(
            """SELECT 1 FROM noc.incident_telegram_outbox WHERE incident_id=%s AND event_kind='opening'""",
            (opened["id"],),
        ).fetchone())
        impact = result.get("impact")
        if impact and impact["active"] and zabbix_fresh:
            if old and old["resolved_at"] is not None and impact["at"] <= old["resolved_at"]:
                continue
            affected = set(result["affected_onu_ids"])
            if opened:
                affected.update(opened["affected_onu_ids"])
            candidates = [{**item, "code": codes[item["cable_id"]]} for item in result["candidates"]
                          if item["cable_id"] in codes]
            site = site_by_id.get(olt_sites.get(scope[0]), {})
            details = {
                "olt": olts.get(scope[0], f"OLT {scope[0]}"), "pon": ports.get(scope[1], f"PON {scope[1]}"),
                "site_id": olt_sites.get(scope[0]), "site_code": site.get("code"), "city": site.get("city"),
                "area": " / ".join(str(site[k]) for k in ("city", "name") if site.get(k)),
                "ctos": sorted({ctos[i] for i in result["affected_cto_ids"] if i in ctos}),
                "candidates": candidates, "confidence": result["confidence"],
                "impact": impact,
                "cto_labels": {str(box["id"]): ctos[box["id"]] for box in impact["ctos"] if box["id"] in ctos},
            }
            onset = min([impact["at"], *(item["observed_at"] for item in result.get("evidence", ())
                                         if item["kind"] == "confirmed_stops_in_window")])
            maintenance_details(details, opened, scoped_windows, onset, can_mute=bool(destination) and not already_queued)
            keep_history_codes(details, opened)
            # Keep the verified association when a later evaluation of the
            # same incident sees fewer CTOs or loses the RADIUS source.
            prior = opened["details"] if opened else {}
            recorded = prior.get("observed_cto_ids")
            previous = {id_ for id_ in recorded if type(id_) is int and id_ > 0} if isinstance(recorded, list) else set()
            details["observed_cto_ids"] = sorted(previous | observed_cto_ids(prior.get("impact")) |
                                                observed_cto_ids(impact))
            # If the kind changes, all previously active alarm kinds still require
            # positive clearing before recording recovery.
            kinds = set(opened["details"].get("alarm_kinds", ())) if opened else set()
            kinds.add(impact["kind"])
            kinds.update(alarm.kind for alarm in alarms if alarm.active and alarm.kind in ("pon_down", "pon_partial")
                         and (alarm.olt_id, alarm.pon_id) == scope)
            details["alarm_kinds"] = sorted(kinds)
            details["max_total"] = max(impact["total"], opened["details"].get("max_total", 0) if opened else 0)
            last_stop = max(impact["at"], opened["last_stop_at"] if opened else 0)
            if opened:
                current = db.execute(
                    """UPDATE noc.optical_incident SET evaluated_at=%s,last_stop_at=%s,affected_onu_ids=%s,details=%s
                       WHERE id=%s RETURNING *""",
                    (captured, last_stop, sorted(affected), Jsonb(details), opened["id"]),
                ).fetchone()
            else:
                current = db.execute(
                    """INSERT INTO noc.optical_incident
                       (source_mode,olt_id,pon_id,opened_at,evaluated_at,last_stop_at,affected_onu_ids,details)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                    (mode, *scope, captured, captured, last_stop, sorted(affected), Jsonb(details)),
                ).fetchone()
            enqueue_maintenance_aware(db, current, destination, captured, impact["at"], now,
                                      verified_scope=verified_scope, site_id=site_id)
            continue
        if opened and opened["details"].get("impact"):
            # A stale or disappearing sensor is not a clear signal. Require an
            # explicitly normal sample for every previously active alarm kind.
            if impact_recovery_blocker(opened, impact, scope, recovered, alarms, captured=captured,
                                       zabbix_fresh=zabbix_fresh, quality=report["quality"]):
                continue
            # Keep original incident geography in history; use verified current
            # counts for recovery notification instead of the opening totals.
            closed_details = {**opened["details"], "recovery_impact": impact}
            closed = db.execute(
                """UPDATE noc.optical_incident SET resolved_at=%s,evaluated_at=%s,details=%s WHERE id=%s RETURNING *""",
                (captured, captured, Jsonb(closed_details), opened["id"]),
            ).fetchone()
            enqueue(db, closed, "recovery", destination, captured)
            continue
        if report["quality"] != "ok":
            continue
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
            site = site_by_id.get(olt_sites.get(scope[0]), {})
            details = {
                "olt": olts.get(scope[0], f"OLT {scope[0]}"), "pon": ports.get(scope[1], f"PON {scope[1]}"),
                "site_id": olt_sites.get(scope[0]), "site_code": site.get("code"), "city": site.get("city"),
                "area": " / ".join(str(site[k]) for k in ("city", "name") if site.get(k)),
                "ctos": sorted({ctos[i] for i in result["affected_cto_ids"] if i in ctos}),
                "candidates": candidates, "confidence": result["confidence"],
            }
            maintenance_details(details, opened, scoped_windows, min(stop_times) - 120,
                                can_mute=bool(destination) and not already_queued and zabbix_fresh and result["confidence"] == "medium")
            keep_history_codes(details, opened)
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
                los_at = max((item["observed_at"] for item in result["evidence"] if item["kind"] == "los"), default=0)
                enqueue_maintenance_aware(db, current, destination, captured, los_at, now,
                                          verified_scope=verified_scope, site_id=site_id)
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
        "affected_onus": len(row["affected_onu_ids"]),
        **{key: value for key, value in row["details"].items() if key not in ("observed_cto_ids", "maintenance_onset")},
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


def incident_history(db, mode, *, status="all", before=None, site_id=None, olt_id=None,
                     pon_id=None, city=None, cto=None, cable=None, opened_from=None,
                     opened_to=None, limit=30):
    """Read persisted incidents (not transient alarms), stable keyset pagination.
    Historical site snapshots take precedence; legacy rows fall back to current
    OLT membership. No customer records or coordinates are returned.
    """
    if mode not in ("demo", "live") or db.execute(
        "SELECT to_regclass('noc.optical_incident') AS incidents"
    ).fetchone()["incidents"] is None:
        return {"mode": mode, "incidents": [], "next_before": None}
    args = dict(mode=mode, status=status, before=before, site_id=site_id, olt_id=olt_id,
                pon_id=pon_id, city=city, cto=cto, cable=cable, opened_from=opened_from,
                opened_to=opened_to, limit=limit + 1)
    rows = db.execute(
        """SELECT i.*,
        (SELECT state FROM noc.incident_telegram_outbox WHERE incident_id=i.id AND event_kind='opening') AS opening_state,
        (SELECT state FROM noc.incident_telegram_outbox WHERE incident_id=i.id AND event_kind='recovery') AS recovery_state
        FROM noc.optical_incident i
        LEFT JOIN noc.asset a ON a.id=i.olt_id
        LEFT JOIN noc.site s ON s.id=a.site_id
        WHERE i.source_mode=%(mode)s
        AND (%(status)s='all' OR (%(status)s='open' AND i.resolved_at IS NULL)
             OR (%(status)s='resolved' AND i.resolved_at IS NOT NULL))
        AND (%(before)s::bigint IS NULL OR i.id < %(before)s)
        AND (%(site_id)s::bigint IS NULL OR coalesce((i.details->>'site_id')::bigint,a.site_id)=%(site_id)s)
        AND (%(olt_id)s::bigint IS NULL OR i.olt_id=%(olt_id)s)
        AND (%(pon_id)s::bigint IS NULL OR i.pon_id=%(pon_id)s)
        AND (%(city)s::text IS NULL OR lower(coalesce(i.details->>'city',s.city))=lower(%(city)s))
        AND (%(opened_from)s::bigint IS NULL OR i.opened_at >= %(opened_from)s)
        AND (%(opened_to)s::bigint IS NULL OR i.opened_at < %(opened_to)s)
        AND (%(cto)s::text IS NULL OR EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(coalesce(i.details->'ctos','[]'::jsonb)) AS label
            WHERE lower(label)=lower(%(cto)s))
            OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(i.details->'historical_ctos','[]'::jsonb)) AS label
                       WHERE lower(label)=lower(%(cto)s))
            OR EXISTS (SELECT 1 FROM jsonb_each_text(coalesce(i.details->'cto_labels','{}'::jsonb)) AS box
                       WHERE lower(box.value)=lower(%(cto)s)))
        AND (%(cable)s::text IS NULL OR EXISTS (
            SELECT 1 FROM jsonb_array_elements(coalesce(i.details->'candidates','[]'::jsonb)) AS c
            WHERE lower(c->>'code')=lower(%(cable)s))
            OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(i.details->'historical_cables','[]'::jsonb)) AS label
                       WHERE lower(label)=lower(%(cable)s)))
        ORDER BY i.id DESC LIMIT %(limit)s""", args
    ).fetchall()
    return {"mode": mode, "incidents": [public_row(row) for row in rows[:limit]],
            "next_before": rows[limit-1]["id"] if len(rows) > limit else None}
