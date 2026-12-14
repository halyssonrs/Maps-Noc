"""Reviewed registration of existing, documented ONUs. No external I/O."""
from __future__ import annotations

import hashlib
import json
import secrets
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from .db import database
from .onu_report import ReportError, position, read_report
from .security import audit_operation
from .topology import lock_topology

router = APIRouter(prefix="/api/v1/correlation/onu-imports", tags=["Importação de ONUs"])
Database = Annotated[Connection, Depends(database, scope="function")]
Id = Annotated[int, Field(gt=0, le=2**53-1)]
PageOffset = Annotated[int, Query(ge=0, le=10000)]
PageSize = Annotated[int, Query(ge=1, le=100)]
Status = Literal["ready", "pending", "conflict", "invalid", "duplicate", "existing", "applied"]
STATES = ("ready", "pending", "conflict", "invalid", "duplicate", "existing", "applied")


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    olt_id: Id
    pon_ids: Annotated[list[Id], Field(min_length=1, max_length=256)]
    manufacturer: Literal["huawei", "parks", "zte", "intelbras"]
    delimiter: Literal["comma", "semicolon", "tab"] = "comma"
    report: Annotated[str, Field(min_length=1, max_length=1_000_000)]
    columns: dict[Literal["serial", "slot", "pon", "onu_id"], Annotated[int, Field(ge=1, le=64)]] = Field(default_factory=dict)


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stamp: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    confirmed: Literal[True]


PORTS = """SELECT p.id, p.label FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
           WHERE a.id=%s AND a.kind='olt' AND a.deleted_at IS NULL
             AND p.kind='pon' AND p.direction='out' ORDER BY p.id"""
TRACE = """
WITH RECURSIVE path(input_id, port_id, visited, edges, usable) AS (
    SELECT i, i, ARRAY[i], ARRAY[]::bigint[], true FROM unnest(%s::bigint[]) AS ids(i)
    UNION ALL
    SELECT path.input_id, e.upstream_port_id, path.visited || e.upstream_port_id,
           path.edges || e.id, path.usable AND a.deleted_at IS NULL AND mounted.deleted_at IS NULL AND p.kind IN ('optical','pon')
           AND a.kind IN ('olt','splitter','dio','odf','cto','splice')
           AND (e.fiber_id IS NULL OR (c.deleted_at IS NULL AND f.inventory_state NOT IN ('reserved','maintenance')))
           AND NOT EXISTS (
               SELECT 1 FROM noc.optical_edge other WHERE other.upstream_port_id=p.id AND other.id<>e.id
                   AND NOT (a.kind='splitter' AND e.kind='split' AND other.kind='split')
           )
    FROM path JOIN noc.optical_edge e ON e.downstream_port_id=path.port_id
    JOIN noc.port p ON p.id=e.upstream_port_id JOIN noc.asset a ON a.id=p.asset_id
    LEFT JOIN noc.asset mounted ON mounted.id=a.mount_id
    LEFT JOIN noc.fiber f ON f.id=e.fiber_id LEFT JOIN noc.cable c ON c.id=f.cable_id
    WHERE cardinality(path.visited)<64 AND NOT e.upstream_port_id=ANY(path.visited)
), terminal AS (
    SELECT DISTINCT ON (input_id) * FROM path ORDER BY input_id, cardinality(visited) DESC
)
SELECT input_id, t.port_id, t.visited, t.edges,
       t.usable AND p.kind='pon' AND p.direction='out' AND a.kind='olt' AND a.deleted_at IS NULL
         AND NOT EXISTS(SELECT 1 FROM noc.optical_edge e WHERE e.downstream_port_id=t.port_id) AS complete
FROM terminal t JOIN noc.port p ON p.id=t.port_id JOIN noc.asset a ON a.id=p.asset_id
"""


def fresh_stamp():
    return secrets.token_hex(32)


