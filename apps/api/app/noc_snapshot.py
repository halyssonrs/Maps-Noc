import os
from collections import defaultdict
from time import time

from .monitoring import BINDINGS, all_rules, checkpoint, consistent_read
from .diagnostics import WINDOW, configured_signals, load_rules, optical_hypotheses, pppoe_hypotheses
from .radius import subscriber_observations
from .radius_locations import lookup as lookup_locations
from math import asin, cos, radians, sin, sqrt
from .pon_impact import merge as merge_impact, summarize as summarize_impact
from .noc_locator import evaluate, locator_alarms, locator_paths, source_mode
from .zabbix_metrics import equipment_state, matching_templates, quality, scaled_value, series, vendor_name


TOPOLOGY = """
WITH RECURSIVE branch AS (
    SELECT p.id AS pon_id, p.id AS port_id, p.asset_id, NULL::bigint AS cto_id, NULL::bigint AS cable_id
    FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
    WHERE a.kind = 'olt' AND p.kind = 'pon' AND a.deleted_at IS NULL
    UNION
    SELECT b.pon_id, p.id, p.asset_id,
           CASE WHEN a.kind = 'cto' THEN a.id WHEN mount.kind = 'cto' THEN mount.id ELSE b.cto_id END,
           f.cable_id
    FROM branch b JOIN noc.optical_edge e ON e.upstream_port_id = b.port_id
    JOIN noc.port p ON p.id = e.downstream_port_id JOIN noc.asset a ON a.id = p.asset_id AND a.deleted_at IS NULL
    LEFT JOIN noc.fiber f ON f.id = e.fiber_id
    LEFT JOIN noc.asset mount ON mount.id = a.mount_id AND a.kind = 'splitter' AND mount.deleted_at IS NULL
)
SELECT b.*, a.kind, a.mount_id, cto.code AS cto_code
FROM branch b JOIN noc.asset a ON a.id = b.asset_id
LEFT JOIN noc.asset cto ON cto.id = b.cto_id
"""


BACKBONE = """
SELECT l.id, l.code, l.capacity_bps, a.site_id AS site_a, z.site_id AS site_z,
       m.host_id, m.rx_key, m.tx_key, m.unit, m.max_age_seconds,
       EXISTS (SELECT FROM ({bindings}) b JOIN noc.zabbix_host h ON h.id = b.host_id
               WHERE b.host_id = m.host_id AND b.asset_id IN (a.id, z.id) AND h.monitored) AS bound
FROM noc.backbone_link l
JOIN noc.port p ON p.id = l.port_a_id JOIN noc.asset a ON a.id = p.asset_id
JOIN noc.port q ON q.id = l.port_z_id JOIN noc.asset z ON z.id = q.asset_id
LEFT JOIN noc.backbone_monitor m ON m.link_id = l.id
ORDER BY l.code
""".format(bindings=BINDINGS)


def telemetry(db, now):
    hosts = db.execute(
        f"""SELECT b.asset_id, b.vendor, h.* FROM ({BINDINGS}) b
            JOIN noc.zabbix_host h ON h.id = b.host_id ORDER BY h.id"""
    ).fetchall()
    items = defaultdict(list)
    ids = {host["id"] for host in hosts}
    if ids:
        for item in db.execute("SELECT * FROM noc.zabbix_item WHERE host_id = ANY(%s)", (sorted(ids),)).fetchall():
            items[item["host_id"]].append(item)
    rules = all_rules(db)
    by_asset, pon_samples, host_assets = {}, {}, {}
    for host in hosts:
        asset = host["asset_id"]
        host_assets[host["id"]] = asset
        if asset in by_asset:
            # A duplicated host binding is ambiguous.
            by_asset[asset] = ("unavailable", None, None)
            pon_samples.pop(asset, None)
            continue
        matched = matching_templates(host, rules, vendor_name(host["vendor"]))[1]
        state, observed = equipment_state(host, items[host["id"]], matched, now)
        by_asset[asset] = (state, observed, host["id"] if host["monitored"] else None)
        if host["monitored"]:
            pon_samples[asset] = {row["target"]: row for row in series(
                items[host["id"]], [rule for rule in matched if rule["metric"] == "pon_state"], now
            )}
    return by_asset, pon_samples, host_assets, {
        (host, item["key"]): item for host, rows in items.items() for item in rows
    }


