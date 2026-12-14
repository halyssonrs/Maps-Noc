"""Scheduled maintenance is metadata only. No source or device writes."""
from datetime import datetime, timezone
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from pydantic import Field, StrictBool, StringConstraints, field_validator

from .db import database
from .schemas import InventoryModel, Key
from .security import audit_operation, enabled

router = APIRouter(prefix="/maintenance", tags=["Manutenção programada"])
Database = Annotated[Connection, Depends(database, scope="function")]
Scope = Literal["pop", "olt", "pon", "backbone"]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=240)]
TARGETS = {
    "pop": "SELECT code AS label FROM noc.site WHERE id=%s AND deleted_at IS NULL",
    "olt": "SELECT code AS label FROM noc.asset WHERE id=%s AND kind='olt' AND deleted_at IS NULL",
    "pon": """SELECT a.code || ' / ' || p.label AS label FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
              WHERE p.id=%s AND p.kind='pon' AND a.kind='olt' AND a.deleted_at IS NULL""",
    "backbone": "SELECT code AS label FROM noc.backbone_link WHERE id=%s",
}
COLUMNS = """id, scope, target_id, target_label, starts_at, ends_at, reason, suppress_telegram,
             created_at, cancelled_at, cancellation_reason"""
LIMIT = 100
# Serialize create/cancel with incident evaluation. Keeps window decisions and
# cancellation audit ordered, but never locks notification delivery/network I/O.
WINDOW_LOCK = 821028


class CreateWindow(InventoryModel):
    scope: Scope
    target_id: Key
    starts_at: datetime
    ends_at: datetime
    reason: Reason
    suppress_telegram: StrictBool = False
    confirmed: Literal[True]

    @field_validator("starts_at", "ends_at", mode="before")
    @classmethod
    def timezone_required(cls, value):
        if not isinstance(value, str):
            raise ValueError("Informe data ISO 8601 com fuso.")
        return value


class CancelWindow(InventoryModel):
    reason: Reason
    confirmed: Literal[True]


def actor_id(request, *, require_session=False):
    account = request.state.account
    if account.get("role") != "admin":
        raise HTTPException(403, "Apenas administradores gerenciam janelas.")
    if not enabled() and not require_session:
        return None
    if not enabled() or not account.get("id"):
        raise HTTPException(403, "Alterações exigem uma sessão administrativa autenticada.")
    return account["id"]


def state(row, now):
    if row["cancelled_at"] is not None:
        return "cancelled"
    if now < row["starts_at"]:
        return "scheduled"
    return "active" if now < row["ends_at"] else "ended"


def add_state(row, now):
    return {**row, "state": state(row, now)}


def active_windows(db, now):
    # Supports a rolling upgrade and the disposable pre-045 test fixtures.
    # Unavailable metadata never classifies cases as expected/suppressed.
    if not db.execute("SELECT to_regclass('noc.maintenance_window') AS windows").fetchone()["windows"]:
        return []
    return db.execute(f"""SELECT {COLUMNS} FROM noc.maintenance_window
                         WHERE cancelled_at IS NULL AND starts_at <= %s AND ends_at > %s
                         ORDER BY id LIMIT %s""", (now, now, LIMIT)).fetchall()


def matching_windows(windows, *, pon_id, olt_id, site_id):
    scopes = {"pon": pon_id, "olt": olt_id, "pop": site_id}
    return [row for row in windows if scopes.get(row["scope"]) == row["target_id"]]


def muted_until(db, ids, *, pon_id, olt_id, site_id):
    # Cancellation can shorten an already recorded hold, never prolong it.
    if not ids:
        return 0
    return db.execute("""SELECT coalesce(max(least(ends_at,coalesce(cancelled_at,ends_at))),0) AS deadline
                         FROM noc.maintenance_window WHERE id=ANY(%s) AND
                         ((scope='pon' AND target_id=%s) OR (scope='olt' AND target_id=%s)
                         OR (scope='pop' AND target_id=%s))""", (ids, pon_id, olt_id, site_id)).fetchone()["deadline"]


