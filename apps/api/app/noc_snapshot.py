import os
from collections import defaultdict
from time import time

from .monitoring import BINDINGS, all_rules, checkpoint, consistent_read
from .diagnostics import WINDOW, configured_signals, load_rules, optical_hypotheses, pppoe_hypotheses
from .radius import subscriber_observations
from .noc_locator import evaluate, locator_alarms, locator_paths, source_mode
from .zabbix_metrics import equipment_state, matching_templates, quality, scaled_value, series, vendor_name


TOPOLOGY = """
WITH RECURSIVE branch AS (
    SELECT p.id AS pon_id, p.id AS port_id, p.asset_id, NULL::bigint AS cto_id, NULL::bigint AS cable_id
    FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
    WHERE a.kind = 'olt' AND p.kind = 'pon'
    UNION
    SELECT b.pon_id, p.id, p.asset_id,
           CASE WHEN a.kind = 'cto' THEN a.id WHEN mount.kind = 'cto' THEN mount.id ELSE b.cto_id END,
           f.cable_id
    FROM branch b JOIN noc.optical_edge e ON e.upstream_port_id = b.port_id
    JOIN noc.port p ON p.id = e.downstream_port_id JOIN noc.asset a ON a.id = p.asset_id
    LEFT JOIN noc.fiber f ON f.id = e.fiber_id
    LEFT JOIN noc.asset mount ON mount.id = a.mount_id AND a.kind = 'splitter'
)
SELECT b.*, a.kind, a.mount_id, cto.code AS cto_code
FROM branch b JOIN noc.asset a ON a.id = b.asset_id
LEFT JOIN noc.asset cto ON cto.id = b.cto_id
"""


BACKBONE = """
SELECT l.id, l.code, l.capacity_bps, a.site_id AS site_a, z.site_id AS site_z,
       m.host_id, m.rx_key, m.tx_key, m.unit, m.max_age_seconds,
       EXISTS (SELECT FROM ({bindings}) b WHERE b.host_id = m.host_id AND b.asset_id IN (a.id, z.id)) AS bound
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
    values, states = [], []
    if sync["mode"] == "demo" and row["code"] == "BB-DEMO-100G" and not row["host_id"] and sync["last_success"]:
        values = [32_000_000_000, 18_000_000_000]
        states = ["fresh" if now - sync["last_success"] <= 180 else "stale"] * 2
    else:
        for key in ("rx_key", "tx_key"):
            item = items.get((row["host_id"], row[key])) if row["bound"] else None
            state = quality(item, now, row["max_age_seconds"])
            value = scaled_value("traffic_in", item["value"], {"traffic_unit": row["unit"]}) if state == "fresh" else None
            values.append(value)
            states.append(state if value is not None or state == "stale" else "unavailable")
    if "stale" in states:
        state = "stale"
    elif "unavailable" in states:
        state = "unavailable"
    else:
        state = "high" if max(values) >= row["capacity_bps"] * 0.8 else "online"
    return {**result, "rx_bps": values[0] if states[0] == "fresh" else None,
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
    olts = db.execute("SELECT id, code, site_id FROM noc.asset WHERE kind = 'olt' ORDER BY code").fetchall()
    asset_states = {asset: values[0] for asset, values in equipment.items()}
    for olt in olts:
        olt["state"] = asset_states.get(olt["id"], "unavailable")
    ports = db.execute(
        """SELECT p.id, p.asset_id AS olt_id, p.label FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
           WHERE a.kind = 'olt' AND p.kind = 'pon' ORDER BY a.code, p.label"""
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
            "last_success": sync["last_success"],
            "state": "unavailable" if not sync["last_success"] else
                     "stale" if sync["failure"] or now - sync["last_success"] > 180 else "fresh",
        },
        "alarms": [{**row, "asset_id": host_assets.get(row["host_id"])} for row in alarms],
        "backbone": [backbone_sample(row, link_items, now, sync) for row in links],
    }, services, onu_by_port, mode, paths, locator_signals


def collect_details(connection):
    with connection() as db:
        data, services, onu_by_port, mode, paths, locator_signals = snapshot(db)
    states, quality = subscriber_observations({row["pppoe_login"] for row in services})
    data["radius"] = quality
    data["localization_at"] = int(time())
    data["localization"], readings = evaluate(mode, quality, paths, services, states, locator_signals, data["localization_at"])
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
