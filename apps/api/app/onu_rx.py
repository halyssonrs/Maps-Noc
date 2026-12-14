"""Read explicitly mapped downstream ONU RX from the local Zabbix cache."""
from math import isfinite
from time import time

from .diagnostics import load_rules
from .monitoring import BINDINGS, checkpoint
from .topology import trace_steps
from .zabbix_metrics import quality


def rx_sample(item, sync, now, max_age, *, origin, pon_port_id=None):
    mode = sync["mode"]
    base = dict(quality="unavailable", mode=mode, origin=origin, pon_port_id=pon_port_id)
    if not item or (item["units"] or "").strip().casefold() != "dbm" or mode not in ("live", "demo"):
        return base
    state = quality(item, now, max_age)
    try:
        value = float(item["value"])
    except (TypeError, ValueError):
        return base
    if state == "unavailable" or not isfinite(value) or not -100 <= value <= 40:
        return base
    last = sync["last_success"]
    expires = min(item["sample_at"] + max_age, last + max_age) if last and last <= now + 60 else now
    return {**base, "quality": "fresh" if state == "fresh" and expires > now and not sync["failure"] else "stale",
            "expires_at": expires, "sample_at": item["sample_at"], "dbm": value,
            "host": item["host"], "item_key": item["key"]}


def read_onu_rx(db, port, asset, service):
    """An explicit ONU-port RX mapping takes precedence over diagnostic rules."""
    if not asset or asset["kind"] != "ont" or port["kind"] != "optical" or port["direction"] != "in":
        return None
    sync = checkpoint(db)
    origin, source_id, pon_port_id, reviewed_host = "onu", asset["id"], None, None
    unavailable = {"quality": "unavailable", "mode": sync["mode"], "origin": origin, "pon_port_id": None}
    if port["zabbix_metric_role"] == "rx_power" and port["zabbix_item_key"]:
        key, age = port["zabbix_item_key"], port["zabbix_max_age_seconds"]
        duplicate = db.execute(
            """SELECT 1 FROM noc.port WHERE asset_id=%s AND id<>%s
               AND zabbix_metric_role='rx_power' AND zabbix_item_key=%s LIMIT 1""",
            (source_id, port["id"], key),
        ).fetchone()
        if duplicate:
            return unavailable
    else:
        rules, valid = load_rules(sync["mode"])
        matches = [rule for rule in rules.optical if rule.onu == asset["code"]]
        if not valid or len(matches) != 1:
            return unavailable
        rule = matches[0]
        key, age = rule.key, rule.max_age
        if not rule.via_olt:
            # The rule is asset-level, not port-level. Require a single optical input.
            inputs = db.execute(
                "SELECT id FROM noc.port WHERE asset_id=%s AND kind='optical' AND direction='in' LIMIT 2",
                (asset["id"],),
            ).fetchall()
            if len(inputs) != 1 or inputs[0]["id"] != port["id"]:
                return unavailable
        else:
            if not service or key.count("{pon}") != 1 or key.count("{onu_id}") != 1:
                return unavailable
            registration = db.execute(
                """SELECT n.pon_port_id, n.onu_id, c.zabbix_host_id
                   FROM noc.service_correlation c JOIN noc.onu_registration n USING (onu_asset_id)
                   JOIN noc.access_service s ON s.id=c.service_id
                   WHERE c.onu_asset_id=%s AND c.service_id=%s AND s.ont_port_id=%s AND s.active""",
                (asset["id"], service["id"], port["id"]),
            ).fetchone()
            if not registration or not registration["zabbix_host_id"]:
                return unavailable
            steps = trace_steps(db, port["id"], include_locator_ids=True)
            pons = [step for step in steps if step["asset_kind"] == "olt" and step["port_kind"] == "pon"]
            if (len(pons) != 1 or not all(step["locator_active"] for step in steps)
                    or pons[0]["port_id"] != registration["pon_port_id"]):
                return unavailable
            pon = pons[0]
            source_id, pon_port_id = pon["asset_id"], pon["port_id"]
            origin, reviewed_host = "olt", registration["zabbix_host_id"]
            key = key.replace("{pon}", pon["port_label"]).replace("{onu_id}", str(registration["onu_id"]))
    hosts = db.execute(
        f"""SELECT h.id, h.name, h.monitored FROM ({BINDINGS}) b
            JOIN noc.zabbix_host h ON h.id=b.host_id WHERE b.asset_id=%s LIMIT 2""",
        (source_id,),
    ).fetchall()
    if len(hosts) != 1 or not hosts[0]["monitored"] or (reviewed_host is not None and hosts[0]["id"] != reviewed_host):
        return unavailable
    host = hosts[0]
    # Prevent a mode transition between checkpoint and cache queries from
    # presenting demo values as live (or live values as demo).
    if (sync["mode"] == "demo") != host["id"].startswith("demo:"):
        return unavailable
    # Do not hide duplicate keys by filtering on unit or enabled state first.
    rows = db.execute(
        """SELECT key, units, active, supported, sample_at, value FROM noc.zabbix_item
           WHERE host_id=%s AND key=%s LIMIT 2""",
        (host["id"], key),
    ).fetchall()
    return rx_sample({**rows[0], "host": host["name"]} if len(rows) == 1 else None, sync, int(time()), age,
                     origin=origin, pon_port_id=pon_port_id)
