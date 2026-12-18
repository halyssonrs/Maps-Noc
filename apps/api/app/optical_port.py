import time
from datetime import date, datetime
from decimal import Decimal
from math import isfinite
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection, sql
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .db import database
from .cabling import COPPER_MODULE_RATES, endpoint
from .topology import lock_topology
from .monitoring import BINDINGS
from .onu_rx import read_onu_rx
from .zabbix_metrics import quality

router = APIRouter(prefix="/api/v1/ports", tags=["Portas ópticas"])

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Power = Annotated[float, Field(ge=-100, le=40)]
ModuleFormFactor = Literal["SFP", "SFP+", "SFP28", "QSFP+", "QSFP28", "QSFP56", "QSFP-DD", "OSFP", "XFP"]


def module_families(port, asset):
    if port.get("editor_fiber_id") is not None or not asset:
        return []
    if port["kind"] == "pon" and asset["kind"] == "olt":
        return ["GPON", "XGS-PON"]
    if port["kind"] == "optical" and asset["kind"] in ("olt", "switch", "router"):
        return ["ETHERNET"]
    return []



class PortOpticalUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    technology: Text | None = None
    media: Text | None = None
    connector: Text | None = None
    tx_class: Text | None = None
    module_profile_code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)] | None = None
    module_form_factor: ModuleFormFactor | None = None
    module_part_number: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)] | None = None
    tx_power_dbm: Power | None = None
    rx_power_dbm: Power | None = None
    min_rx_dbm: Power | None = None
    max_loss_db: Annotated[float, Field(ge=0, le=300)] | None = None
    zabbix_item_key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512)] | None = None
    zabbix_rx_key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512)] | None = None
    zabbix_tx_key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512)] | None = None
    zabbix_metric_role: Literal["tx_power", "rx_power", "pon_state", "availability", "interface_state"] | None = None
    zabbix_max_age_seconds: Annotated[int, Field(ge=30, le=86400)] = 300
    revision: int = Field(gt=0)
    note: str | None = Field(default=None, max_length=8000)

    @model_validator(mode="after")
    def validate_zabbix(self):
        if bool(self.zabbix_item_key) != bool(self.zabbix_metric_role):
            raise ValueError("Informe a chave e o papel da métrica do Zabbix juntos.")
        return self