def backbone_sample(row, items, now, sync):
    result = {key: row[key] for key in ("id", "code", "capacity_bps", "site_a", "site_z")}
    result["mapping"] = ({key: row[key] for key in ("host_id", "rx_key", "tx_key", "unit", "max_age_seconds")}
                         if row["host_id"] else None)
    values, states, deadlines = [], [], []
    if sync["mode"] == "demo" and row["code"] == "BB-DEMO-100G" and not row["host_id"] and sync["last_success"]:
        values = [32_000_000_000, 18_000_000_000]
        states = ["fresh" if now - sync["last_success"] <= 180 else "stale"] * 2
        deadlines = [sync["last_success"] + 180] * 2
    else:
        for key in ("rx_key", "tx_key"):
            item = items.get((row["host_id"], row[key])) if row["bound"] else None
            state = quality(item, now, row["max_age_seconds"])
            try:
                value = scaled_value("traffic_in", item["value"], {"traffic_unit": row["unit"]}) if state == "fresh" else None
            except (TypeError, ValueError, OverflowError):
                value = None
            values.append(value)
            if value is not None:
                deadlines.append(item["sample_at"] + row["max_age_seconds"])
            states.append(state if value is not None or state == "stale" else "unavailable")
    if "stale" in states:
        state = "stale"
    elif "unavailable" in states:
        state = "unavailable"
    else:
        state = "high" if max(values) >= row["capacity_bps"] * 0.8 else "online"
    expires = None
    last = sync["last_success"]
    if (state in ("online", "high") and len(deadlines) == 2 and last and now - 180 < last <= now + 60
            and not sync.get("failure") and sync["mode"] in ("live", "demo")):
        # The consumer expires the preview even if no new frame arrives.
        expiry = min(*deadlines, last + 180)
        if expiry > now:
            expires = expiry
    return {**result, "traffic_expires_at": expires, "rx_bps": values[0] if states[0] == "fresh" else None,
            "tx_bps": values[1] if states[1] == "fresh" else None, "state": state}


def snapshot(db, now=None):
    consistent_read(db)
    now = int(time()) if now is None else now
    sync = checkpoint(db)
    links = db.execute(BACKBONE).fetchall()
    equipment, samples, host_assets, link_items = telemetry(db, now)
    sites = db.execute("SELECT id, code, name, city FROM noc.site ORDER BY code").fetchall()
    asset_sites = {row["id"]: row["site_id"] for row in db.execute(
        "SELECT id, site_id FROM noc.asset WHERE site_id IS NOT NULL"
    ).fetchall()}
    olts = db.execute("SELECT id, code, site_id FROM noc.asset WHERE kind = 'olt' AND deleted_at IS NULL ORDER BY code").fetchall()
    asset_states = {asset: values[0] for asset, values in equipment.items()}
    for olt in olts:
        olt["state"] = asset_states.get(olt["id"], "unavailable")
    ports = db.execute(
        """SELECT p.id, p.asset_id AS olt_id, p.label FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
           WHERE a.kind = 'olt' AND p.kind = 'pon' AND a.deleted_at IS NULL ORDER BY a.code, p.label"""
    ).fetchall()
    failed_pons = set()
    for port in ports:
        sample = samples.get(port["olt_id"], {}).get(port["label"])
        port["state"] = ("affected" if asset_states.get(port["olt_id"]) == "offline" else
                         sample["value"] if sample and sample["quality"] == "fresh" else
                         "stale" if sample and sample["quality"] == "stale" else "unavailable")
        if port["state"] in ("offline", "affected"):
            failed_pons.add(port["id"])

    for port in ports:
        if port["state"] == "offline" and asset_states.get(port["olt_id"]) == "online":
            asset_states[port["olt_id"]] = "affected"

    scope_assets, scope_cables = defaultdict(set), defaultdict(set)
    onus, ctos, onu_by_port = {}, {}, {}
    for step in db.execute(TOPOLOGY).fetchall():
        pon, asset = step["pon_id"], step["asset_id"]
        scope_assets[asset].add(pon)
        if step["mount_id"]:
            scope_assets[step["mount_id"]].add(pon)
        if step["cable_id"]:
            scope_cables[step["cable_id"]].add(pon)
        if step["cto_id"]:
            ctos.setdefault(step["cto_id"], {"id": step["cto_id"], "code": step["cto_code"], "onus": []})
        if step["kind"] == "ont":
            onu_by_port[step["port_id"]] = pon
            onus.setdefault(asset, {"id": asset, "pon_ids": set()})["pon_ids"].add(pon)
            if step["cto_id"]:
                ctos.setdefault(step["cto_id"], {
                    "id": step["cto_id"], "code": step["cto_code"], "onus": [],
                })["onus"].append(asset)

    for row in db.execute("SELECT id FROM noc.asset WHERE kind = 'ont'").fetchall():
        if asset_states.get(row["id"]) == "offline":
            onus.setdefault(row["id"], {"id": row["id"], "pon_ids": set()})
    for onu in onus.values():
        direct = asset_states.get(onu["id"]) == "offline"
        onu["affected"] = direct or onu["pon_ids"].issubset(failed_pons)
        onu["pon_ids"] = sorted(onu["pon_ids"])
        if onu["affected"] and not direct:
            asset_states[onu["id"]] = "affected"
    for cto in ctos.values():
        cto["onus"] = sorted(set(cto["onus"]))

    services = db.execute(
        """SELECT s.id AS service_id, s.customer_id, s.pppoe_login, s.ont_port_id, p.asset_id AS onu_id,
                  n.pon_port_id AS reviewed_pon_id, pon.asset_id AS reviewed_olt_id
           FROM noc.access_service s JOIN noc.customer cust ON cust.id = s.customer_id
           JOIN noc.port p ON p.id = s.ont_port_id
           LEFT JOIN noc.onu_registration n ON n.onu_asset_id = p.asset_id
           LEFT JOIN noc.port pon ON pon.id = n.pon_port_id
           WHERE s.active AND cust.deleted_at IS NULL ORDER BY s.customer_id, s.id"""
    ).fetchall()
    alarms = db.execute(
        """SELECT p.id, p.host_id, p.name, p.severity, p.opened_at, p.acknowledged, h.name AS host_name
           FROM noc.zabbix_problem p JOIN noc.zabbix_host h ON h.id = p.host_id
           ORDER BY p.severity DESC, p.opened_at DESC, p.id"""
    ).fetchall()
    rules, rules_valid = load_rules(sync["mode"])
    diagnoses = optical_hypotheses(olts, ports, onus.values(), ctos.values(), equipment, samples)
    diagnoses.extend(configured_signals(db, rules, links, equipment, link_items,
                                        {asset: onu["pon_ids"] for asset, onu in onus.items()}, now))
    mode = source_mode(sync["mode"], os.getenv("SOUL_RADIUS_SOURCE", "disabled"))
    paths = locator_paths(db, services) if mode in ("live", "demo") and services else ()
    locator_signals = locator_alarms(db, rules, equipment, samples, olts, ports, link_items, paths, now) if (
        mode in ("live", "demo") and sync["last_success"] and not sync["failure"] and now - sync["last_success"] <= 180
    ) else ()
    # The external Accounting query runs after the local consistent snapshot transaction.
    return {
        "generated_at": now, "diagnoses": diagnoses, "diagnostic_rules_valid": rules_valid, "sites": sites, "olts": olts, "ports": ports, "onus": list(onus.values()),
        "ctos": list(ctos.values()), "asset_states": asset_states, "asset_sites": asset_sites, "scope_assets": scope_assets,
        "scope_cables": scope_cables, "zabbix": {
            "last_success": sync["last_success"], "mode": sync["mode"],
            "state": "unavailable" if not sync["last_success"] else
                     "stale" if sync["failure"] or now - sync["last_success"] > 180 else "fresh",
        },
        "alarms": [{**row, "asset_id": host_assets.get(row["host_id"])} for row in alarms],
        "backbone": [backbone_sample(row, link_items, now, sync) for row in links],
    }, services, onu_by_port, mode, paths, locator_signals


