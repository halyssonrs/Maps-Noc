"""Read-only adapters between the NOC snapshot and the incident locator."""
from collections import defaultdict
from dataclasses import asdict

from .diagnostics import numeric_sample
from .incident_locator import OpticalAlarm, locate_incidents, path_from_trace, pppoe_from_accounting


# One read for all active ONU ports; only topological IDs, never customer positions.
ROUTES = """
WITH RECURSIVE up(root, port_id, edge_id, depth, visited) AS (
    SELECT DISTINCT s.ont_port_id, s.ont_port_id, NULL::bigint, 0, ARRAY[s.ont_port_id]
    FROM noc.access_service s JOIN noc.customer cust ON cust.id = s.customer_id
    WHERE s.active AND cust.deleted_at IS NULL
    UNION ALL
    SELECT up.root, e.upstream_port_id, e.id, up.depth + 1, up.visited || e.upstream_port_id
    FROM up JOIN noc.optical_edge e ON e.downstream_port_id = up.port_id
    WHERE NOT e.upstream_port_id = ANY(up.visited)
)
SELECT up.root, p.id AS port_id, p.kind AS port_kind, a.id AS asset_id, a.kind AS asset_kind,
       f.id AS fiber_id, c.id AS cable_id, e.kind AS next_kind, mounted.id AS mounted_cto_id,
       (a.deleted_at IS NULL AND (c.id IS NULL OR c.deleted_at IS NULL)
         AND (mounted.id IS NULL OR mounted.deleted_at IS NULL)) AS locator_active
FROM up JOIN noc.port p ON p.id = up.port_id JOIN noc.asset a ON a.id = p.asset_id
LEFT JOIN noc.asset mounted ON mounted.id = a.mount_id AND mounted.kind = 'cto'
LEFT JOIN noc.optical_edge e ON e.id = up.edge_id
LEFT JOIN noc.fiber f ON f.id = e.fiber_id LEFT JOIN noc.cable c ON c.id = f.cable_id
ORDER BY up.root, up.depth DESC
"""


def source_mode(zabbix_mode, radius_mode):
    if radius_mode == "disabled":
        return "disabled"
    if (zabbix_mode == "demo") != (radius_mode == "demo"):
        return "mixed"
    return "demo" if radius_mode == "demo" else "live"


def locator_paths(db, services):
    by_port = defaultdict(list)
    for row in db.execute(ROUTES).fetchall():
        by_port[row["root"]].append(row)
    return tuple(path_from_trace(
        row["service_id"], row["onu_id"], by_port[row["ont_port_id"]],
        expected_olt_id=row["reviewed_olt_id"], expected_pon_id=row["reviewed_pon_id"],
    ) for row in services)


def locator_alarms(db, rules, equipment, samples, olts, ports, items, paths, now):
    result = []
    for olt in olts:
        state, at, host = equipment.get(olt["id"], (None, None, None))
        if state == "offline" and at and host:
            result.append(OpticalAlarm("olt_down", olt["id"], at))
    olt_codes = {row["id"]: row["code"] for row in olts}
    configured = {(rule.olt, rule.pon, rule.kind): rule for rule in rules.pon_alarms}
    for port in ports:
        oid, pid, label = port["olt_id"], port["id"], port["label"]
        code = olt_codes.get(oid)
        host = equipment.get(oid, (None, None, None))[2]
        if not host:
            continue
        for kind in ("pon_down", "pon_partial"):
            rule = configured.get((code, label, kind))
            if rule:
                item = items.get((host, rule.key))
                value = numeric_sample(item, now, min(rule.max_age, 900))
                if value in (rule.active_value, rule.clear_value) and item["sample_at"] <= now:
                    result.append(OpticalAlarm(kind, oid, item["sample_at"], pon_id=pid,
                                               active=value == rule.active_value))
            elif kind == "pon_down":
                value = samples.get(oid, {}).get(label)
                if value and value["quality"] == "fresh" and value["value"] in ("offline", "online"):
                    result.append(OpticalAlarm(kind, oid, value["sample_at"], pon_id=pid,
                                               active=value["value"] == "offline"))
    if not rules.locator_alarms:
        return tuple(result)
    scopes = defaultdict(set)
    for path in paths:
        if path.complete:
            scopes[path.onu_id].add((path.olt_id, path.pon_id))
    by_code = {row["code"]: row for row in db.execute(
        """SELECT a.id, a.code, p.label AS pon_label, n.onu_id
           FROM noc.asset a LEFT JOIN noc.onu_registration n ON n.onu_asset_id = a.id
           LEFT JOIN noc.port p ON p.id = n.pon_port_id
           WHERE a.kind = 'ont' AND a.deleted_at IS NULL AND a.code = ANY(%s)""",
        (sorted({rule.onu for rule in rules.locator_alarms}),),
    ).fetchall()}
    for rule in rules.locator_alarms:
        row = by_code.get(rule.onu)
        if not row or len(scopes[row["id"]]) != 1:
            continue
        olt_id, pon_id = next(iter(scopes[row["id"]]))
        key = rule.key
        if rule.via_olt:
            if row["onu_id"] is None or row["pon_label"] is None or "{pon}" not in key or "{onu_id}" not in key:
                continue
            key = key.replace("{pon}", row["pon_label"]).replace("{onu_id}", str(row["onu_id"]))
        host = equipment.get(olt_id if rule.via_olt else row["id"], (None, None, None))[2]
        item = items.get((host, key))
        if item and numeric_sample(item, now, rule.max_age) == rule.active_value:
            result.append(OpticalAlarm(rule.kind, olt_id, item["sample_at"], pon_id, row["id"]))
    return tuple(result)


def evaluate(mode, radius_quality, paths, services, states, alarms, now):
    # Missing observations on a known service are visible as missing, not forced offline.
    readings = tuple(pppoe_from_accounting(row["service_id"], states.get(row["pppoe_login"], {})) for row in services)
    if mode in ("mixed", "disabled") or radius_quality != "ok":
        return {"mode": mode, "quality": "unavailable" if mode in ("demo", "live") else mode, "results": [],
                "unmapped_service_count": 0}, readings
    report = locate_incidents(paths, readings, alarms, now=now)
    return {"mode": mode, "quality": "ok", **asdict(report)}, readings
