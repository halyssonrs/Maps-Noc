from collections import defaultdict
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from psycopg import Connection
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .db import database
from .port_states import ACTIVE_KINDS, cache_keys, compute_port_states
from .port_traffic import compute_port_traffic
from .zabbix_metrics import equipment_state, matching_templates, series, valid_state_values, vendor_name


router = APIRouter(prefix="/api/v1/monitoring", tags=["Zabbix"])
Database = Annotated[Connection, Depends(database, scope="function")]
Vendor = Literal["Huawei", "Parks", "ZTE", "Intelbras"]
Metric = Literal["availability", "traffic_in", "traffic_out", "pon_state", "onu_online", "onu_offline"]
Key = Annotated[int, Field(gt=0)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=255, min_length=1)]


class Mapping(BaseModel):
    model_config = ConfigDict(extra="forbid")
    vendor: Vendor
    template: Text
    metric: Metric
    item_key: Text
    max_age_seconds: Annotated[int, Field(ge=30, le=86400)] = 300
    traffic_unit: Literal["bps", "Bps", "Kbps", "Mbps", "Gbps"] | None = None
    online_value: Text | None = None
    offline_value: Text | None = None

    @model_validator(mode="after")
    def validate_mapping(self):
        target_count = self.item_key.count("{target}")
        if target_count > 1 or (self.metric == "availability" and target_count):
            raise ValueError("Use no máximo um {target}. A disponibilidade requer a chave exata do item.")
        if self.metric in ("traffic_in", "traffic_out", "pon_state") and target_count != 1:
            raise ValueError("Use {target} na posição do nome da interface ou da porta.")
        if (self.metric.startswith("traffic_")) != (self.traffic_unit is not None):
            raise ValueError("Escolha a unidade original para itens de tráfego.")
        state_metric = self.metric in ("availability", "pon_state")
        if state_metric and not valid_state_values(self.online_value, self.offline_value):
            raise ValueError("Informe valores numéricos online e offline distintos para o item.")
        if not state_metric and (self.online_value is not None or self.offline_value is not None):
            raise ValueError("Valores de estado cabem somente em disponibilidade e porta PON.")
        return self


class Binding(BaseModel):
    model_config = ConfigDict(extra="forbid")
    asset_id: Key | None


SOURCE = "(SELECT id FROM noc.integration_source WHERE code = 'ZABBIX-NOC')"
BINDINGS = f"""SELECT e.external_key AS host_id, a.id AS asset_id, a.code AS asset_code, a.vendor
               FROM noc.external_reference e JOIN noc.asset a ON a.id = e.asset_id
               WHERE e.source_id = {SOURCE} AND e.object_kind = 'host'"""


def all_rules(db):
    return db.execute("SELECT * FROM noc.zabbix_mapping ORDER BY vendor, template, metric, id").fetchall()


def checkpoint(db):
    return db.execute("SELECT mode, last_success, last_attempt, failure, refresh_requested FROM noc.zabbix_sync").fetchone()


def consistent_read(db):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")


@router.get("/status")
def status(db: Database):
    consistent_read(db)
    now = int(time())
    rules = [rule for rule in all_rules(db) if rule["metric"] == "availability"]
    assets = db.execute(
        f"""SELECT a.id AS asset_id, a.vendor, h.*
            FROM noc.asset a
            LEFT JOIN LATERAL (
                SELECT host.* FROM noc.external_reference r
                JOIN noc.zabbix_host host ON host.id = r.external_key
                WHERE r.asset_id = a.id AND r.source_id = {SOURCE} AND r.object_kind = 'host'
                ORDER BY host.id LIMIT 1
            ) h ON true
            WHERE a.kind IN ('olt', 'ont', 'router', 'switch') ORDER BY a.id""",
    ).fetchall()
    ids = [row["id"] for row in assets if row["id"]]
    samples = defaultdict(list)
    if rules and ids:
        for item in db.execute(
            "SELECT * FROM noc.zabbix_item WHERE host_id = ANY(%s) AND key = ANY(%s)",
            (ids, list({rule["item_key"] for rule in rules})),
        ).fetchall():
            samples[item["host_id"]].append(item)
    statuses = []
    for row in assets:
        host = row if row["id"] else None
        matched = matching_templates(host, rules, vendor_name(row["vendor"]))[1] if host and rules else []
        state, observed = equipment_state(host, samples[row["id"]], matched, now)
        statuses.append({"asset_id": row["asset_id"], "host_id": row["id"], "status": state, "observed_at": observed})
    return {"sync": checkpoint(db), "assets": statuses}


