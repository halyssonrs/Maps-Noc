"""Review bounded monitoring suggestions against the existing read-only cache."""
from collections import Counter, defaultdict
from hashlib import sha256
import json
import os
from math import isfinite
import re
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg import Connection, errors
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .db import database
from .diagnostics import Optical, load_rules
from .monitoring import SOURCE, all_rules, checkpoint, consistent_read
from .radius import subscriber_observations
from .topology import lock_topology, trace_steps
from .zabbix_metrics import matching_templates, quality, scaled_value, target_for, vendor_name

router = APIRouter(prefix="/api/v1/monitoring/assistant", tags=["Assistente Zabbix"])
Database = Annotated[Connection, Depends(database, scope="function")]
Key = Annotated[int, Field(gt=0, le=2**63 - 1)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
KINDS = ("olt", "switch", "router", "ont")
MAX_ACTIONS = 512
RADIUS_LIMIT = 50
IF_OPER = re.compile(r"net\.if\.status\[ifOperStatus\.[1-9][0-9]*\]", re.ASCII)
RX_DIRECT = frozenset(("onu.rx", "onu.rx.power", "gpon.onu.rx_power"))
RX_NAMES = frozenset(("onu rx power", "onu rx optical power", "onu received optical power", "potência rx da onu"))
VIA_PATTERN = "onu.rx[{pon},{onu_id}]"


class Scope(BaseModel):
    model_config = ConfigDict(extra="forbid")
    site_id: Key
    after: Annotated[int, Field(ge=0, le=2**63 - 1)] = 0
    limit: Annotated[int, Field(ge=1, le=25)] = 10
    q: Text = ""


class Preview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: Scope
    check_radius: bool = False


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: Scope
    stamp: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    selected: Annotated[list[Annotated[str, StringConstraints(pattern=r"^(host|port):[1-9][0-9]{0,18}$")]], Field(min_length=1, max_length=MAX_ACTIONS)]
    confirmed: Literal[True]


def identity(value):
    return (value or "").strip().lower()


def number(item):
    try:
        value = float(item["value"])
    except (ValueError, TypeError):
        return None
    return value if isfinite(value) else None


def recent(item, now, age=300):
    return quality(item, now, age) == "fresh" and now - age <= item["sample_at"] <= now


def model_evidence(asset, host):
    vendor, model = identity(asset["vendor"]), identity(asset["model"])
    if not vendor or not model:
        return False
    # Tokens, not substring matches such as X2 in X20 or S6730 in S6730S.
    return any(all(re.search(r"(?<![a-z0-9])" + re.escape(text) + r"(?![a-z0-9])", identity(t))
                   for text in {vendor, model}) for t in host["templates"])


def match_host(asset, hosts, owners, local_bindings, remote_bindings):
    linked = local_bindings[asset["id"]]
    if len(linked) > 1:
        return None, "vinculos_multiplos"
    if linked:
        if remote_bindings.get(linked[0]) != asset["id"]:
            return None, "vinculos_multiplos"
        host = next((h for h in hosts if h["id"] == linked[0] and h["monitored"]), None)
        return host, "preservado" if host else "vinculo_sem_cache"
    codes = {identity(asset["code"]), identity(asset["serial_number"])} - {""}
    label = identity(asset["name"])
    candidates = []
    for host in hosts:
        if not host["monitored"]:
            continue
        names = {identity(host["code"]), identity(host["name"])} - {""}
        if not (names & codes or label and label in names and model_evidence(asset, host)):
            continue
        claimed = set().union(*(owners.get(name, set()) for name in names))
        candidates.append((host, bool(claimed - {asset["id"]} or remote_bindings.get(host["id"]))))
    if len(candidates) != 1 or candidates[0][1]:
        return None, "ambiguo" if candidates else "sem_correspondencia"
    return candidates[0][0], "sugerido"


def current_pon_items(asset, port, host, items, mappings, now):
    _, rules = matching_templates(host, [m for m in mappings if m["metric"] == "pon_state"],
                                  vendor_name(asset["vendor"]))
    if any(rule["item_key"].count("{target}") != 1 for rule in rules):
        return "regra_pon_ambigua", None
    matches = [(item, rule) for rule in rules for item in items
               if target_for(item["key"], rule["item_key"]) == port["label"]]
    if len(matches) != 1:
        return ("regra_pon_ambigua", None) if matches else (("regra_pon_sem_amostra", None) if rules else (None, None))
    item, rule = matches[0]
    try:
        if recent(item, now, rule["max_age_seconds"]) and scaled_value("pon_state", item["value"], rule):
            return "regra_pon_confirmada", item
    except (ArithmeticError, TypeError, ValueError):
        pass
    return "regra_pon_sem_amostra", item


def port_candidates(asset, port, ports, host, items, mappings, now):
    if port["zabbix_item_key"] or port["zabbix_metric_role"]:
        return "preservado", None, None
    if port["kind"] == "pon" and asset["kind"] == "olt":
        existing, item = current_pon_items(asset, port, host, items, mappings, now)
        if existing:
            return existing, item, None
    if port["kind"] not in ("pon", "optical", "ethernet") or port["editor_fiber_id"] is not None:
        return "fora_do_escopo", None, None
    role = "interface_state"
    if asset["kind"] == "ont" and port["kind"] == "optical" and port["direction"] == "in":
        if sum(p["kind"] == "optical" and p["direction"] == "in" for p in ports) != 1:
            return "ambiguo", None, None
        role = "rx_power"
        matching = [item for item in items if item["key"] in RX_DIRECT and identity(item["name"]) in RX_NAMES]
    else:
        # Recognized IF-MIB item structure plus an exact interface label.
        name = f"interface {identity(port['label'])}: operational status"
        matching = [item for item in items if IF_OPER.fullmatch(item["key"]) and identity(item["name"]) == name]
    if not matching:
        return "sem_item_compativel", None, None
    if len(matching) != 1:
        return "ambiguo", None, None
    item = matching[0]
    if (sum(row["key"] == item["key"] for row in items) != 1
        or sum(identity(p["label"]) == identity(port["label"]) for p in ports) != 1
        or any(p["zabbix_item_key"] == item["key"] for p in ports)):
        return "ambiguo", None, None
    value, units = number(item), identity(item["units"])
    if not recent(item, now) or value is None:
        return "sem_amostra_recente", item, None
    if ((role == "rx_power" and (units != "dbm" or not -100 <= value <= 40))
        or (role == "interface_state" and (units != "" or value not in (1, 2)))):
        return "unidade_ou_estado_incompativel", item, None
    return "sugerido", item, role


ASSETS = """
 SELECT a.id, a.code, a.name, a.kind, a.vendor, a.model, a.serial_number
 FROM noc.asset a
 WHERE a.deleted_at IS NULL AND a.kind = ANY(%(kinds)s) AND a.id > %(after)s
   AND (a.site_id = %(site_id)s OR (a.kind='ont' AND EXISTS (
      SELECT FROM noc.onu_registration r JOIN noc.port p ON p.id=r.pon_port_id AND p.kind='pon'
      JOIN noc.asset olt ON olt.id=p.asset_id AND olt.kind='olt' AND olt.deleted_at IS NULL
      WHERE r.onu_asset_id=a.id AND olt.site_id=%(site_id)s)))
   AND strpos(lower(a.code || ' ' || COALESCE(a.name,'') || ' ' || COALESCE(a.model,'')), lower(%(q)s)) > 0
 ORDER BY a.id LIMIT %(take)s
"""
PORTS = """SELECT id, asset_id, label, kind, direction, editor_fiber_id, revision, min_rx_dbm,
                  zabbix_metric_role, zabbix_item_key FROM noc.port WHERE asset_id=ANY(%s) ORDER BY asset_id, id"""
BINDINGS_SQL = f"""SELECT external_key AS host_id, asset_id FROM noc.external_reference
                    WHERE source_id={SOURCE} AND object_kind='host'"""
CORRELATIONS = """
 SELECT n.onu_asset_id, n.pon_port_id, n.onu_id, n.serial, p.label AS pon_label,
        p.asset_id AS olt_id, c.zabbix_host_id, c.cto_asset_id, s.ont_port_id,
        s.pppoe_login
 FROM noc.service_correlation c JOIN noc.onu_registration n USING(onu_asset_id)
 JOIN noc.access_service s ON s.id=c.service_id AND s.active
 JOIN noc.port p ON p.id=n.pon_port_id AND p.kind='pon'
 JOIN noc.asset olt ON olt.id=p.asset_id AND olt.kind='olt' AND olt.deleted_at IS NULL
 JOIN noc.asset onu ON onu.id=n.onu_asset_id AND onu.kind='ont' AND onu.deleted_at IS NULL
 JOIN noc.asset box ON box.id=c.cto_asset_id AND box.kind='cto' AND box.deleted_at IS NULL
 JOIN noc.port input ON input.id=s.ont_port_id AND input.asset_id=onu.id AND input.kind='optical' AND input.direction='in'
 WHERE (n.onu_asset_id=ANY(%(ids)s) OR p.asset_id=ANY(%(ids)s))
   AND upper(btrim(COALESCE(onu.serial_number,'')))=upper(btrim(n.serial)) AND btrim(n.serial)<>''
 ORDER BY n.onu_asset_id,s.id LIMIT %(take)s
"""


def local_scope(db, scope):
    if not db.execute("SELECT id FROM noc.site WHERE id=%s AND deleted_at IS NULL", (scope.site_id,)).fetchone():
        raise HTTPException(404, "POP disponível não encontrado.")
    return db.execute(ASSETS, {**scope.model_dump(), "kinds": list(KINDS), "take": scope.limit + 1}).fetchall()


def review_mode(sync, now):
    mode = sync.get("mode")
    last = sync.get("last_success")
    if mode not in ("live", "demo") or not last or sync.get("failure") or not now - 180 < last <= now:
        return "indisponivel"
    return mode


def covered_path(db, row):
    path = trace_steps(db, row["ont_port_id"], include_locator_ids=True)
    pons = [p["port_id"] for p in path if p["port_kind"] == "pon" and p["asset_kind"] == "olt"]
    ctos = {p["asset_id"] for p in path if p["asset_kind"] == "cto"} | {p["mounted_cto_id"] for p in path if p["mounted_cto_id"]}
    if (pons != [row["pon_port_id"]] or ctos != {row["cto_asset_id"]}
        or len({p["port_id"] for p in path}) != len(path) or not all(p["locator_active"] for p in path)):
        return False
    blocked = db.execute(
        """SELECT 1 FROM noc.fiber WHERE id=ANY(%s) AND inventory_state IN ('reserved','maintenance') LIMIT 1""",
        ([node["fiber_id"] for node in path if node["fiber_id"] is not None],),
    ).fetchone()
    ambiguous = db.execute("""SELECT 1 FROM noc.optical_edge WHERE downstream_port_id=ANY(%s)
                             GROUP BY downstream_port_id HAVING count(*)>1 LIMIT 1""",
                           ([node["port_id"] for node in path],)).fetchone()
    return not blocked and not ambiguous


def optical_draft(db, asset, ports, correlations, bound, items, rules, now):
    # Only export when topology, registration, adopted OLT host and threshold
    # already agree. Never make up ONU numbering, alarm mappings or thresholds.
    if asset["kind"] != "ont" or any(rule.onu == asset["code"] for rule in rules.optical):
        return None
    if not correlations:
        return None
    scopes = {(r["olt_id"], r["pon_port_id"], r["pon_label"], r["onu_id"], r["cto_asset_id"],
               r["ont_port_id"], r["zabbix_host_id"]) for r in correlations}
    if len(scopes) != 1:
        return None
    olt, _, pon, onu, _, pid, host_id = next(iter(scopes))
    if not host_id or bound[olt] != [host_id] or any(c in pon for c in "{},[]"):
        return None
    port = next((p for p in ports if p["id"] == pid), None)
    if not port or port["min_rx_dbm"] is None or port["zabbix_item_key"]:
        return None
    key = VIA_PATTERN.replace("{pon}", pon).replace("{onu_id}", str(onu))
    candidates = [item for item in items[host_id] if item["key"] == key]
    if len(candidates) != 1:
        return None
    item = candidates[0]
    value = number(item)
    if (identity(item["units"]) != "dbm" or value is None or not -100 <= value <= 40
        or not recent(item, now) or not covered_path(db, correlations[0])):
        return None
    try:
        return Optical(onu=asset["code"], key=VIA_PATTERN, minimum_dbm=float(port["min_rx_dbm"]), via_olt=True).model_dump()
    except ValueError:
        return None


def netbox_states(db, kind, local_kind, ids):
    objects = defaultdict(list)
    for row in db.execute("""SELECT local_id, last_action FROM noc.netbox_object
          WHERE object_type=%s AND local_kind=%s AND local_id=ANY(%s)""", (kind, local_kind, ids)).fetchall() if ids else []:
        objects[row["local_id"]].append(row["last_action"])
    return {key: "conflito" if len(rows) != 1 or rows[0] == "conflict" else "vinculado" for key, rows in objects.items()}


def audit_evidence(db, ids, check_radius):
    local = defaultdict(list)
    rows = db.execute(CORRELATIONS, {"ids": ids, "take": 501}).fetchall() if ids else []
    truncated = len(rows) > 500
    for row in rows[:500]:
        local[row["onu_asset_id"]].append(row)
        local[row["olt_id"]].append(row)
    netbox = netbox_states(db, "device", "asset", ids)
    names = sorted({r["pppoe_login"] for r in rows[:500] if r["pppoe_login"]})
    limited = set(names[:RADIUS_LIMIT]) if check_radius else set()
    estimates, radius_state = subscriber_observations(sorted(limited)) if limited else ({}, "nao_consultado")
    # Keep PPPoE identifiers and accounting payloads internal.
    return local, netbox, limited, estimates, radius_state, truncated or len(names) > RADIUS_LIMIT


def build_review(db, scope, check_radius=False):
    now = int(time())
    sync = checkpoint(db) or {}
    mode = review_mode(sync, now)
    selection = local_scope(db, scope)
    page, next_id = selection[:scope.limit], selection[scope.limit - 1]["id"] if len(selection) > scope.limit else None
    ids = [row["id"] for row in page]
    links, netbox, queried, observations, accounting_state, truncated = audit_evidence(db, ids, check_radius)
    aliases = sorted({identity(a[k]) for a in page for k in ("code", "name", "serial_number")} - {""})
    bindings = defaultdict(list)
    remote = {}
    # Includes dormant/missing hosts so a new link never overwrites old intent.
    for row in db.execute(BINDINGS_SQL + " ORDER BY external_key").fetchall() if ids else []:
        bindings[row["asset_id"]].append(row["host_id"])
        remote[row["host_id"]] = row["asset_id"]
    host_ids = sorted({h for a in page for h in bindings[a["id"]]} |
                      {r["zabbix_host_id"] for rows in links.values() for r in rows if r["zabbix_host_id"]})
    hosts = db.execute("""SELECT id,code,name,monitored,templates FROM noc.zabbix_host
                         WHERE (id=ANY(%s) OR lower(btrim(code))=ANY(%s) OR lower(btrim(name))=ANY(%s))
                           AND (id LIKE 'demo:%%')=(%s='demo') ORDER BY id""",
                       (host_ids, aliases, aliases, mode)).fetchall() if mode in ("live", "demo") and ids else []
    aliases = sorted({identity(h[k]) for h in hosts for k in ("code", "name")} - {""})
    owners = defaultdict(set)
    for row in db.execute("""SELECT id, code, name, serial_number FROM noc.asset
          WHERE lower(btrim(code))=ANY(%s) OR lower(btrim(name))=ANY(%s) OR lower(btrim(serial_number))=ANY(%s)""",
                          (aliases, aliases, aliases)).fetchall() if aliases else []:
        for k in ("code", "name", "serial_number"):
            if name := identity(row[k]):
                owners[name].add(row["id"])
    by_port, by_host = defaultdict(list), defaultdict(list)
    ports = db.execute(PORTS, (ids,)).fetchall() if ids else []
    for port in ports:
        by_port[port["asset_id"]].append(port)
    nb_ports = netbox_states(db, "interface", "port", [p["id"] for p in ports])
    mappings = all_rules(db) if hosts else []
    rules, rules_valid = load_rules(mode)
    exact = set(RX_DIRECT)
    for rows in links.values():
        for r in rows:
            exact.add(VIA_PATTERN.replace("{pon}", r["pon_label"]).replace("{onu_id}", str(r["onu_id"])))
    escape = lambda s: s.replace(chr(92), chr(92) * 2).replace("%", chr(92) + "%").replace("_", chr(92) + "_")
    patterns = ["net.if.status[ifOperStatus.%"] + [
        escape(m["item_key"]).replace("{target}", "%") for m in mappings if m["metric"] == "pon_state"]
    item_rows = db.execute("""SELECT id,host_id,key,name,units,active,supported,sample_at,value FROM noc.zabbix_item
                         WHERE host_id=ANY(%s) AND (key=ANY(%s) OR key LIKE ANY(%s)) ORDER BY host_id,id LIMIT 10001""",
                          ([h["id"] for h in hosts], sorted(exact), patterns)).fetchall() if hosts else []
    item_overflow = len(item_rows) > 10000
    for item in item_rows if not item_overflow else []:
        by_host[item["host_id"]].append(item)
    output, actions, draft = [], [], []
    for asset in page:
        key = asset["id"]
        host, state = match_host(asset, hosts, owners, bindings, remote)
        if mode == "indisponivel":
            state = "cache_indisponivel"
        attached = links[key]
        netbox_status = netbox.get(key, "ausente")
        expected_local = [host["id"]] if host and state == "sugerido" and asset["kind"] == "olt" else bindings[key]
        disagreements = sum(
            bool(r["zabbix_host_id"] and (expected_local if r["olt_id"] == key else bindings[r["olt_id"]]) != [r["zabbix_host_id"]])
            for r in attached
        )
        can_write = netbox_status != "conflito" and (asset["kind"] != "olt" or disagreements == 0)
        if host and state == "sugerido" and not can_write:
            state = "revisao_cruzada"
        if host and state == "sugerido":
            actions.append({"id": f"host:{key}", "kind": "host", "asset_id": key, "host_id": host["id"],
                            "name": f"Vincular {host['name']} a {asset['code']}"})
        record = {"asset_id": key, "code": asset["code"], "name": asset["name"], "kind": asset["kind"],
                  "vendor": asset["vendor"], "model": asset["model"],
                  "host": {"id": host["id"], "name": host["name"], "templates": host["templates"]} if host else None,
                  "status": state, "ports": []}
        if host and not item_overflow:
            for port in by_port[key]:
                status, item, role = port_candidates(asset, port, by_port[key], host, by_host[host["id"]], mappings, now)
                if status == "fora_do_escopo":
                    continue
                port_netbox = nb_ports.get(port["id"], "ausente")
                port_clear = can_write and port_netbox != "conflito"
                dto = {"id": port["id"], "label": port["label"], "kind": port["kind"],
                       "status": "revisao_cruzada" if role and not port_clear else status, "netbox": port_netbox,
                       "key": item["key"] if item else port["zabbix_item_key"], "unit": item["units"] if item else None}
                record["ports"].append(dto)
                if role and port_clear:
                    actions.append({"id": f"port:{port['id']}", "kind": "port", "asset_id": key,
                                    "host_id": host["id"], "port_id": port["id"], "revision": port["revision"],
                                    "key": item["key"], "item_id": item["id"], "role": role,
                                    "requires": f"host:{key}" if state == "sugerido" else None,
                                    "name": (f"Mapear {port['label']} de {asset['code']} · {item['key']}"
                                             + (" (estado IF-MIB da interface, não alarme PON)" if port["kind"] == "pon" else ""))})
        associated_names = {r["pppoe_login"] for r in attached if r["pppoe_login"]}
        measured = Counter(observations[n]["state"] for n in associated_names & queried if n in observations)
        reviewed_hosts = {r["zabbix_host_id"] for r in attached if r["zabbix_host_id"]}
        # A service's Zabbix ID is the reviewed OLT, not the ONU's own host.
        record["netbox"] = netbox_status
        record["correlation"] = {"rows": len(attached), "reviewed_host_count": len(reviewed_hosts),
                                 "host_disagreements": disagreements,
                                 "queried": len(associated_names & queried), "observed": sum(measured.values())}
        if rules_valid and mode == "live" and not item_overflow and can_write and not disagreements:
            rule = optical_draft(db, asset, by_port[key], attached, bindings, by_host, rules, now)
            if rule and not any(a["asset_id"] == key and a.get("role") == "rx_power" for a in actions):
                draft.append(rule)
        output.append(record)
    too_many = item_overflow or len(actions) > MAX_ACTIONS
    if too_many:
        actions = []
    if mode != "live":
        actions = []
    identity_proof = [{"asset_id": r["asset_id"], "host": r["host"], "status": r["status"],
                       "netbox": r["netbox"], "conflicts": r["correlation"]["host_disagreements"]} for r in output]
    stamp = sha256(json.dumps({"scope": scope.model_dump(), "mode": mode, "actions": actions, "proof": identity_proof, "physical": page},
                              ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()
    return {"mode": mode, "next": next_id, "rows": output, "actions": actions, "stamp": stamp, "too_many": too_many,
            "radius": {"state": accounting_state, "mode": os.getenv("SOUL_RADIUS_SOURCE", "disabled"),
                       "queried": len(queried), "truncated": truncated},
            "optical_draft": {"optical": draft} if draft else None, "rules_valid": rules_valid}


@router.post("/preview")
def assistant_preview(data: Preview, db: Database):
    consistent_read(db)
    return build_review(db, data.scope, data.check_radius)


@router.post("/apply")
def assistant_apply(data: Confirm, db: Database, request: Request):
    try:
        db.execute("SET LOCAL lock_timeout = '5s'")
        db.execute("SELECT set_config('soul.inventory_actor', %s, true)",
                   (str(request.state.account.get("id", "")),))
        lock_topology(db)
        db.execute("SELECT pg_advisory_xact_lock(821004)")
        # Match manual port revision checks and serialize against asset edits.
        rows = local_scope(db, data.scope)[:data.scope.limit]
        ids = [r["id"] for r in rows]
        db.execute("SELECT id FROM noc.asset WHERE id=ANY(%s) ORDER BY id FOR UPDATE", (ids,)).fetchall()
        review = build_review(db, data.scope)
        if review["mode"] != "live" or data.stamp != review["stamp"]:
            raise HTTPException(409, "O inventário ou as evidências mudaram. Gere uma nova prévia.")
        eligible = {a["id"]: a for a in review["actions"]}
        selected = set(data.selected)
        if selected - eligible.keys() or len(selected) != len(data.selected):
            raise HTTPException(422, "Selecione apenas sugestões válidas da prévia.")
        chosen = [a for a in review["actions"] if a["id"] in selected]
        if any(a.get("requires") and a["requires"] not in selected for a in chosen):
            raise HTTPException(422, "O item precisa do vínculo do host correspondente no mesmo lote.")
        for action in chosen:
            if action["kind"] == "host":
                db.execute(f"""INSERT INTO noc.external_reference (source_id,object_kind,external_key,asset_id)
                             VALUES ({SOURCE},'host',%s,%s)""", (action["host_id"], action["asset_id"]))
        for a in chosen:
            if a["kind"] != "port":
                continue
            row = db.execute("""
                UPDATE noc.port SET zabbix_item_key=%s,zabbix_metric_role=%s
                WHERE id=%s AND revision=%s AND zabbix_item_key IS NULL AND zabbix_metric_role IS NULL
                RETURNING id""", (a["key"], a["role"], a["port_id"], a["revision"])).fetchone()
            if not row:
                raise HTTPException(409, "Uma porta foi editada. Gere uma nova prévia.")
            db.execute("""
                INSERT INTO noc.port_history (port_id,actor_id,action,field,old_value,new_value,note)
                VALUES (%s,NULLIF(current_setting('soul.inventory_actor',true),'')::bigint,'update',
                        'zabbix_item_key','null'::jsonb,%s,'Assistente Zabbix: revisão explícita.'),
                       (%s,NULLIF(current_setting('soul.inventory_actor',true),'')::bigint,'update',
                        'zabbix_metric_role','null'::jsonb,%s,'Assistente Zabbix: revisão explícita.')""",
                       (a["port_id"], Jsonb(a["key"]), a["port_id"], Jsonb(a["role"])))
    except (errors.LockNotAvailable, errors.DeadlockDetected, errors.UniqueViolation, errors.SerializationFailure):
        raise HTTPException(409, "Há uma operação concorrente. Gere uma nova prévia.") from None
    return {"hosts": sum(a["kind"] == "host" for a in chosen), "ports": sum(a["kind"] == "port" for a in chosen)}