def json_value(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


def history_for(db: Connection, port_id: int):
    return db.execute(
        """SELECT id, changed_at, actor_id, action, field, old_value, new_value, note
           FROM noc.port_history WHERE port_id = %s
           ORDER BY changed_at DESC, id DESC LIMIT 100""",
        (port_id,),
    ).fetchall()


def port_zabbix(db: Connection, port):
    if not port["zabbix_item_key"]:
        return None
    host = db.execute(
        f"""SELECT h.* FROM ({BINDINGS}) b
            JOIN noc.zabbix_host h ON h.id = b.host_id
            WHERE b.asset_id = %s LIMIT 1""",
        (port["asset_id"],),
    ).fetchone()
    if not host:
        return {"available": False, "quality": "unavailable", "mode": None, "host": None, "host_id": None,
                "item_key": port["zabbix_item_key"], "role": port["zabbix_metric_role"], "value": None,
                "units": None, "sample_at": None, "reason": "Equipamento sem host vinculado no Zabbix."}
    item = db.execute(
        """SELECT * FROM noc.zabbix_item
           WHERE host_id = %s AND key = %s
           ORDER BY sample_at DESC NULLS LAST LIMIT 1""",
        (host["id"], port["zabbix_item_key"]),
    ).fetchone()
    if not item:
        return {"available": False, "quality": "unavailable", "mode": None, "host": host["name"],
                "host_id": host["id"], "item_key": port["zabbix_item_key"],
                "role": port["zabbix_metric_role"], "value": None, "units": None, "sample_at": None,
                "reason": "Item do Zabbix não encontrado."}
    state = quality(item, int(time()), port["zabbix_max_age_seconds"])
    try:
        value = float(item["value"])
    except (TypeError, ValueError):
        value = None
        state = "unavailable"
    if value is None or not -100 <= value <= 40:
        state = "unavailable"
    if value is not None and not isfinite(value):
        value = None
    return {"available": state != "unavailable", "quality": state, "mode": "live",
            "host": host["name"], "host_id": host["id"], "item_key": item["key"],
            "role": port["zabbix_metric_role"], "value": value, "units": item["units"],
            "sample_at": item["sample_at"], "reason": None if state != "unavailable" else "Leitura indisponível ou fora da faixa."}


def port_detail(db: Connection, port_id: int):
    port = db.execute("SELECT * FROM noc.port WHERE id = %s", (port_id,)).fetchone()
    if not port:
        raise HTTPException(404, "Porta não encontrada.")
    asset = db.execute(
        """SELECT id, code, name, kind, site_id, mount_id, vendor, model, template_id,
                  serial_number, cto_capacity, notes, project_id
           FROM noc.asset WHERE id = %s""",
        (port["asset_id"],),
    ).fetchone()
    site = None
    if asset and asset["site_id"] is not None:
        site = db.execute("SELECT id, code, name, city, notes FROM noc.site WHERE id = %s", (asset["site_id"],)).fetchone()
    service = None
    if port["kind"] == "optical" and asset and asset["kind"] == "ont" and port["direction"] == "in":
        service = db.execute(
            """SELECT s.id, s.code, s.pppoe_login, s.active, c.id AS customer_id, c.code AS customer_code, c.name AS customer_name
               FROM noc.access_service s
               LEFT JOIN noc.customer c ON c.id = s.customer_id
               WHERE s.ont_port_id = %s AND s.active
               ORDER BY s.id LIMIT 1""",
            (port_id,),
        ).fetchone()
    families = module_families(port, asset)
    profiles = db.execute(
        """SELECT code, label, family, form_factor, variant, commercial, nominal_reach_m FROM noc.transceiver_profile
           WHERE family = ANY(%s) ORDER BY family, form_factor, label""", (families,),
    ).fetchall() if families else []
    return {
        "module_profiles": profiles,
        "port": {**port, "cabling": endpoint(port)},
        "asset": dict(asset) if asset else None,
        "site": dict(site) if site else None,
        "service": dict(service) if service else None,
        "zabbix": port_zabbix(db, port),
        "onu_rx": read_onu_rx(db, port, asset, service),
        "history": history_for(db, port_id),
    }


@router.get("/{port_id}/detail")
def get_port_detail(port_id: int, db: Annotated[Connection, Depends(database, scope="function")]):
    return port_detail(db, port_id)


@router.patch("/{port_id}/optical")
def update_port_optical(port_id: int, data: PortOpticalUpdate, db: Annotated[Connection, Depends(database, scope="function")]):
    lock_topology(db)
    old = db.execute("SELECT * FROM noc.port WHERE id = %s", (port_id,)).fetchone()
    if not old:
        raise HTTPException(404, "Porta não encontrada.")
    changes = data.model_dump(exclude_unset=True, exclude={"revision", "note"})
    if data.note is not None:
        changes["notes"] = data.note
    if not changes:
        raise HTTPException(422, "Informe ao menos um campo óptico ou comentário.")
    if {"module_profile_code", "module_form_factor", "module_part_number"} & changes.keys():
        desired = {**old, **changes}
        asset = db.execute(
            "SELECT kind FROM noc.asset WHERE id = %s AND deleted_at IS NULL", (old["asset_id"],),
        ).fetchone()
        families = module_families(old, asset)
        code, form_factor = desired["module_profile_code"], desired["module_form_factor"]
        if (code or form_factor or desired["module_part_number"]) and not families:
            raise HTTPException(422, "Esta porta não aceita módulos ópticos selecionáveis.")
        if desired["module_part_number"] and not code:
            raise HTTPException(422, "Selecione um perfil óptico antes de informar o modelo.")
        if code in COPPER_MODULE_RATES and not form_factor:
            raise HTTPException(422, "Confirme o formato SFP ou SFP+ aprovado para a porta RJ45.")
        old_code = old["module_profile_code"]
        if old_code != code and (old_code in COPPER_MODULE_RATES or code in COPPER_MODULE_RATES):
            linked = db.execute(
                """SELECT 1 FROM noc.optical_edge WHERE upstream_port_id = %s OR downstream_port_id = %s
                   OR secondary_dio_port_id = %s LIMIT 1""", (port_id, port_id, port_id),
            ).fetchone()
            if linked:
                raise HTTPException(409, "Remova a ligação registrada antes de trocar o perfil RJ45 desta porta.")
        if code:
            profile = db.execute(
                "SELECT family, form_factor FROM noc.transceiver_profile WHERE code = %s", (code,),
            ).fetchone()
            if not profile or profile["family"] not in families or (form_factor and profile["form_factor"] != form_factor):
                raise HTTPException(422, "Módulo incompatível com o tipo de porta ou formato selecionado.")
        elif form_factor and old["kind"] == "pon" and form_factor not in ("SFP", "SFP+"):
            raise HTTPException(422, "Formato incompatível com porta PON.")
    if {"zabbix_rx_key", "zabbix_tx_key", "zabbix_item_key"} & changes.keys():
        desired = {**old, **changes}
        keys = [desired.get(k) for k in ("zabbix_rx_key", "zabbix_tx_key", "zabbix_item_key") if desired.get(k)]
        if len(keys) != len(set(keys)):
            raise HTTPException(422, "Use chaves distintas para estado, RX e TX do Zabbix.")
        if desired.get("zabbix_rx_key") or desired.get("zabbix_tx_key"):
            asset = db.execute("SELECT kind FROM noc.asset WHERE id=%s AND deleted_at IS NULL",(old["asset_id"],)).fetchone()
            if not asset or asset["kind"] not in ("olt","switch","router","ont","server","equipment") or old["editor_fiber_id"] is not None:
                raise HTTPException(422, "Mapeie tráfego somente nas interfaces ativas cadastradas.")
    set_sql = sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(column)) for column in changes)
    params = [changes[column] for column in changes]
    updated = db.execute(
        sql.SQL("UPDATE noc.port SET {} WHERE id = %s AND revision = %s RETURNING *").format(set_sql),
        (*params, port_id, data.revision),
    ).fetchone()
    if not updated:
        raise HTTPException(409, "A porta foi alterada por outra operação. Recarregue os dados e tente novamente.")
    for column in changes:
        db.execute(
            """INSERT INTO noc.port_history (port_id, actor_id, action, field, old_value, new_value, note)
               VALUES (%s, NULLIF(current_setting('soul.inventory_actor', true), '')::bigint,
                       'update', %s, %s, %s, %s)""",
            (port_id, column, Jsonb(json_value(old[column])), Jsonb(json_value(updated[column])), data.note),
        )
    return port_detail(db, port_id)