@router.get("/port-states")
def port_states(db: Database, site_id: Annotated[int, Query(gt=0)]):
    consistent_read(db)
    now = int(time())
    sync = checkpoint(db)
    ports = db.execute(
        """SELECT p.id, p.asset_id, p.kind, p.label, p.editor_fiber_id, p.zabbix_item_key,
                  p.zabbix_metric_role, p.zabbix_max_age_seconds, p.zabbix_rx_key, p.zabbix_tx_key, a.kind AS asset_kind, a.vendor
           FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id
           WHERE a.site_id = %s AND a.deleted_at IS NULL AND a.kind = ANY(%s)
           AND p.editor_fiber_id IS NULL
           AND (p.zabbix_metric_role = 'interface_state' OR (a.kind = 'olt' AND p.kind = 'pon') OR p.zabbix_rx_key IS NOT NULL OR p.zabbix_tx_key IS NOT NULL)
           ORDER BY p.id""", (site_id, list(ACTIVE_KINDS)),
    ).fetchall()
    asset_ids = sorted({p["asset_id"] for p in ports})
    hosts = db.execute(
        f"""SELECT b.asset_id, h.* FROM ({BINDINGS}) b
            JOIN noc.zabbix_host h ON h.id = b.host_id WHERE b.asset_id = ANY(%s)""",
        (asset_ids,),
    ).fetchall() if asset_ids else []
    host_ids = sorted({h["id"] for h in hosts})
    rules = [rule for rule in all_rules(db) if rule["metric"] in ("pon_state","traffic_in","traffic_out")]
    keys, patterns = cache_keys(ports, rules, traffic=True)
    items = db.execute(
        """SELECT host_id, key, active, supported, sample_at, value, units FROM noc.zabbix_item
           WHERE host_id = ANY(%s) AND (key = ANY(%s) OR key LIKE ANY(%s))""",
        (host_ids, keys, patterns),
    ).fetchall() if host_ids and (keys or patterns) else []
    result=compute_port_states(ports, hosts, items, rules, sync, now)
    result["traffic"]=compute_port_traffic(ports, hosts, items, rules, sync, now, result["ports"])
    return result


@router.get("/config")
def config(db: Database):
    consistent_read(db)
    return {
        "groups": db.execute("SELECT * FROM noc.zabbix_group ORDER BY name").fetchall(),
        "templates": [row["name"] for row in db.execute(
            "SELECT DISTINCT unnest(templates) AS name FROM noc.zabbix_host ORDER BY name").fetchall()],
        "mappings": all_rules(db),
    }


@router.get("/hosts")
def hosts(db: Database, q: Annotated[str, Query(max_length=180)] = "",
          group_id: Annotated[str, Query(max_length=100)] = "", offset: Annotated[int, Query(ge=0)] = 0):
    return db.execute(
        f"""SELECT h.*, b.asset_id, b.asset_code
            FROM noc.zabbix_host h LEFT JOIN ({BINDINGS}) b ON b.host_id = h.id
            WHERE strpos(lower(h.name || ' ' || h.code), lower(%s)) > 0
              AND (%s = '' OR %s = ANY(h.group_ids))
            ORDER BY h.name, h.id LIMIT 51 OFFSET %s""",
        (q, group_id, group_id, offset),
    ).fetchall()


