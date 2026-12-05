import re
from collections import defaultdict
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import Field, ValidationError
from psycopg import Connection

from .db import database
from .monitoring import BINDINGS
from .radius import SessionQuery, sessions as radius_sessions
from .schemas import Code, InventoryModel, Notes, Point
from .topology import lock_topology, trace_steps


router = APIRouter(prefix="/api/v1/correlation", tags=["Correlação FTTH"])
Database = Annotated[Connection, Depends(database, scope="function")]
Number = Annotated[int, Field(ge=0, le=2147483647)]


class Link(InventoryModel):
    customer_code: Code
    username: Annotated[str, Field(min_length=1, max_length=253)]
    onu_serial: Code
    olt_code: Code
    slot: Number
    pon: Code
    onu_id: Number
    cto_code: Code
    point: Point
    zabbix_host_id: Code
    evidence: Annotated[Notes, Field(min_length=1)]


class Batch(InventoryModel):
    rows: Annotated[list[dict[str, Any]], Field(min_length=1, max_length=250)]
    confirmed: bool = False


SERVICE = """
SELECT s.id, s.ont_port_id, s.active, s.code AS service_code, c.code AS customer_code,
       a.id AS onu_asset_id, a.kind AS onu_kind, upper(btrim(a.serial_number)) AS inventory_serial,
       ST_DWithin(c.geom::geography, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography, 25) AS near
FROM noc.access_service s
JOIN noc.port p ON p.id = s.ont_port_id JOIN noc.asset a ON a.id = p.asset_id
LEFT JOIN noc.customer c ON c.id = s.customer_id
WHERE s.pppoe_login = %s
"""

LIST = f"""
SELECT s.code AS service_code, s.pppoe_login AS username, c.code AS customer_code, c.name AS customer_name,
       onu.code AS onu_code, COALESCE(n.serial, onu.serial_number) AS onu_serial, olt.code AS olt_code, n.slot, p.label AS pon, n.onu_id,
       cto.code AS cto_code, ST_AsGeoJSON(c.geom, 9)::jsonb -> 'coordinates' AS point,
       r.zabbix_host_id, r.evidence, r.reviewed_at, s.ont_port_id, upper(btrim(onu.serial_number)) AS inventory_serial,
       n.pon_port_id, r.cto_asset_id,
       ST_DWithin(c.geom::geography, r.reviewed_point::geography, 25) AS near_reviewed_point,
       z.name AS zabbix_name,
       b.asset_id AS zabbix_asset_id, p.asset_id AS olt_id,
       EXISTS (SELECT FROM noc.asset a WHERE a.kind = 'ont' AND a.id <> onu.id
           AND upper(btrim(a.serial_number)) = COALESCE(n.serial, upper(btrim(onu.serial_number)))) AS duplicate_serial
FROM noc.access_service s
JOIN noc.customer c ON c.id = s.customer_id
JOIN noc.port op ON op.id = s.ont_port_id
JOIN noc.asset onu ON onu.id = op.asset_id
LEFT JOIN noc.service_correlation r ON r.service_id = s.id
LEFT JOIN noc.onu_registration n ON n.onu_asset_id = r.onu_asset_id
LEFT JOIN noc.port p ON p.id = n.pon_port_id
LEFT JOIN noc.asset olt ON olt.id = p.asset_id
LEFT JOIN noc.asset cto ON cto.id = r.cto_asset_id
LEFT JOIN noc.zabbix_host z ON z.id = r.zabbix_host_id
LEFT JOIN ({BINDINGS}) b ON b.host_id = r.zabbix_host_id
WHERE s.active AND (%s = '' OR strpos(lower(c.code), lower(%s)) > 0
    OR strpos(lower(s.pppoe_login), lower(%s)) > 0 OR strpos(lower(COALESCE(n.serial, onu.serial_number, '')), lower(%s)) > 0)
ORDER BY s.code LIMIT 26 OFFSET %s
"""


