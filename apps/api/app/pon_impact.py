"""Aggregate alarm-scoped impact. An alarm is not a diagnosis of a cut."""
from collections import defaultdict
from dataclasses import asdict
from math import isfinite

from .incident_locator import Localization, Evidence

KINDS = {"pon_down", "pon_partial"}


def summarize(paths, services, readings, alarms, *, now, quality, distances=None):
    """One distinct customer per PON; missing/stale Accounting is unknown.

    Geometry only supplies context for verified CTO assignments. Never snap a
    subscriber to a nearby unrelated CTO, and never emit a subscriber point.
    """
    distances = distances or {}
    relevant = defaultdict(dict)
    for alarm in alarms:
        if (alarm.kind not in KINDS or alarm.pon_id is None or alarm.onu_id is not None
                or not now - 900 <= alarm.observed_at <= now):
            continue
        scope = (alarm.olt_id, alarm.pon_id)
        previous = relevant[scope].get(alarm.kind)
        if previous is None or (alarm.observed_at, alarm.active) > (previous.observed_at, previous.active):
            relevant[scope][alarm.kind] = alarm
    latest = {}
    for reading in readings if quality == "ok" else ():
        if reading.observed_at is None or not now - 900 <= reading.observed_at <= now:
            continue
        prev = latest.get(reading.service_id)
        if prev is None or reading.observed_at > prev[0]:
            latest[reading.service_id] = (reading.observed_at, reading.state)
        elif reading.observed_at == prev[0] and reading.state != prev[1]:
            latest[reading.service_id] = (reading.observed_at, "unknown")

    customers = {row["service_id"]: row["customer_id"] for row in services}
    grouped = defaultdict(lambda: defaultdict(list))
    onu_scopes = defaultdict(set)
    for path in paths:
        if path.olt_id is not None and path.pon_id is not None:
            onu_scopes[path.onu_id].add((path.olt_id, path.pon_id))
    for path in paths:
        scope = (path.olt_id, path.pon_id)
        if scope in relevant and path.service_id in customers and len(onu_scopes[path.onu_id]) == 1:
            grouped[scope][customers[path.service_id]].append(path)

    results = {}
    for scope, signals in relevant.items():
        active = [alarm for alarm in signals.values() if alarm.active]
        # Whole-PON unavailability takes precedence over partial impact.
        primary = next((alarm for alarm in active if alarm.kind == "pon_down"), None)
        primary = primary or (max(active, key=lambda a: a.observed_at) if active else None)
        counts = {"total": len(grouped[scope]), "offline": 0, "online": 0, "unknown": 0}
        by_cto = defaultdict(lambda: {"offline": 0, "online": 0, "unknown": 0, "located": 0, "max_distance_m": None})
        affected_onus, online_onus = set(), set()
        online_times = []
        for customer, routes in grouped[scope].items():
            states = [latest.get(p.service_id, (0, "unknown"))[1] for p in routes]
            state = "online" if "online" in states else "offline" if all(s == "offline" for s in states) else "unknown"
            counts[state] += 1
            if state == "offline":
                affected_onus.update(p.onu_id for p in routes)
            elif state == "online":
                online_times.append(max(latest.get(p.service_id, (0, ""))[0] for p in routes
                                        if latest.get(p.service_id, (0, ""))[1] == "online"))
                online_onus.update(p.onu_id for p in routes if latest.get(p.service_id, (0, ""))[1] == "online")
            # Assign only when all services of that customer on this PON trace consistently.
            boxes = {p.cto_id for p in routes if p.complete and p.cto_id is not None}
            if len(boxes) != 1 or not all(p.complete and p.cto_id in boxes for p in routes):
                continue
            cto = next(iter(boxes))
            group = by_cto[cto]
            group[state] += 1
            distance = distances.get((customer, cto))
            if distance is not None and isfinite(distance) and distance >= 0:
                group["located"] += 1
                group["max_distance_m"] = round(max(group["max_distance_m"] or 0, distance), 1)
        full = bool(primary and primary.kind == "pon_down")
        ctos = []
        for cto, group in sorted(by_cto.items()):
            if not primary or (not full and not group["offline"]):
                continue
            # Full alarm: potential area even when PPPoE is unavailable. Partial
            # alarm: only boxes with confirmed offline customers.
            status = "mixed" if group["online"] and group["offline"] else (
                "affected" if group["offline"] and not group["online"] and not group["unknown"] else "potential")
            ctos.append({"id": cto, "status": status, **group})
        if full:
            affected_onus.update(p.onu_id for routes in grouped[scope].values() for p in routes)
        results[scope] = {
            "active": bool(primary), "kind": primary.kind if primary else None,
            "at": primary.observed_at if primary else max(a.observed_at for a in signals.values()),
            "cleared": sorted(kind for kind, alarm in signals.items() if not alarm.active),
            "radius_available": quality == "ok", **counts, "ctos": ctos,
            "oldest_online_at": min(online_times) if online_times else None,
            "affected_onus": sorted(affected_onus), "online_onus": sorted(online_onus),
        }
    return results


def merge(report, impacts):
    rows = {(row["olt_id"], row["pon_id"]): row for row in report["results"]}
    for scope, impact in impacts.items():
        # Attach _only_ aggregate fields to the public response; existing
        # topology ONU IDs retain their prior purpose for optical tracing.
        aggregate = {k: v for k, v in impact.items() if k not in ("affected_onus", "online_onus")}
        row = rows.get(scope, asdict(Localization(*scope, "no_event")))
        if impact["active"]:
            full = impact["kind"] == "pon_down"
            if full or row["outcome"] not in ("candidate", "ambiguous"):
                row = {**row, "outcome": "upstream_or_power" if full else "insufficient_data",
                       "candidates": (), "confidence": "none"}
            row = {**row, "affected_onu_ids": impact["affected_onus"],
                   "affected_cto_ids": [box["id"] for box in impact["ctos"]],
                   "comparison_onu_ids": impact["online_onus"],
                   "comparison_cto_ids": [box["id"] for box in impact["ctos"] if box["status"] == "mixed"],
                   "evidence": [*row["evidence"], asdict(Evidence("Zabbix", impact["kind"], impact["at"], 1))]}
        rows[scope] = {**row, "impact": aggregate}
    return {**report, "results": [rows[key] for key in sorted(rows)]}