@router.get("/hosts/{host_id}")
def host_details(host_id: str, db: Database, q: Annotated[str, Query(max_length=180)] = "",
                 offset: Annotated[int, Query(ge=0)] = 0, problem_offset: Annotated[int, Query(ge=0)] = 0,
                 vendor: Vendor | None = None):
    consistent_read(db)
    host = db.execute("SELECT * FROM noc.zabbix_host WHERE id = %s", (host_id,)).fetchone()
    if not host:
        raise HTTPException(404, "Host indisponível na última sincronização.")
    binding = db.execute(f"SELECT * FROM ({BINDINGS}) b WHERE host_id = %s", (host_id,)).fetchone()
    vendor, rules = matching_templates(host, all_rules(db), vendor or vendor_name(binding["vendor"] if binding else None))
    now = int(time())
    samples = db.execute("SELECT * FROM noc.zabbix_item WHERE host_id = %s", (host_id,)).fetchall() if rules else []
    current, observed = equipment_state(host, samples, rules, now)
    items = db.execute(
        """SELECT * FROM noc.zabbix_item WHERE host_id = %s
           AND strpos(lower(key || ' ' || name), lower(%s)) > 0 ORDER BY key LIMIT 51 OFFSET %s""",
        (host_id, q, offset),
    ).fetchall()
    problems = db.execute(
        """SELECT * FROM noc.zabbix_problem WHERE host_id = %s
           ORDER BY severity DESC, opened_at DESC, id LIMIT 51 OFFSET %s""",
        (host_id, problem_offset),
    ).fetchall()
    ports = [] if not binding else db.execute(
        "SELECT label FROM noc.port WHERE asset_id = %s AND kind = 'pon' ORDER BY label", (binding["asset_id"],),
    ).fetchall()
    telemetry = series(samples, rules, now)
    mapped_ports = {row["target"] for row in telemetry if row["metric"] == "pon_state"}
    for port in ports:
        if port["label"] not in mapped_ports:
            telemetry.append({"metric": "pon_state", "target": port["label"], "quality": "unavailable",
                              "value": None, "sample_at": None, "item_key": None})
    return {"host": host, "binding": binding, "vendor": vendor, "status": current, "observed_at": observed,
            "items": items, "problems": problems, "telemetry": telemetry, "sync": checkpoint(db)}


@router.put("/hosts/{host_id}/binding")
def bind_host(host_id: str, data: Binding, db: Database):
    db.execute("SELECT pg_advisory_xact_lock(821004)")
    if not db.execute("SELECT id FROM noc.zabbix_host WHERE id = %s", (host_id,)).fetchone():
        raise HTTPException(404, "Host indisponível na última sincronização.")
    if data.asset_id is not None and not db.execute(
        "SELECT id FROM noc.asset WHERE id = %s AND kind IN ('olt', 'ont', 'router', 'switch')", (data.asset_id,),
    ).fetchone():
        raise HTTPException(422, "Vincule um equipamento monitorável do inventário.")
    if data.asset_id is not None and db.execute(
        f"""SELECT FROM ({BINDINGS}) b JOIN noc.zabbix_host h ON h.id = b.host_id
            WHERE b.asset_id = %s AND b.host_id <> %s""", (data.asset_id, host_id),
    ).fetchone():
        raise HTTPException(409, "O equipamento já está vinculado a outro host deste Zabbix.")
    db.execute(
        f"DELETE FROM noc.external_reference WHERE source_id = {SOURCE} AND object_kind = 'host' AND external_key = %s",
        (host_id,),
    )
    if data.asset_id is not None:
        db.execute(
            f"""INSERT INTO noc.external_reference (source_id, object_kind, external_key, asset_id)
                VALUES ({SOURCE}, 'host', %s, %s)""", (host_id, data.asset_id),
        )
    return {"asset_id": data.asset_id}


FIELDS = "vendor, template, metric, item_key, max_age_seconds, traffic_unit, online_value, offline_value"
VALUES = "%(vendor)s, %(template)s, %(metric)s, %(item_key)s, %(max_age_seconds)s, %(traffic_unit)s, %(online_value)s, %(offline_value)s"


@router.post("/mappings", status_code=201)
def create_mapping(data: Mapping, db: Database):
    return db.execute(f"INSERT INTO noc.zabbix_mapping ({FIELDS}) VALUES ({VALUES}) RETURNING id", data.model_dump()).fetchone()


@router.put("/mappings/{mapping_id}")
def update_mapping(mapping_id: Key, data: Mapping, db: Database):
    row = db.execute(f"UPDATE noc.zabbix_mapping SET ({FIELDS}) = ({VALUES}) WHERE id = %(id)s RETURNING id",
                     {**data.model_dump(), "id": mapping_id}).fetchone()
    if not row:
        raise HTTPException(404, "Mapeamento não encontrado.")
    return row


@router.delete("/mappings/{mapping_id}", status_code=204)
def delete_mapping(mapping_id: Key, db: Database):
    if not db.execute("DELETE FROM noc.zabbix_mapping WHERE id = %s RETURNING id", (mapping_id,)).fetchone():
        raise HTTPException(404, "Mapeamento não encontrado.")
    return Response(status_code=204)


@router.post("/refresh", status_code=202)
def refresh(db: Database):
    db.execute("UPDATE noc.zabbix_sync SET refresh_requested = true WHERE NOT refresh_requested")
    return {"queued": True}