def impact_distances(db, paths, services, alarms, *, live_locations=False):
    """Read customer-to-CTO distances only for active, mapped PON alarms."""
    scopes = {(a.olt_id, a.pon_id) for a in alarms if a.active and a.kind in ("pon_down", "pon_partial")}
    customers = {row["service_id"]: row["customer_id"] for row in services}
    pairs = sorted({(customers[p.service_id], p.cto_id) for p in paths
                    if p.complete and p.cto_id is not None and (p.olt_id, p.pon_id) in scopes})
    if not pairs:
        return {}
    if live_locations:
        return {row["id"]: (row["lon"], row["lat"]) for row in db.execute(
            """SELECT id, ST_X(geom) AS lon, ST_Y(geom) AS lat FROM noc.asset
               WHERE id = ANY(%s) AND kind='cto' AND deleted_at IS NULL
               AND NOT ST_Equals(geom, ST_SetSRID(ST_MakePoint(0,0),4326))""",
            (sorted({cto for _, cto in pairs}),),
        ).fetchall()}
    return {(row["customer_id"], row["cto_id"]): row["distance"] for row in db.execute(
        """SELECT x.customer_id, x.cto_id,
                  ST_Distance(c.geom::geography, a.geom::geography) AS distance
           FROM unnest(%s::bigint[], %s::bigint[]) AS x(customer_id, cto_id)
           JOIN noc.customer c ON c.id=x.customer_id AND c.deleted_at IS NULL
           JOIN noc.asset a ON a.id=x.cto_id AND a.deleted_at IS NULL AND a.kind='cto'
           WHERE NOT ST_Equals(c.geom, ST_SetSRID(ST_MakePoint(0,0),4326))
             AND NOT ST_Equals(a.geom, ST_SetSRID(ST_MakePoint(0,0),4326))""",
        ([p[0] for p in pairs], [p[1] for p in pairs]),
    ).fetchall()}


