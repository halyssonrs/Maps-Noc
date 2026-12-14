import asyncio
import json
import logging
import os
from time import monotonic, time
from typing import Annotated, Literal
from uuid import uuid4

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from pydantic import Field, StringConstraints, model_validator
from starlette.concurrency import run_in_threadpool

from .db import connect_database, database
from .monitoring import BINDINGS, checkpoint
from .incident_lab import Scenario, replay
from .maintenance import active_windows, router as maintenance_router
from .incident_store import incident_history, read_incidents
from .noc_locator import source_mode
from .noc_snapshot import collect
from .schemas import InventoryModel, Key
from .security import audit, cookie_name, enabled, session_account


router = APIRouter(prefix="/api/v1/noc", tags=["Painel NOC"])
router.include_router(maintenance_router)
logger = logging.getLogger("soul.noc")
Database = Annotated[psycopg.Connection, Depends(database, scope="function")]
interval = 10


def dashboard_frame():
    data = collect(connect_database)
    mode = data["localization"]["mode"]
    with connect_database() as db:
        data["incidents"] = read_incidents(db, mode)
        data["maintenance_at"] = int(time())
        data["maintenance"] = active_windows(db, data["maintenance_at"])
    return data


@router.get("/incidents/history")
def history(db: Database, status: Literal["all", "open", "resolved"] = "all",
            before: Key | None = None, site_id: Key | None = None, olt_id: Key | None = None,
            pon_id: Key | None = None, city: Annotated[str | None, Query(max_length=150)] = None,
            cto: Annotated[str | None, Query(max_length=150)] = None,
            cable: Annotated[str | None, Query(max_length=150)] = None,
            opened_from: Annotated[int | None, Query(ge=0)] = None,
            opened_to: Annotated[int | None, Query(ge=0)] = None,
            limit: Annotated[int, Query(ge=1, le=100)] = 30):
    if opened_from is not None and opened_to is not None and opened_from >= opened_to:
        raise HTTPException(422, "Período de abertura inválido.")
    mode = source_mode(checkpoint(db)["mode"], os.getenv("SOUL_RADIUS_SOURCE", "disabled"))
    return incident_history(db, mode, status=status, before=before, site_id=site_id,
                            olt_id=olt_id, pon_id=pon_id, city=city, cto=cto, cable=cable,
                            opened_from=opened_from, opened_to=opened_to, limit=limit)


@router.get("/incidents/lab")
def incident_lab(scenario: Scenario = "partial"):
    return replay(scenario)


@router.get("/incidents/{incident_id}")
def incident_detail(incident_id: Key, db: Database):
    mode = source_mode(checkpoint(db)["mode"], os.getenv("SOUL_RADIUS_SOURCE", "disabled"))
    found = read_incidents(db, mode, incident_id=incident_id)
    if not found:
        raise HTTPException(404, "Incidente não encontrado neste modo de operação.")
    return found[0]


class SnapshotCache:
    """One collection per interval and API process, regardless of browser count."""

    def __init__(self):
        self.frame = None
        self.next_at = 0.0
        self.pending = None

    async def refresh(self):
        try:
            data = await run_in_threadpool(dashboard_frame)
            self.frame = json.dumps({"type": "snapshot", **data}, separators=(",", ":"), allow_nan=False)
        except Exception as error:
            logger.warning("Coleta do painel NOC indisponível (%s).", type(error).__name__)
            self.frame = '{"type":"unavailable"}'
        finally:
            self.next_at = monotonic() + interval
            self.pending = None
        return self.frame

    async def read(self):
        if self.pending:
            return await asyncio.shield(self.pending)
        if monotonic() >= self.next_at:
            self.pending = asyncio.create_task(self.refresh())
            return await asyncio.shield(self.pending)
        return self.frame


