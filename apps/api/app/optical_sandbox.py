from math import isfinite, log10
from time import time
from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field

from .db import database
from .monitoring import BINDINGS, checkpoint, consistent_read
from .schemas import InventoryModel, Key, Name
from .topology import trace_customer
from .zabbix_metrics import quality


router = APIRouter(prefix="/api/v1/optical-sandbox", tags=["Sandbox óptico"])
Database = Annotated[psycopg.Connection, Depends(database, scope="function")]
Loss = Annotated[float, Field(ge=0, le=300, allow_inf_nan=False)]
Count = Annotated[int, Field(ge=0, le=10000)]
Power = Annotated[float, Field(ge=-100, le=40, allow_inf_nan=False)]


class Component(InventoryModel):
    label: Name
    kind: Literal["fiber", "splice", "connector", "balanced", "unbalanced"]
    length_m: Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)] = 0
    count: Count = 1
    loss: Loss = 0
    outputs: Annotated[int, Field(ge=2, le=256)] = 2
    share_percent: Annotated[float, Field(gt=0, lt=100, allow_inf_nan=False)] = 50
    insertion_db: Loss | None = None


def splitter_component(label, output_label, profile, outputs):
    position = output_label.removeprefix("OUT-")
    if profile and position.isascii() and position.isdigit() and 1 <= int(position) <= len(profile["shares"]):
        excess = profile["excess_db"]
        insertion_values = profile.get("insertion_db")
        insertion = insertion_values[int(position) - 1] if insertion_values and len(insertion_values) == len(profile["shares"]) else None
        return Component(label=label, kind="unbalanced", share_percent=profile["shares"][int(position) - 1],
                         loss=0.5 if excess is None else excess, insertion_db=insertion), excess is None and insertion is None
    return Component(label=label, kind="balanced", outputs=max(2, outputs), loss=0.5), True


class Scenario(InventoryModel):
    tx_dbm: Power = 3
    sensitivity_dbm: Power = -28
    reserve_db: Loss = 3
    components: Annotated[list[Component], Field(min_length=1, max_length=500)]


@router.post("/calculate")
def calculate(scenario: Scenario):
    totals = dict(distance_m=0.0, fiber_db=0.0, splice_db=0.0, connector_db=0.0, splitter_db=0.0)
    breakdown = []
    for component in scenario.components:
        k = component.kind
        if k == "fiber":
            loss = component.length_m / 1000 * component.loss
            totals["distance_m"] += component.length_m
            totals["fiber_db"] += loss
        elif k in ("splice", "connector"):
            loss = component.count * component.loss
            totals[k + "_db"] += loss
        else:
            fraction = 1 / component.outputs if k == "balanced" else component.share_percent / 100
            loss = component.insertion_db if component.insertion_db is not None else -10 * log10(fraction) + component.loss
            totals["splitter_db"] += loss
        breakdown.append(loss)
    loss_db = sum(totals[k] for k in ("fiber_db", "splice_db", "connector_db", "splitter_db"))
    rx = scenario.tx_dbm - loss_db
    return {**totals, "loss_db": loss_db, "rx_dbm": rx, "margin_db": rx - scenario.sensitivity_dbm - scenario.reserve_db,
            "breakdown": breakdown}


def complete_trace(db, customer_id, service_id):
    result = trace_customer(db, customer_id, service_id)
    if not result["complete"]:
        raise HTTPException(422, "O serviço selecionado precisa de um caminho cadastrado da OLT até a ONU.")
    return result


