from fnmatch import fnmatchcase
from decimal import Decimal, InvalidOperation
from math import isfinite

from .zabbix_demo import VENDORS

TRAFFIC_MULTIPLIERS = {"bps": 1, "Bps": 8, "Kbps": 1_000, "Mbps": 1_000_000, "Gbps": 1_000_000_000}
HOST_FRESHNESS_SECONDS = 180


def vendor_name(value):
    return next((vendor for vendor in VENDORS if vendor.casefold() == (value or "").strip().casefold()), None)


def matching_templates(host, rules, vendor=None):
    candidates = [rule for rule in rules if any(
        template.casefold() == rule["template"].casefold() or fnmatchcase(template.casefold(), rule["template"].casefold())
        for template in host["templates"]
    )]
    if not vendor:
        found = {rule["vendor"] for rule in candidates}
        vendor = next(iter(found)) if len(found) == 1 else None
    return vendor, [rule for rule in candidates if rule["vendor"] == vendor]


def target_for(key, pattern):
    if "{target}" not in pattern:
        return "Total" if key == pattern else None
    prefix, suffix = pattern.split("{target}")
    if not key.startswith(prefix) or not key.endswith(suffix) or len(key) <= len(prefix) + len(suffix):
        return None
    return key[len(prefix):len(key) - len(suffix) if suffix else None].strip().strip('"') or None


def quality(item, now, age):
    if not item or not item["active"] or not item["supported"] or item["value"] is None:
        return "unavailable"
    sample_at = item["sample_at"]
    if not sample_at or sample_at > now + 60:
        return "unavailable"
    return "stale" if now - sample_at > age else "fresh"


def scaled_value(metric, raw, rule):
    if metric in ("availability", "pon_state"):
        number = Decimal(raw)
        if number == Decimal(rule["online_value"]):
            return "online"
        if number == Decimal(rule["offline_value"]):
            return "offline"
        return None
    number = float(raw)
    if metric in ("traffic_in", "traffic_out"):
        number *= TRAFFIC_MULTIPLIERS[rule["traffic_unit"]]
        return number if isfinite(number) and number >= 0 else None
    return int(number) if isfinite(number) and 0 <= number <= 2**53 - 1 and number.is_integer() else None


def valid_state_values(online, offline):
    try:
        values = [Decimal(online or ""), Decimal(offline or "")]
    except InvalidOperation:
        return False
    return all(value.is_finite() for value in values) and values[0] != values[1]


def series(items, rules, now):
    results = {}
    for rule in rules:
        metric = rule["metric"]
        if metric == "availability":
            continue
        for item in items:
            target = target_for(item["key"], rule["item_key"])
            if target is None:
                continue
            state = quality(item, now, rule["max_age_seconds"])
            value = scaled_value(metric, item["value"], rule) if state != "unavailable" else None
            if value is None:
                state = "unavailable"
            row = {"metric": metric, "target": target, "value": value, "quality": state,
                   "sample_at": item["sample_at"], "item_key": item["key"]}
            rank = ({"fresh": 2, "stale": 1, "unavailable": 0}[state], item["sample_at"] or 0, -rule["id"])
            key = (metric, target)
            if key not in results or rank > results[key][0]:
                results[key] = (rank, row)
    return [results[key][1] for key in sorted(results)]


def equipment_state(host, items, rules, now):
    if not host or not host["monitored"]:
        return ("unavailable", None)
    available_rules = [rule for rule in rules if rule["metric"] == "availability"]
    if available_rules:
        by_key = {item["key"]: item for item in items}
        # Prefer an exact template selector when a host also matches a wildcard.
        rule = min(available_rules, key=lambda rule: (any(char in rule["template"] for char in "*?["), rule["id"]))
        item = by_key.get(rule["item_key"])
        state = quality(item, now, rule["max_age_seconds"])
        if state == "unavailable":
            return ("unavailable", None)
        value = scaled_value("availability", item["value"], rule)
        return ((("stale" if state == "stale" else value) if value else "unavailable"), item["sample_at"])
    observed = host["availability_at"]
    state = host["availability"]
    if state != "unavailable" and now - observed > HOST_FRESHNESS_SECONDS:
        state = "stale"
    return (state, observed if state != "unavailable" else None)
