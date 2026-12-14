"""Explicit read-only DOM and FEC observations from the local Zabbix cache."""
import os
from collections import defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import Field, StringConstraints, model_validator

from .db import database
from .monitoring import SOURCE, checkpoint, consistent_read
from .port_states import SYNC_MAX_AGE
from .schemas import Code, InventoryModel

router = APIRouter(prefix="/api/v1/monitoring", tags=["Óptica do backbone"])
Database = Annotated[Connection, Depends(database, scope="function")]
RecordId = Annotated[int, Field(gt=0, le=2**63 - 1)]
ExactKey = Annotated[str, StringConstraints(min_length=1, max_length=512)]
LimitValue = Annotated[float, Field(strict=True, ge=-300, le=300, allow_inf_nan=False)]
Mode = Literal["live", "demo"]
Metric = Literal["tx_power", "rx_power", "temperature", "fec_corrected_total",
                 "fec_uncorrectable_total", "fec_corrected_rate", "fec_uncorrectable_rate"]
UNITS = {
    "tx_power": {"dBm"}, "rx_power": {"dBm"}, "temperature": {"°C", "C"},
    "fec_corrected_total": {"", "errors", "codewords"}, "fec_uncorrectable_total": {"", "errors", "codewords"},
    "fec_corrected_rate": {"errors/s", "codewords/s"}, "fec_uncorrectable_rate": {"errors/s", "codewords/s"},
}
CONFIG_MAX_BYTES = 524_288
MAX_COUNTER = Decimal(2**64 - 1)


class Bound(InventoryModel):
    value: LimitValue | None = None
    item_key: ExactKey | None = None

    @model_validator(mode="after")
    def one_source(self):
        if (self.value is None) == (self.item_key is None):
            raise ValueError("Informe um valor configurado ou uma chave de limite, não ambos.")
        return self


class Reading(InventoryModel):
    metric: Metric
    lane: Annotated[int, Field(strict=True, ge=1, le=32)] | None = None
    item_key: ExactKey
    unit: Literal["dBm", "°C", "C", "", "errors", "codewords", "errors/s", "codewords/s"]
    max_age_seconds: Annotated[int, Field(strict=True, ge=30, le=3600)] = 180
    minimum: Bound | None = None
    maximum: Bound | None = None

    @model_validator(mode="after")
    def validate_reading(self):
        if self.unit not in UNITS[self.metric]:
            raise ValueError("A unidade precisa corresponder à métrica.")
        if self.metric.startswith("fec") and (self.minimum or self.maximum):
            raise ValueError("Limites são aceitos apenas para potência e temperatura.")
        if self.minimum and self.maximum:
            if self.minimum.value is not None and self.maximum.value is not None:
                if self.minimum.value > self.maximum.value:
                    raise ValueError("O limite mínimo ultrapassa o máximo.")
            if self.minimum.item_key is not None and self.minimum.item_key == self.maximum.item_key:
                raise ValueError("Os itens de limites mínimo e máximo precisam ser distintos.")
        if any(b and b.item_key == self.item_key for b in (self.minimum, self.maximum)):
            raise ValueError("A leitura e o limite precisam de chaves distintas.")
        return self


class EndpointMapping(InventoryModel):
    link_code: Code
    side: Literal["a", "z"]
    asset_code: Code
    port_label: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    host_id: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    readings: Annotated[list[Reading], Field(min_length=1, max_length=96)]

    @model_validator(mode="after")
    def unique_metric(self):
        if len({(r.metric, r.lane) for r in self.readings}) != len(self.readings):
            raise ValueError("Há mais de um item para a mesma métrica e canal.")
        return self


class BackboneOpticsConfig(InventoryModel):
    mode: Mode
    endpoints: Annotated[list[EndpointMapping], Field(max_length=1000)]

    @model_validator(mode="after")
    def unique_mappings(self):
        scopes = {(e.link_code, e.side) for e in self.endpoints}
        if len(scopes) != len(self.endpoints):
            raise ValueError("Há mais de um mapeamento para a mesma ponta do enlace.")
        sources = set()
        limit_sources = set()
        for endpoint in self.endpoints:
            if endpoint.host_id.startswith("demo:") != (self.mode == "demo"):
                raise ValueError("O identificador do host não pertence ao modo do arquivo.")
            for row in endpoint.readings:
                key = (endpoint.host_id, row.item_key)
                if key in sources:
                    raise ValueError("A mesma leitura não pode representar métricas, canais ou pontas distintas.")
                sources.add(key)
                for bound in (row.minimum, row.maximum):
                    if bound and bound.item_key:
                        limit_sources.add((endpoint.host_id, bound.item_key))
        if sources & limit_sources:
            raise ValueError("Um item de leitura não pode ser reutilizado como limite.")
        return self


