"""Read per-interface states from the local Zabbix cache, never from cabling."""
from collections import Counter, defaultdict
from decimal import InvalidOperation
from hashlib import sha256
import json

from .zabbix_metrics import matching_templates, quality, scaled_value, target_for, vendor_name

ACTIVE_KINDS = ("olt", "switch", "router", "ont", "server", "equipment")
SYNC_MAX_AGE = 180


def cache_keys(ports, rules, *, traffic=False):
    """Restrict the batch to exact interface items or PON state patterns."""
    exact = {p["zabbix_item_key"] for p in ports
             if p["zabbix_metric_role"] == "interface_state" and p["zabbix_item_key"]}
    if traffic:
        exact.update(p.get(key) for p in ports for key in ("zabbix_rx_key","zabbix_tx_key") if p.get(key))
    def escape(value):
        return value.replace(chr(92), chr(92) * 2).replace("%", chr(92) + "%").replace("_", chr(92) + "_")
    patterns = {escape(rule["item_key"]).replace("{target}", "%") for rule in rules
                if rule["metric"] in (("pon_state","traffic_in","traffic_out") if traffic else ("pon_state",)) and rule["item_key"].count("{target}") == 1}
    return sorted(exact), sorted(patterns)


def compute_port_states(ports, hosts, items, rules, sync, now, *, include_identity=False):
    """Return only unambiguous, fresh observations, with an expiration deadline.

    Host reachability, power, traffic, inventory occupancy and passive optical
    terminations are deliberately not evidence of interface operational state.
    """
    last = sync["last_success"]
    mode = sync["mode"]
    result = {"mode": mode, "generated_at": now, "ports": []}
    if mode not in ("live", "demo") or not last or sync["failure"] or not now - SYNC_MAX_AGE < last <= now + 60:
        return result

    by_asset = defaultdict(list)
    by_host = defaultdict(list)
    for host in hosts:
        by_asset[host["asset_id"]].append(host)
    for item in items:
        by_host[item["host_id"]].append(item)
    exact_keys = Counter((p["asset_id"], p["zabbix_item_key"]) for p in ports
                         if p["zabbix_metric_role"] == "interface_state" and p["zabbix_item_key"])
    for port in ports:
        if port["asset_kind"] not in ACTIVE_KINDS or port["editor_fiber_id"] is not None:
            continue
        bound = by_asset[port["asset_id"]]
        if len(bound) != 1 or not bound[0]["monitored"]:
            continue
        host = bound[0]
        readings = by_host[host["id"]]
        candidates = []
        if port["zabbix_metric_role"] == "interface_state":
            key = port["zabbix_item_key"]
            if not key or exact_keys[(port["asset_id"], key)] != 1:
                continue
            # Explicitly reviewed IF-MIB ifOperStatus convention, not ICMP.
            rule = {"online_value": "1", "offline_value": "2", "max_age_seconds": port["zabbix_max_age_seconds"]}
            candidates = [(item, rule) for item in readings if item["key"] == key]
        elif port["asset_kind"] == "olt" and port["kind"] == "pon":
            matched = matching_templates(host, rules, vendor_name(port["vendor"]))[1]
            candidates = [(item, rule) for rule in matched if rule["metric"] == "pon_state"
                          for item in readings if target_for(item["key"], rule["item_key"]) == port["label"]]
        # Overlapping rules or duplicate keys require operator review.
        if len(candidates) != 1:
            continue
        item, rule = candidates[0]
        age = rule["max_age_seconds"]
        if quality(item, now, age) != "fresh":
            continue
        try:
            state = scaled_value("pon_state", item["value"], rule)
        except (InvalidOperation, ValueError, TypeError):
            continue
        expires = min(now + SYNC_MAX_AGE, last + SYNC_MAX_AGE, item["sample_at"] + age)
        if state in ("online", "offline") and expires > now:
            reading = {"port_id": port["id"], "state": state, "sample_at": item["sample_at"],
                       "valid_for_seconds": expires - now}
            if include_identity:
                # Internal fingerprint preventing continuity across remappings.
                identity = [host["id"], item["key"], str(rule["online_value"]),
                            str(rule["offline_value"]), age]
                reading["identity"] = sha256(json.dumps(identity).encode()).hexdigest()
            result["ports"].append(reading)
    return result