def assess(db, link, add):
    serial = link.onu_serial.upper()
    service = db.execute(SERVICE, (*link.point, link.username)).fetchone()
    if not service or not service["active"]:
        add("unmatched", "O login não corresponde a um serviço ativo do inventário.")
        return None
    if not service["customer_code"]:
        add("unmatched", "O serviço não possui cliente cadastrado.")
    elif service["customer_code"] != link.customer_code:
        add("inconsistent", "O login pertence a outro cliente.")
    elif not service["near"]:
        add("inconsistent", "As coordenadas informadas distam mais de 25 m das coordenadas do cliente.")

    onu = service["onu_asset_id"]
    if service["onu_kind"] != "ont" or (service["inventory_serial"] and service["inventory_serial"] != serial):
        add("inconsistent", "O serial informado diverge da ONU vinculada ao serviço no inventário.")
    if db.execute(
        """SELECT 1 FROM noc.asset WHERE kind = 'ont' AND upper(btrim(serial_number)) = %s AND id <> %s
           UNION ALL SELECT 1 FROM noc.onu_registration WHERE serial = %s AND onu_asset_id <> %s LIMIT 1""",
        (serial, onu, serial, onu),
    ).fetchone():
        add("duplicate", "O serial informado identifica outra ONU.")

    steps = trace_steps(db, service["ont_port_id"])
    root = steps[0] if steps else None
    if not root or root["port_kind"] != "pon" or root["asset_kind"] != "olt":
        add("unmatched", "O caminho óptico do serviço não chega a uma porta PON cadastrada.")
        return None
    if (root["asset_code"], root["port_label"]) != (link.olt_code, link.pon):
        add("inconsistent", "A OLT ou a porta PON diverge do caminho óptico.")
    # Conventional frame/slot/port and slot/port labels explicitly include a slot.
    if re.fullmatch(r"(?:[0-9]+/)?[0-9]+/[0-9]+", root["port_label"]):
        if int(root["port_label"].split("/")[-2]) != link.slot:
            add("inconsistent", "O slot informado diverge do rótulo da porta PON.")
    cto = next((step for step in reversed(steps) if step["asset_kind"] == "cto"), None)
    if cto is None:
        add("unmatched", "O caminho óptico não possui CTO cadastrada.")
    elif cto["asset_code"] != link.cto_code:
        add("inconsistent", "A CTO diverge da última CTO no caminho óptico até a ONU.")

    host = db.execute(
        f"SELECT z.id, b.asset_id FROM noc.zabbix_host z LEFT JOIN ({BINDINGS}) b ON b.host_id = z.id WHERE z.id = %s",
        (link.zabbix_host_id,),
    ).fetchone()
    if not host or host["asset_id"] is None:
        add("unmatched", "O host não consta na coleta do Zabbix ou ainda não está vinculado ao inventário.")
    elif host["asset_id"] != root["asset_id"]:
        add("inconsistent", "O host do Zabbix está vinculado a outro equipamento.")

    pon = root["port_id"]
    if db.execute(
        """SELECT 1 FROM noc.onu_registration WHERE pon_port_id = %s AND onu_id = %s AND onu_asset_id <> %s""",
        (pon, link.onu_id, onu),
    ).fetchone():
        add("duplicate", "O ONU ID já está em uso nesta porta PON.")
    if db.execute(
        """SELECT 1 FROM noc.onu_registration WHERE pon_port_id = %s AND slot <> %s AND onu_asset_id <> %s""",
        (pon, link.slot, onu),
    ).fetchone():
        add("inconsistent", "O slot diverge do cadastrado para outra ONU na mesma porta PON.")
    if db.execute(
        """SELECT 1 FROM noc.onu_registration n JOIN noc.service_correlation r USING (onu_asset_id)
           WHERE n.onu_asset_id = %s AND r.service_id <> %s AND
                 (n.serial, n.pon_port_id, n.slot, n.onu_id) <> (%s, %s, %s, %s)""",
        (onu, service["id"], serial, pon, link.slot, link.onu_id),
    ).fetchone():
        add("inconsistent", "Outro serviço compartilha esta ONU e a alteração invalidaria o vínculo existente.")

    return {
        "service_id": service["id"], "onu": onu, "serial": serial, "pon": pon, "slot": link.slot,
        "onu_id": link.onu_id, "cto": cto["asset_id"] if cto else None,
        "host": link.zabbix_host_id, "evidence": link.evidence, "lon": link.point[0], "lat": link.point[1],
    }