def read_config():
    path = os.getenv("SOUL_BACKBONE_OPTICS_FILE")
    if not path:
        return None, "not_configured"
    try:
        with Path(path).open("rb") as file:
            raw = file.read(CONFIG_MAX_BYTES + 1)
        if len(raw) > CONFIG_MAX_BYTES:
            return None, "invalid"
        return BackboneOpticsConfig.model_validate_json(raw), "configured"
    except (OSError, ValueError):
        return None, "invalid"


def cache_health(sync, now):
    if not sync or sync["mode"] not in ("live", "demo") or sync["failure"]:
        return "unavailable"
    timestamp = sync["last_success"]
    if timestamp is None or timestamp > now + 60:
        return "unavailable"
    return "fresh" if timestamp + SYNC_MAX_AGE > now else "stale"


def numeric_value(raw, metric):
    # Counter presentation uses exact decimal strings, never JS floats.
    if raw is None or len(raw) > 64:
        return None
    try:
        value = Decimal(raw)
        if not value.is_finite():
            return None
        if metric.startswith("fec"):
            if not 0 <= value <= MAX_COUNTER:
                return None
            if metric.endswith("_total"):
                return str(int(value)) if value == value.to_integral_value() else None
            if value and value.adjusted() < -12:
                return None
        elif not -300 <= value <= 300 or (value and value.adjusted() < -12):
            return None
        return float(value)
    except (InvalidOperation, ValueError, OverflowError):
        return None


def sample(items, key, metric, unit, max_age, sync, now, blocked=None):
    result = {"status": blocked or "missing", "item_key": key, "value": None,
              "sample_at": None, "expires_at": None}
    if blocked:
        return result
    rows = items.get(key, [])
    if not rows:
        return result
    if len(rows) != 1:
        return {**result, "status": "ambiguous"}
    item = rows[0]
    at = item["sample_at"]
    result["sample_at"] = at
    if not item["active"] or not item["supported"] or not at or at > now + 60:
        return {**result, "status": "unavailable"}
    if item["units"].strip() != unit:
        return {**result, "status": "invalid_unit"}
    value = numeric_value(item["value"], metric)
    if value is None:
        return {**result, "status": "invalid_value"}
    expires = min(at + max_age, sync["last_success"] + SYNC_MAX_AGE)
    if expires <= now:
        return {**result, "status": "stale"}
    return {**result, "status": "fresh", "value": value, "expires_at": expires}


def reading_row(reading, items, sync, now, blocked=None):
    def observe(key):
        return sample(items, key, reading.metric, reading.unit, reading.max_age_seconds, sync, now, blocked)

    def bound(source):
        if source is None:
            return None
        if source.value is not None:
            return {"source": "configured", "value": source.value, "status": "configured",
                    "item_key": None, "sample_at": None, "expires_at": None}
        return {"source": "zabbix", **observe(source.item_key)}

    low, high = bound(reading.minimum), bound(reading.maximum)
    observed = observe(reading.item_key)
    minimum, maximum = (low or {}).get("value"), (high or {}).get("value")
    # If one configured boundary is unobservable, don't classify on the other one.
    comparison = None
    if (low is not None or high is not None) and observed["status"] == "fresh":
        if (low and minimum is None) or (high and maximum is None):
            comparison = "limits_unavailable"
        elif minimum is not None and maximum is not None and minimum > maximum:
            comparison = "invalid_limits"
        elif minimum is not None and observed["value"] < minimum:
            comparison = "below_minimum"
        elif maximum is not None and observed["value"] > maximum:
            comparison = "above_maximum"
        else:
            comparison = "within_limits"
    return {"metric": reading.metric, "lane": reading.lane, "unit": reading.unit,
            "minimum": low, "maximum": high, "comparison": comparison, **observed}