def permitted(token, request_id=None):
    if len(token) != 43:
        return False
    with connect_database() as db:
        account = session_account(db, token)
        allowed = bool(account and account["role"] in ("admin", "operator"))
        if account and request_id:
            audit(db, account["id"], "noc_stream", 101 if allowed else 403, request_id)
        return allowed


@router.websocket("/stream")
async def stream(socket: WebSocket):
    auth = enabled()
    token = socket.cookies.get(cookie_name, "")
    try:
        if auth and (not os.getenv("SOUL_PUBLIC_ORIGIN") or
                     socket.headers.get("origin") != os.getenv("SOUL_PUBLIC_ORIGIN") or
                     not await run_in_threadpool(permitted, token, uuid4())):
            await socket.close(code=1008)
            return
        cache = getattr(socket.app.state, "noc_cache", None)
        if cache is None:
            cache = socket.app.state.noc_cache = SnapshotCache()
        await socket.accept()
        while True:
            frame = await cache.read()
            # Revalidate after collection so revoked or expired sessions receive no new data.
            if auth and not await run_in_threadpool(permitted, token):
                await socket.close(code=1008)
                return
            await asyncio.wait_for(socket.send_text(frame), timeout=5)
            try:
                event = await asyncio.wait_for(socket.receive(), timeout=interval)
            except TimeoutError:
                continue
            if event["type"] == "websocket.receive":
                await socket.close(code=1008)
            return
    except (WebSocketDisconnect, OSError):
        return
    except (TimeoutError, psycopg.Error):
        await socket.close(code=1013)


class BackboneMapping(InventoryModel):
    host_id: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    rx_key: Annotated[str, StringConstraints(min_length=1, max_length=512)]
    tx_key: Annotated[str, StringConstraints(min_length=1, max_length=512)]
    unit: Literal["bps", "Bps", "Kbps", "Mbps", "Gbps"] = "bps"
    max_age_seconds: Annotated[int, Field(ge=30, le=86400)] = 300

    @model_validator(mode="after")
    def separate_directions(self):
        if self.rx_key == self.tx_key:
            raise ValueError("Use chaves distintas para recepção e transmissão.")
        return self


@router.put("/backbone/{link_id}", status_code=204)
def set_mapping(link_id: Key, mapping: BackboneMapping, db: Database):
    db.execute("SELECT pg_advisory_xact_lock(821004)")
    valid = db.execute(
        f"""SELECT 1 FROM noc.backbone_link l
            JOIN noc.port a ON a.id = l.port_a_id JOIN noc.port z ON z.id = l.port_z_id
            JOIN ({BINDINGS}) b ON b.asset_id IN (a.asset_id, z.asset_id)
            JOIN noc.zabbix_host h ON h.id = b.host_id
            WHERE l.id = %s AND b.host_id = %s
            AND (SELECT count(*) FROM noc.zabbix_item i WHERE i.host_id = h.id AND i.key IN (%s, %s)) = 2""",
        (link_id, mapping.host_id, mapping.rx_key, mapping.tx_key),
    ).fetchone()
    if not valid:
        raise HTTPException(422, "Informe um host vinculado a uma ponta do enlace e duas chaves Zabbix existentes.")
    db.execute(
        """INSERT INTO noc.backbone_monitor VALUES (%(link_id)s, %(host_id)s, %(rx_key)s, %(tx_key)s, %(unit)s, %(max_age_seconds)s)
           ON CONFLICT (link_id) DO UPDATE SET host_id = excluded.host_id, rx_key = excluded.rx_key,
               tx_key = excluded.tx_key, unit = excluded.unit, max_age_seconds = excluded.max_age_seconds""",
        {"link_id": link_id, **mapping.model_dump()},
    )
    return Response(status_code=204)


@router.delete("/backbone/{link_id}", status_code=204)
def remove_mapping(link_id: Key, db: Database):
    db.execute("DELETE FROM noc.backbone_monitor WHERE link_id = %s", (link_id,))
    return Response(status_code=204)
