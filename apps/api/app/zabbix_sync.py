from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

from psycopg import sql
from psycopg.types.json import Jsonb

from .zabbix_client import ZabbixError


@dataclass
class Snapshot:
    groups: list
    hosts: list
    items: list
    problems: list


def batches(values, size=75):
    for index in range(0, len(values), size):
        yield values[index:index + size]


def safe_numeric(raw):
    if raw is None or len(str(raw)) > 64:
        return None
    try:
        value = Decimal(str(raw))
    except InvalidOperation:
        return None
    return str(raw) if value.is_finite() else None


def host_availability(interfaces):
    # Prefer the main SNMP interface; other checks do not mask its failure.
    order = {"2": 0, "1": 1, "4": 2, "3": 3}
    primary = sorted((item for item in interfaces if str(item["main"]) == "1"),
                     key=lambda item: order.get(str(item["type"]), 4))
    known = str(primary[0]["available"]) if primary else "0"
    return {"1": "online", "2": "offline"}.get(known, "unavailable")


def collect(client, now, group_ids=None, *, require_scope=False):
    try:
        groups = client.call("hostgroup.get", {"output": ["groupid", "name"], **({"groupids": group_ids} if group_ids else {})})
        if require_scope and (not group_ids or {str(group["groupid"]) for group in groups} != set(group_ids)):
            raise ZabbixError("Escopo Zabbix não está integralmente visível; coleta anterior preservada.")
        hosts = client.call("host.get", {
            "output": ["hostid", "host", "name", "status"],
            "selectHostGroups" if client.version >= (6, 4) else "selectGroups": ["groupid"],
            "selectParentTemplates": ["name", "host"],
            "selectInterfaces": ["interfaceid", "type", "main", "available"],
            **({"groupids": group_ids} if group_ids else {}),
        })
        hosts = [{
            "id": host["hostid"], "code": host["host"], "name": host["name"],
            "monitored": str(host["status"]) == "0", "availability": host_availability(host["interfaces"]),
            "availability_at": now,
            "group_ids": [item["groupid"] for item in host.get("hostgroups", host.get("groups", []))],
            "templates": sorted({name for item in host["parentTemplates"] for name in (item.get("name"), item.get("host")) if name}),
        } for host in hosts]
        if require_scope and (not hosts or any(not set(host["group_ids"]).intersection(group_ids) for host in hosts)):
            raise ZabbixError("Hosts do grupo piloto indisponíveis ou fora do escopo; coleta anterior preservada.")
        ids = [host["id"] for host in hosts]
        allowed = set(ids)
        items, events = [], {}
        for batch in batches(ids):
            items.extend(client.call("item.get", {
                "hostids": batch,
                "output": ["itemid", "hostid", "key_", "name", "units", "lastclock", "lastvalue", "value_type", "state", "status"],
                "webitems": True,
            }))
            for problem in client.call("problem.get", {
                "hostids": batch, "source": 0, "object": 0, "recent": False,
                "output": ["eventid", "objectid", "name", "severity", "clock", "acknowledged", "r_eventid"],
            }):
                if str(problem.get("r_eventid", "0")) == "0":
                    events[problem["eventid"]] = problem
        by_trigger = defaultdict(list)
        for problem in events.values():
            by_trigger[problem["objectid"]].append(problem)
        problems = []
        for batch in batches(list(by_trigger)):
            for trigger in client.call("trigger.get", {
                "triggerids": batch, "output": ["triggerid"], "selectHosts": ["hostid"],
            }):
                for host_id in {host["hostid"] for host in trigger["hosts"]} & allowed:
                    for event in by_trigger[trigger["triggerid"]]:
                        problems.append({
                            "id": event["eventid"], "host_id": host_id, "name": event["name"],
                            "severity": int(event["severity"]), "opened_at": int(event["clock"]),
                            "acknowledged": str(event["acknowledged"]) == "1",
                        })
        return Snapshot([{"id": group["groupid"], "name": group["name"]} for group in groups], hosts, [{
            "id": item["itemid"], "host_id": item["hostid"], "key": item["key_"], "name": item["name"],
            "units": item.get("units", ""), "active": str(item["status"]) == "0", "supported": str(item["state"]) == "0",
            "sample_at": int(item["lastclock"]) or None,
            "value": safe_numeric(item.get("lastvalue")) if str(item["value_type"]) in ("0", "3") else None,
        } for item in items if item["hostid"] in allowed], problems)
    except (KeyError, TypeError, ValueError) as error:
        raise ZabbixError("O Zabbix retornou dados de coleta em formato inesperado.") from error


GROUP = dict(id="text", name="text")
HOST = dict(id="text", code="text", name="text", monitored="boolean", availability="text",
            availability_at="bigint", group_ids="text[]", templates="text[]")
ITEM = dict(id="text", host_id="text", key="text", name="text", units="text", active="boolean",
            supported="boolean", sample_at="bigint", value="text")
PROBLEM = dict(id="text", host_id="text", name="text", severity="integer", opened_at="bigint", acknowledged="boolean")


def insert_rows(db, table, fields, rows):
    if not rows:
        return
    columns = sql.SQL(", ").join(map(sql.Identifier, fields))
    types = sql.SQL(", ").join(sql.SQL("{} {}").format(sql.Identifier(name), sql.SQL(kind)) for name, kind in fields.items())
    db.execute(sql.SQL("INSERT INTO noc.{} ({}) SELECT {} FROM jsonb_to_recordset(%s) AS rows({})")
               .format(sql.Identifier(table), columns, columns, types), (Jsonb(rows),))


def save_snapshot(db, snapshot, mode, started_at, now):
    db.execute("SELECT pg_advisory_xact_lock(821004)")
    checkpoint = db.execute("SELECT last_success, mode, failure FROM noc.zabbix_sync").fetchone()
    if checkpoint["last_success"] is not None and checkpoint["last_success"] > now:
        return
    for table in ("zabbix_problem", "zabbix_item", "zabbix_host", "zabbix_group"):
        db.execute(sql.SQL("DELETE FROM noc.{}").format(sql.Identifier(table)))
    for table, fields, records in (
        ("zabbix_group", GROUP, snapshot.groups), ("zabbix_host", HOST, snapshot.hosts),
        ("zabbix_item", ITEM, snapshot.items), ("zabbix_problem", PROBLEM, snapshot.problems),
    ):
        for batch in batches(records, 4000):
            insert_rows(db, table, fields, batch)
    db.execute("UPDATE noc.zabbix_sync SET mode = %s, last_success = %s, last_attempt = %s, failure = NULL",
               (mode, now, started_at))
    return checkpoint