def endpoint(db, physical, mapping, config, sync, sync_status, now):
    response = {key: physical[key] for key in ("port_id", "port_label", "asset_code", "site_code", "module_profile_code")}
    response.update({"host_id": None, "status": "not_configured", "readings": []})
    if not mapping:
        return response
    if (mapping.asset_code, mapping.port_label) != (physical["asset_code"], physical["port_label"]):
        return {**response, "status": "endpoint_changed"}
    if physical["kind"] not in ("ethernet", "optical") or physical["editor_fiber_id"] is not None:
        return {**response, "status": "invalid_port"}
    if config.mode != (sync or {}).get("mode"):
        blocked = "cache_unavailable" if not (sync or {}).get("mode") else "mode_mismatch"
    else:
        blocked = None if sync_status == "fresh" else ("stale" if sync_status == "stale" else "cache_unavailable")
    items = defaultdict(list)
    if blocked is None:
        hosts = db.execute(
            f"""SELECT r.external_key AS host_id, h.monitored FROM noc.external_reference r
                LEFT JOIN noc.zabbix_host h ON h.id = r.external_key
                WHERE r.asset_id = %s AND r.source_id = {SOURCE} AND r.object_kind = 'host'
                LIMIT 2""", (physical["asset_id"],)
        ).fetchall()
        if len(hosts) != 1 or hosts[0]["host_id"] != mapping.host_id or not hosts[0]["monitored"]:
            blocked = "host_unconfirmed"
        else:
            response["host_id"] = mapping.host_id
            keys = sorted({r.item_key for r in mapping.readings} | {
                b.item_key for r in mapping.readings for b in (r.minimum, r.maximum) if b and b.item_key
            })
            rows = db.execute(
                """SELECT key, units, active, supported, value, sample_at FROM noc.zabbix_item
                   WHERE host_id = %s AND key = ANY(%s) LIMIT %s""",
                (mapping.host_id, keys, 2 * len(keys) + 1),
            ).fetchall()
            if len(rows) > 2 * len(keys):
                blocked = "ambiguous"
            else:
                for item in rows:
                    items[item["key"]].append(item)
    response["status"] = blocked or "mapped"
    response["readings"] = [
        reading_row(r, items, sync, now, blocked) for r in
        sorted(mapping.readings, key=lambda r: (r.lane is not None, r.lane or 0, list(UNITS).index(r.metric)))
    ]
    return response


@router.get("/backbone-optics/{link_id}")
def backbone_optics(link_id: RecordId, db: Database):
    consistent_read(db)
    db.execute("SET LOCAL statement_timeout = '4s'")
    link = db.execute(
        """SELECT l.id, l.code, l.capacity_bps,
                  json_build_object('port_id', pa.id, 'port_label', pa.label, 'asset_id', a.id,
                    'asset_code', a.code, 'site_code', sa.code, 'kind', pa.kind,
                    'editor_fiber_id', pa.editor_fiber_id, 'module_profile_code', pa.module_profile_code) AS a,
                  json_build_object('port_id', pz.id, 'port_label', pz.label, 'asset_id', z.id,
                    'asset_code', z.code, 'site_code', sz.code, 'kind', pz.kind,
                    'editor_fiber_id', pz.editor_fiber_id, 'module_profile_code', pz.module_profile_code) AS z
           FROM noc.backbone_link l
           JOIN noc.port pa ON pa.id = l.port_a_id JOIN noc.asset a ON a.id = pa.asset_id AND a.deleted_at IS NULL
           JOIN noc.port pz ON pz.id = l.port_z_id JOIN noc.asset z ON z.id = pz.asset_id AND z.deleted_at IS NULL
           LEFT JOIN noc.site sa ON sa.id = a.site_id AND sa.deleted_at IS NULL
           LEFT JOIN noc.site sz ON sz.id = z.site_id AND sz.deleted_at IS NULL
           WHERE l.id = %s""", (link_id,),
    ).fetchone()
    if not link:
        raise HTTPException(404, "Enlace de backbone não encontrado.")
    config, state = read_config()
    sync = checkpoint(db)
    now = int(time())
    health = cache_health(sync, now)
    mappings = {row.side: row for row in config.endpoints if row.link_code == link["code"]} if config else {}
    return {
        "link": {key: link[key] for key in ("id", "code", "capacity_bps")},
        "config_status": state, "config_mode": config.mode if config else None,
        "mode": (sync or {}).get("mode"), "cache_status": health, "generated_at": now,
        "endpoints": {side: endpoint(db, link[side], mappings.get(side), config, sync, health, now) for side in ("a", "z")},
    }