@router.get("/customers/{customer_id}/scenario")
def import_scenario(customer_id: Key, service_id: Key, db: Database):
    consistent_read(db)
    result = complete_trace(db, customer_id, service_id)
    steps = result["steps"]
    cables = db.execute(
        """SELECT code, COALESCE(measured_m, ST_Length(geom::geography, false)) + reserve_m AS meters FROM noc.cable WHERE code = ANY(%s)""",
        (list({step["cable_code"] for step in steps if step["cable_code"]}),),
    ).fetchall()
    lengths = {cable["code"]: float(cable["meters"]) for cable in cables}
    splits = db.execute(
        """SELECT a.id AS asset_id, a.splitter_profile, count(p.id) AS outputs FROM noc.asset a
           LEFT JOIN noc.port p ON p.asset_id = a.id AND p.direction = 'out'
           WHERE a.id = ANY(%s) GROUP BY a.id""", (list({step["asset_id"] for step in steps if step["asset_kind"] == "splitter"}),),
    ).fetchall()
    profiles = {row["asset_id"]: row for row in splits}
    components = [Component(label=steps[0]["asset_code"], kind="connector", loss=0.3)]
    for index, step in enumerate(steps):
        if step["cable_code"]:
            code = step["cable_code"]
            components.append(Component(label=code, kind="fiber", length_m=lengths[code], loss=0.25))
        if index < len(steps) - 1 and steps[index + 1]["asset_id"] == step["asset_id"]:
            kind = step["asset_kind"]
            if step["next_kind"] == "split":
                label = f'{step["asset_code"]} / {steps[index + 1]["port_label"]}'
                splitter = profiles.get(step["asset_id"])
                component, _ = splitter_component(label, steps[index + 1]["port_label"],
                                                  splitter["splitter_profile"] if splitter else None,
                                                  splitter["outputs"] if splitter else 2)
                components.append(component)
            elif step.get("continuous"):
                continue  # intact strand through a midspan access adds no splice loss
            elif kind == "splice":
                components.append(Component(label=step["asset_code"], kind="splice", loss=0.1))
            elif kind in ("cto", "odf"):
                components.append(Component(label=step["asset_code"], kind="connector", loss=0.3))
    components.append(Component(label=steps[-1]["asset_code"], kind="connector", loss=0.3))
    if len(components) > 500:
        raise HTTPException(422, "O caminho excede o limite de 500 componentes.")
    return Scenario(components=components)


@router.get("/customers/{customer_id}/measurement")
def measurement(customer_id: Key, service_id: Key, db: Database,
                item_key: Annotated[str, Query(min_length=1, max_length=512)],
                source: Literal["onu", "olt"] = "onu",
                max_age_seconds: Annotated[int, Query(ge=30, le=86400)] = 300):
    consistent_read(db)
    steps = complete_trace(db, customer_id, service_id)["steps"]
    asset_id = steps[-1]["asset_id"]
    if source == "olt":
        record = db.execute(
            """SELECT n.onu_id FROM noc.service_correlation c JOIN noc.onu_registration n USING (onu_asset_id)
               WHERE c.service_id = %s AND c.onu_asset_id = %s AND n.pon_port_id = %s""",
            (service_id, asset_id, steps[0]["port_id"]),
        ).fetchone()
        if not record or "{pon}" not in item_key or "{onu_id}" not in item_key:
            raise HTTPException(422, "Use uma correlação revisada e uma chave com {pon} e {onu_id}.")
        item_key = item_key.replace("{pon}", steps[0]["port_label"]).replace("{onu_id}", str(record["onu_id"]))
        asset_id = steps[0]["asset_id"]
    rows = db.execute(
        f"""SELECT i.*, h.name AS host FROM ({BINDINGS}) b JOIN noc.zabbix_host h ON h.id = b.host_id
            JOIN noc.zabbix_item i ON i.host_id = h.id
            WHERE b.asset_id = %s AND h.monitored AND i.key = %s AND lower(btrim(i.units)) = 'dbm'
            LIMIT 2""", (asset_id, item_key),
    ).fetchall()
    mode = checkpoint(db)["mode"]
    if len(rows) != 1:
        return {"quality": "unavailable", "mode": mode}
    row = rows[0]
    state = quality(row, int(time()), max_age_seconds)
    try:
        value = float(row["value"])
    except (TypeError, ValueError):
        value = float("nan")
    if not isfinite(value) or not -100 <= value <= 40 or state == "unavailable":
        return {"quality": "unavailable", "mode": mode}
    return {"quality": state, "mode": mode, "dbm": value, "sample_at": row["sample_at"],
            "host": row["host"], "item_key": item_key}