def plan(db, rows):
    results, records = [], []
    duplicates = defaultdict(list)
    for index, row in enumerate(rows):
        issues = []
        results.append({"row": index + 1, "issues": issues})

        def add(kind, detail):
            issues.append({"kind": kind, "detail": detail})

        try:
            link = Link.model_validate(row)
        except ValidationError as error:
            fields = ", ".join(".".join(map(str, item["loc"])) for item in error.errors())
            add("invalid", f"Campos ausentes ou inválidos: {fields}.")
            records.append(None)
            continue
        duplicates["username", link.username].append((index, index))
        record = assess(db, link, add)
        records.append(record)
        if record:
            duplicates["serial", record["serial"]].append((index, record["onu"]))
            duplicates["onu_id", record["pon"], record["onu_id"]].append((index, record["onu"]))
            duplicates["onu", record["onu"]].append((index, (record["serial"], record["pon"], record["slot"], record["onu_id"])))
            duplicates["slot", record["pon"]].append((index, record["slot"]))

    messages = {
        "username": "O login aparece mais de uma vez neste lote.",
        "serial": "O lote atribui o mesmo serial a ONUs distintas.",
        "onu_id": "O lote atribui o mesmo ONU ID a ONUs distintas na mesma porta.",
        "onu": "O lote apresenta identificações divergentes para a mesma ONU.",
        "slot": "O lote atribui slots diferentes à mesma porta PON.",
    }
    for (kind, *_), group in duplicates.items():
        if len({key for _, key in group}) > 1:
            for index, _ in group:
                results[index]["issues"].append({"kind": "duplicate" if kind not in ("onu", "slot") else "inconsistent",
                                                 "detail": messages[kind]})
    return results, records


@router.get("")
def list_links(db: Database, response: Response, q: Annotated[str, Query(max_length=253)] = "",
               offset: Annotated[int, Query(ge=0)] = 0):
    response.headers["Cache-Control"] = "no-store"
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    rows = db.execute(LIST, (q, q, q, q, offset)).fetchall()
    for row in rows[:25]:
        ont_port = row.pop("ont_port_id")
        inventory_serial = row.pop("inventory_serial")
        pon = row.pop("pon_port_id")
        cto = row.pop("cto_asset_id")
        near = row.pop("near_reviewed_point")
        duplicate_serial = row.pop("duplicate_serial")
        row["issues"] = []
        if duplicate_serial:
            row["issues"].append("O serial consta em outra ONU do inventário.")
        if row["reviewed_at"] is None:
            continue
        steps = trace_steps(db, ont_port)
        terminal = next((step["asset_id"] for step in reversed(steps) if step["asset_kind"] == "cto"), None)
        if not steps or steps[0]["port_id"] != pon or terminal != cto:
            row["issues"].append("O caminho óptico atual diverge da revisão.")
        if inventory_serial and inventory_serial != row["onu_serial"]:
            row["issues"].append("O serial atual do inventário diverge da revisão.")
        if not near:
            row["issues"].append("As coordenadas atuais do cliente se afastaram mais de 25 m da revisão.")
    return {"rows": rows[:25], "has_more": len(rows) > 25}


@router.post("/preview")
def preview(data: Batch, db: Database):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    results, _ = plan(db, data.rows)
    return {"results": results}


@router.post("/apply")
def apply(data: Batch, db: Database):
    if not data.confirmed:
        raise HTTPException(422, "Confirme a revisão antes de gravar.")
    lock_topology(db)
    db.execute("SELECT pg_advisory_xact_lock(821004)")
    results, records = plan(db, data.rows)
    if any(result["issues"] for result in results):
        raise HTTPException(409, detail=results)
    for record in records:
        db.execute(
            """INSERT INTO noc.onu_registration (onu_asset_id, serial, pon_port_id, slot, onu_id)
               VALUES (%(onu)s, %(serial)s, %(pon)s, %(slot)s, %(onu_id)s)
               ON CONFLICT (onu_asset_id) DO UPDATE SET
                   serial = excluded.serial, pon_port_id = excluded.pon_port_id,
                   slot = excluded.slot, onu_id = excluded.onu_id""", record,
        )
        db.execute(
            """INSERT INTO noc.service_correlation (service_id, onu_asset_id, cto_asset_id, zabbix_host_id, evidence, reviewed_point)
               VALUES (%(service_id)s, %(onu)s, %(cto)s, %(host)s, %(evidence)s, ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326))
               ON CONFLICT (service_id) DO UPDATE SET onu_asset_id = excluded.onu_asset_id,
                   cto_asset_id = excluded.cto_asset_id, zabbix_host_id = excluded.zabbix_host_id,
                   evidence = excluded.evidence, reviewed_point = excluded.reviewed_point, reviewed_at = now()""", record,
        )
    return {"saved": len(records)}


@router.post("/accounting")
def accounting(data: SessionQuery, response: Response):
    if data.username is None:
        raise HTTPException(422, "Informe o login para conferir o Accounting.")
    return radius_sessions(SessionQuery(username=data.username, active=False, limit=1), response)