@router.get("")
def windows(db: Database, before: Annotated[int | None, Query(gt=0, le=2**63-1)] = None,
            history: bool = False):
    now = int(time())
    if history:
        rows = db.execute(f"""SELECT {COLUMNS} FROM noc.maintenance_window
                              WHERE (%s::bigint IS NULL OR id < %s)
                              ORDER BY id DESC LIMIT 51""", (before, before)).fetchall()
        return {"rows": [add_state(row, now) for row in rows[:50]], "next": rows[49]["id"] if len(rows) > 50 else None}
    rows = db.execute(f"""SELECT {COLUMNS} FROM noc.maintenance_window
                          WHERE cancelled_at IS NULL AND ends_at > %s
                          ORDER BY starts_at, id LIMIT %s""", (now, LIMIT)).fetchall()
    return {"rows": [add_state(row, now) for row in rows], "next": None}


@router.post("", status_code=201)
def create(data: CreateWindow, request: Request, db: Database):
    actor = actor_id(request, require_session=data.suppress_telegram)
    if data.starts_at.utcoffset() is None or data.ends_at.utcoffset() is None:
        raise HTTPException(422, "Informe um fuso explícito para o início e o fim.")
    try:
        start, end = (int(value.astimezone(timezone.utc).timestamp()) for value in (data.starts_at, data.ends_at))
    except (OverflowError, ValueError):
        raise HTTPException(422, "Datas inválidas.") from None
    db.execute("SELECT pg_advisory_xact_lock(%s)", (WINDOW_LOCK,))
    now = int(time())
    if not now <= start <= now + 90*86400 or not 60 <= end-start <= 7*86400:
        raise HTTPException(422, "Agende no futuro, em até 90 dias, com duração de 1 minuto a 7 dias.")
    if data.scope == "backbone" and data.suppress_telegram:
        raise HTTPException(422, "Backbone pode ser sinalizado, mas não tem avisos de incidente neste fluxo.")
    target = db.execute(TARGETS[data.scope], (data.target_id,)).fetchone()
    if not target:
        raise HTTPException(404, "Escopo não encontrado no inventário ativo.")
    if db.execute("SELECT count(*) AS count FROM noc.maintenance_window WHERE cancelled_at IS NULL AND ends_at>%s",
                  (now,)).fetchone()["count"] >= LIMIT:
        raise HTTPException(409, "Limite de janelas vigentes e futuras atingido.")
    if db.execute("""SELECT 1 FROM noc.maintenance_window WHERE scope=%s AND target_id=%s
                     AND cancelled_at IS NULL AND starts_at<%s AND ends_at>%s LIMIT 1""",
                  (data.scope, data.target_id, end, start)).fetchone():
        raise HTTPException(409, "Já há uma janela sobreposta para este alvo.")
    row = db.execute(f"""INSERT INTO noc.maintenance_window(scope,target_id,target_label,starts_at,ends_at,reason,
                        suppress_telegram,created_at,created_by) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING {COLUMNS}""",
                     (data.scope, data.target_id, target["label"], start, end, data.reason, data.suppress_telegram,
                      now, actor)).fetchone()
    audit_operation(db, actor, "maintenance_create", 201, request.state.request_id, "maintenance", row["id"],
                    {"scope": data.scope, "target_id": data.target_id, "suppress_telegram": data.suppress_telegram})
    return add_state(row, now)


@router.post("/{window_id}/cancel")
def cancel(window_id: Key, data: CancelWindow, request: Request, db: Database):
    actor = actor_id(request)
    db.execute("SELECT pg_advisory_xact_lock(%s)", (WINDOW_LOCK,))
    now = int(time())
    row = db.execute(f"""UPDATE noc.maintenance_window SET cancelled_at=%s,cancelled_by=%s,cancellation_reason=%s
                          WHERE id=%s AND cancelled_at IS NULL AND ends_at>%s
                            AND (NOT suppress_telegram OR %s::bigint IS NOT NULL) RETURNING {COLUMNS}""",
                     (now, actor, data.reason, window_id, now, actor)).fetchone()
    if not row:
        if actor is None and db.execute("SELECT 1 FROM noc.maintenance_window WHERE id=%s AND suppress_telegram",
                                       (window_id,)).fetchone():
            raise HTTPException(403, "Cancelar a supressão exige sessão administrativa autenticada.")
        raise HTTPException(409, "Janela não encontrada, encerrada ou já cancelada.")
    audit_operation(db, actor, "maintenance_cancel", 200, request.state.request_id, "maintenance", window_id)
    return add_state(row, now)