def plan_stamp(plan):
    return hashlib.sha256(json.dumps(plan, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def match_port(row, ports, labels, numeric):
    possible = set(labels.get(row["pon"], ()))
    pos = position(row["pon"])
    if pos:
        if len(pos) == 1:
            possible.update(numeric.get((row["slot"], pos[0]), ()))
        else:
            possible.update(p for p in numeric.get(pos[-2:], ()) if position(ports[p]) == pos)
    if len(possible) != 1:
        return None, "Porta PON inexistente ou ambígua nesta OLT."
    pid = next(iter(possible))
    derived = position(ports[pid])
    if derived and len(derived)>1 and derived[-2] != row["slot"]:
        return None, "Slot incompatível com a porta PON cadastrada."
    return pid, None


def assess(db, olt_id, selected, rows):
    ports = {p["id"]: p["label"] for p in db.execute(PORTS, (olt_id,)).fetchall()}
    labels, numeric = defaultdict(list), defaultdict(list)
    for pid, label in ports.items():
        labels[label].append(pid)
        pos = position(label)
        if pos and len(pos)>1:
            numeric[pos[-2:]].append(pid)

    serials = sorted({row["serial"] for row in rows if "serial" in row})
    assets = defaultdict(list)
    for row in db.execute("""SELECT a.id, a.code, upper(btrim(a.serial_number)) AS serial,
                                    a.deleted_at IS NULL AND mounted.deleted_at IS NULL AS active
                             FROM noc.asset a LEFT JOIN noc.asset mounted ON mounted.id=a.mount_id
                             WHERE a.kind='ont' AND upper(btrim(a.serial_number))=ANY(%s) ORDER BY a.id""",
                          (serials,)).fetchall():
        assets[row["serial"]].append(row)
    ids = [records[0]["id"] for records in assets.values() if len(records) == 1 and records[0]["active"]]
    inputs = defaultdict(list)
    for p in db.execute("""SELECT id, asset_id FROM noc.port WHERE asset_id=ANY(%s)
                           AND kind='optical' AND direction='in' AND editor_fiber_id IS NULL ORDER BY id""",
                        (ids,)).fetchall():
        inputs[p["asset_id"]].append(p["id"])
    roots = {r["input_id"]: r for r in db.execute(TRACE, ([p[0] for p in inputs.values() if len(p)==1],)).fetchall()}
    registrations = db.execute("""SELECT onu_asset_id, serial, pon_port_id, slot, onu_id FROM noc.onu_registration
                                  WHERE pon_port_id=ANY(%s) OR upper(btrim(serial))=ANY(%s) OR onu_asset_id=ANY(%s)""",
                               (sorted(selected), serials, ids)).fetchall()
    reg_assets = {r["onu_asset_id"]:r for r in registrations}
    reg_serials, reg_positions, reg_slots = defaultdict(set), {}, defaultdict(set)
    for r in registrations:
        reg_serials[r["serial"].strip().upper()].add(r["onu_asset_id"])
        reg_positions[r["pon_port_id"], r["onu_id"]] = r["onu_asset_id"]
        reg_slots[r["pon_port_id"]].add(r["slot"])

    # Resolve scope first, then treat aliases for one documented PON as the
    # same position. Identical repeated rows select one canonical line only.
    resolved = {}
    serial_claims, positions, slot_claims = defaultdict(set), defaultdict(set), defaultdict(set)
    for row in rows:
        if "invalid" in row:
            continue
        pid, issue = match_port(row, ports, labels, numeric)
        resolved[row["row"]] = pid, issue
        coordinate = (pid if pid is not None else row["pon"], row["slot"], row["onu_id"])
        serial_claims[row["serial"]].add(coordinate)
        if pid in selected:
            positions[pid, row["onu_id"]].add(row["serial"])
            slot_claims[pid].add(row["slot"])
    seen = set()
    plan = []
    for row in rows:
        out = {"row": row["row"], "state": "invalid", "detail": row.get("invalid")}
        plan.append(out)
        if "invalid" in row:
            continue
        serial, slot, onu_id = row["serial"], row["slot"], row["onu_id"]
        pid, issue = resolved[row["row"]]
        out.update({"pon": row["pon"], "slot": slot, "onu_id": onu_id, "pon_port_id": pid,
                    "serial_mask": "••••" + serial[-4:] if len(serial) > 4 else "••••"})
        key = (serial, pid if pid is not None else row["pon"], slot, onu_id)

        def mark(state, detail, **fields):
            out.update(state=state, detail=detail, **fields)

        if len(serial_claims[serial])>1 or len(positions[pid, onu_id])>1 or len(slot_claims[pid])>1:
            mark("conflict", "O lote repete serial, slot ou posição com dados diferentes.")
        elif key in seen:
            mark("duplicate", "Linha repetida. Somente a primeira ocorrência idêntica é revisada.")
        elif issue or pid not in selected:
            mark("pending", issue or "Porta fora das PONs selecionadas para revisão.")
        elif len(assets[serial])>1:
            mark("conflict", "O serial não identifica uma única ONU no inventário.")
        elif not assets[serial] or not assets[serial][0]["active"]:
            mark("pending", "ONU ativa com serial idêntico não encontrada. Cadastre ou revise o ativo local.")
        else:
            asset = assets[serial][0]
            aid = asset["id"]
            path = roots.get(inputs[aid][0]) if len(inputs[aid]) == 1 else None
            current = reg_assets.get(aid)
            claim = reg_positions.get((pid, onu_id))
            out["asset"] = {"id": aid, "code": asset["code"]}
            if reg_serials[serial] - {aid} or (claim is not None and claim != aid) or reg_slots[pid] - {slot}:
                mark("conflict", "Serial, posição ou slot já pertencem a um registro incompatível.")
            elif current and (current["serial"], current["pon_port_id"], current["slot"], current["onu_id"]) != (serial, pid, slot, onu_id):
                mark("conflict", "A ONU possui registro diferente. Nenhum vínculo será substituído.")
            elif not path or not path["complete"]:
                mark("pending", "Falta um caminho óptico ativo e inequívoco da entrada da ONU até a PON.")
            elif path["port_id"] != pid:
                mark("conflict", "O caminho óptico da ONU chega a outra porta PON.")
            elif current:
                mark("existing", "Registro idêntico já cadastrado; preservado.")
            else:
                mark("ready", "Serial e caminho óptico coincidem na PON revisada.",
                     target=[aid, serial, pid, slot, onu_id], evidence=[path["visited"],path["edges"]])
        seen.add(key)
    return plan


def counts(plan):
    states = Counter(row["state"] for row in plan)
    return {key: states[key] for key in STATES}


def summary(row):
    return {key:row[key] for key in ("id","olt_id","pon_ids","manufacturer","counts","created_at","reviewed_at","applied_at")}


def page(row, state, offset, limit):
    results = row["review"]
    if state:
        results = [result for result in results if result["state"] == state]
    return {**summary(row), "stamp": row["stamp"], "total": len(results),
            "items": [{k:v for k,v in result.items() if k not in {"target","evidence"}}
                      for result in results[offset:offset+limit]]}


def get_batch(db, batch_id, lock=False):
    sql = "SELECT * FROM noc.onu_import_batch WHERE id=%s" + (" FOR UPDATE" if lock else "")
    batch = db.execute(sql,(batch_id,)).fetchone()
    if not batch:
        raise HTTPException(404,"Lote não encontrado.")
    return batch


def record_audit(db, request, action, batch_id, result):
    audit_operation(db, request.state.account.get("id"), action, 200, request.state.request_id,
                    "onu_import_batch", batch_id, result)


@router.get("/scope")
def scope(db: Database, olt_id: Id | None = None):
    if olt_id:
        return {"ports":db.execute(PORTS,(olt_id,)).fetchall()}
    return {"olts":db.execute("""SELECT id, code FROM noc.asset WHERE kind='olt' AND deleted_at IS NULL
                                 ORDER BY code, id LIMIT 2000""").fetchall()}


@router.get("")
def recent(db: Database, before: Id = 2**53-1):
    return {"items": db.execute("""SELECT id, olt_id, pon_ids, manufacturer, counts, created_at, reviewed_at, applied_at
                                  FROM noc.onu_import_batch WHERE id<%s ORDER BY id DESC LIMIT 25""",(before,)).fetchall()}


@router.get("/{batch_id}")
def detail(batch_id: Id, db: Database, state: Status | None = None, offset: PageOffset = 0, limit: PageSize = 50):
    return page(get_batch(db,batch_id),state,offset,limit)


@router.post("", status_code=201)
def preview(data: ImportRequest, db: Database, request: Request):
    try:
        rows = read_report(data.report, data.manufacturer, data.delimiter, data.columns)
    except ReportError as error:
        raise HTTPException(422,str(error)) from None
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
    db.execute("SET LOCAL statement_timeout='12s'")
    selected = sorted(set(data.pon_ids))
    allowed = {p["id"] for p in db.execute(PORTS,(data.olt_id,)).fetchall()}
    if not set(selected) <= allowed:
        raise HTTPException(422,"Selecione apenas portas PON ativas pertencentes à OLT.")
    review = assess(db,data.olt_id,set(selected),rows)
    saved = db.execute("""INSERT INTO noc.onu_import_batch (olt_id,pon_ids,manufacturer,report_rows,review,counts,stamp)
                           VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
                       (data.olt_id,selected,data.manufacturer,Jsonb(rows),Jsonb(review),Jsonb(counts(review)),fresh_stamp())).fetchone()
    record_audit(db,request,"onu_import_preview",saved["id"],saved["counts"])
    return page(saved,None,0,50)


@router.post("/{batch_id}/reprocess")
def reprocess(batch_id: Id, db: Database, request: Request):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
    db.execute("SET LOCAL statement_timeout='12s'")
    batch = get_batch(db,batch_id,True)
    review = assess(db,batch["olt_id"],set(batch["pon_ids"]),batch["report_rows"])
    saved = db.execute("""UPDATE noc.onu_import_batch SET review=%s,counts=%s,stamp=%s,reviewed_at=now()
                           WHERE id=%s RETURNING *""",(Jsonb(review),Jsonb(counts(review)),fresh_stamp(),batch_id)).fetchone()
    record_audit(db,request,"onu_import_reprocess",batch_id,saved["counts"])
    return page(saved,None,0,50)


@router.post("/{batch_id}/apply")
def apply(batch_id: Id, data: Confirm, db: Database, request: Request):
    db.execute("SET LOCAL lock_timeout='5s'")
    db.execute("SET LOCAL statement_timeout='12s'")
    try:
        batch = get_batch(db,batch_id,True)
        if (not batch["stamp"] or not secrets.compare_digest(batch["stamp"],data.stamp)
            or batch["reviewed_at"] < datetime.now(timezone.utc)-timedelta(hours=24)):
            raise HTTPException(409,"Confirmação usada ou vencida. Reprocesse o lote.")
        lock_topology(db)
        db.execute("SELECT pg_advisory_xact_lock(821004)")
        db.execute("LOCK TABLE noc.asset, noc.port IN SHARE ROW EXCLUSIVE MODE")
        review = assess(db,batch["olt_id"],set(batch["pon_ids"]),batch["report_rows"])
        if plan_stamp(review) != plan_stamp(batch["review"]):
            raise HTTPException(409,"Inventário mudou após a prévia. Reprocesse e revise o lote novamente.")
        ready = [result for result in review if result["state"]=="ready"]
        if not ready:
            raise HTTPException(409,"Não há novos registros elegíveis neste lote.")
        writes = list(zip(*(result["target"] for result in ready)))
        new = db.execute("""INSERT INTO noc.onu_registration (onu_asset_id,serial,pon_port_id,slot,onu_id)
                            SELECT * FROM unnest(%s::bigint[],%s::text[],%s::bigint[],%s::int[],%s::int[])
                            ON CONFLICT DO NOTHING""", tuple(list(column) for column in writes)).rowcount
        if new != len(ready):
            raise HTTPException(409,"Registro concorrente identificado; nenhuma linha foi aplicada.")
        for result in ready:
            result.update(state="applied",detail="Registro local criado; equipamento não alterado.")
            result.pop("target")
            result.pop("evidence")
        saved = db.execute("""UPDATE noc.onu_import_batch SET review=%s,counts=%s,stamp=NULL,applied_at=now()
                               WHERE id=%s RETURNING *""",(Jsonb(review),Jsonb(counts(review)),batch_id)).fetchone()
        record_audit(db,request,"onu_import_apply",batch_id,saved["counts"])
        return page(saved,None,0,50)
    except (pg_errors.LockNotAvailable,pg_errors.DeadlockDetected,pg_errors.SerializationFailure):
        raise HTTPException(409,"Inventário em uso. Reprocesse e tente novamente.") from None