def radius_impact_distances(paths, services, alarms, cto_points):
    scopes = {(a.olt_id, a.pon_id) for a in alarms if a.active and a.kind in ("pon_down", "pon_partial")}
    if not scopes:
        return {}, "ok"
    related = [p for p in paths if (p.olt_id, p.pon_id) in scopes]
    service_by_id = {row["service_id"]: row for row in services}
    # Consult only mapped subscribers in alarmed PONs, outside the inventory transaction.
    logins = {service_by_id[p.service_id]["pppoe_login"] for p in related}
    points, quality = lookup_locations(logins)
    grouped = defaultdict(set)
    for p in related:
        row = service_by_id[p.service_id]
        if p.complete and p.cto_id in cto_points:
            grouped[(row["customer_id"], p.cto_id)].add(points.get(row["pppoe_login"]))
    distances = {}
    for (customer, cto), values in grouped.items():
        if len(values) != 1 or None in values:
            continue
        lon, lat = next(iter(values))
        box_lon, box_lat = cto_points[cto]
        lon, lat, box_lon, box_lat = map(radians, (lon, lat, box_lon, box_lat))
        hav = sin((box_lat-lat)/2)**2 + cos(lat)*cos(box_lat)*sin((box_lon-lon)/2)**2
        distances[(customer, cto)] = 2*6371008.8*asin(sqrt(min(1, max(0, hav))))
    return distances, quality


def collect_details(connection):
    with connection() as db:
        data, services, onu_by_port, mode, paths, locator_signals = snapshot(db)
        live_locations = mode == "live" and os.getenv("SOUL_RADIUS_LOCATIONS_SOURCE", "inventory") == "radius"
        geography = impact_distances(db, paths, services, locator_signals, live_locations=live_locations)
    distances, location_quality = (radius_impact_distances(paths, services, locator_signals, geography)
                                   if live_locations else (geography, "ok"))
    states, quality = subscriber_observations({row["pppoe_login"] for row in services})
    data["radius"] = quality
    data["localization_at"] = int(time())
    data["localization"], readings = evaluate(mode, quality, paths, services, states, locator_signals, data["localization_at"])
    if mode in ("live", "demo") and data["zabbix"]["state"] == "fresh" and data["diagnostic_rules_valid"]:
        impacts = summarize_impact(paths, services, readings, locator_signals,
                                   now=data["localization_at"], quality=quality, distances=distances)
        scopes = data["scope_assets"]
        for (_, pon), impact in impacts.items():
            impact["location_source"] = "radius" if live_locations else "inventory"
            impact["location_quality"] = location_quality
            if impact["kind"] == "pon_down":
                existing = {box["id"] for box in impact["ctos"]}
                for cto in data["ctos"]:
                    if cto["id"] not in existing and pon in scopes.get(cto["id"], ()):
                        impact["ctos"].append({"id": cto["id"], "status": "potential", "offline": 0,
                                               "online": 0, "unknown": 0, "located": 0, "max_distance_m": None})
        data["localization"] = merge_impact(data["localization"], impacts)
    observations = []
    for row in services:
        observed = states.get(row["pppoe_login"], {"state": "unavailable", "observed_at": None, "nas": None})
        observations.append({"customer_id": row["customer_id"], "pon_id": onu_by_port.get(row["ont_port_id"]), **observed})
    closures = list(pppoe_hypotheses(observations, data["generated_at"]))
    by_pon = {row["pon_id"]: row for row in closures if row["pon_id"] is not None}
    for diagnosis in data["diagnoses"]:
        corroboration = by_pon.get(diagnosis["pon_id"])
        if diagnosis["kind"] == "pon" and corroboration and abs(corroboration["at"] - diagnosis["at"]) <= WINDOW:
            diagnosis["evidence"].append(corroboration["evidence"][-1])
            diagnosis["at"] = max(diagnosis["at"], corroboration["at"])
    data["diagnoses"].extend(closures)
    priority = {"high": 0, "medium": 1, "low": 2}
    data["diagnoses"].sort(key=lambda row: (priority[row["confidence"]], -row["at"], row["id"]))
    data["sessions"] = [{key: row[key] for key in ("customer_id", "pon_id", "state")} for row in observations]
    data["scope_assets"] = {asset: sorted(ports) for asset, ports in data["scope_assets"].items()}
    data["scope_cables"] = {cable: sorted(ports) for cable, ports in data["scope_cables"].items()}
    return data, paths, readings, locator_signals


def collect(connection):
    return collect_details(connection)[0]
