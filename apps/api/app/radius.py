import os
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from .radius_sources import SOURCES


router = APIRouter(prefix="/api/v1/radius", tags=["RADIUS Accounting"])


class SessionQuery(BaseModel):
    username: str | None = Field(default=None, min_length=1, max_length=253)
    active: bool = True
    limit: int = Field(default=25, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


def timestamp(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime):
        raise ValueError("Data inválida")
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def normalize(row, cutoff, now):
    start = timestamp(row["started"])
    stop = timestamp(row["stopped"]) if row["stopped"] is not None else None
    last = timestamp(row["updated"]) if row["updated"] is not None else start
    if start > now or last > now or last < start or stop is not None and not start <= stop <= now:
        raise ValueError("Intervalo inválido")
    state = "closed" if stop else "stale" if last < cutoff else "active"
    seconds = row["seconds"]
    if seconds is None:
        seconds = int(((stop or last) - start).total_seconds())
    if int(seconds) < 0 or not row["id"] or not row["username"]:
        raise ValueError("Sessão inválida")
    return {"id": str(row["id"]), "username": row["username"], "nas": str(row["nas"]) if row["nas"] else None,
            "started": start, "stopped": stop, "last_seen": stop or last, "seconds": int(seconds), "state": state}


@router.post("/sessions")
def sessions(query: SessionQuery, response: Response):
    response.headers["Cache-Control"] = "no-store"
    mode = os.getenv("SOUL_RADIUS_SOURCE", "disabled")
    try:
        now = datetime.now(UTC)
        freshness = int(os.getenv("SOUL_RADIUS_MAX_AGE_SECONDS", "900"))
        if freshness < 1:
            raise ValueError("Janela inválida")
        cutoff = now - timedelta(seconds=freshness)
        rows = SOURCES[mode](query, query.limit + 1, cutoff)
        observed = datetime.now(UTC)
        records = [normalize(row, cutoff, observed) for row in rows]
        if any((query.active and row["state"] != "active") or
               (query.username and row["username"] != query.username) for row in records):
            raise ValueError("A origem não aplicou os filtros")
    except Exception:
        raise HTTPException(503, "Dados de Accounting indisponíveis. Verifique a fonte configurada.") from None
    return {"source": mode, "observed_at": observed, "sessions": records[:query.limit],
            "has_more": len(records) > query.limit}


def subscriber_states(usernames):
    records, quality = subscriber_observations(usernames)
    return {username: row["state"] for username, row in records.items()}, quality


def subscriber_observations(usernames):
    from .radius_sources import SUMMARIES

    mode = os.getenv("SOUL_RADIUS_SOURCE", "disabled")
    if mode == "disabled":
        return {}, "disabled"
    if not usernames:
        return {}, "ok"
    try:
        now = datetime.now(UTC)
        cutoff = now - timedelta(seconds=int(os.getenv("SOUL_RADIUS_MAX_AGE_SECONDS", "900")))
        closed_cutoff = now - timedelta(seconds=int(os.getenv("SOUL_NOC_OFFLINE_MAX_AGE_SECONDS", "86400")))
        rows = SUMMARIES[mode](usernames)
        observed = datetime.now(UTC)
        output = {}
        for row in rows:
            try:
                record = normalize(row, cutoff, observed)
            except (TypeError, ValueError, KeyError):
                continue
            state = {
                "active": "online",
                "stale": "stale",
                "closed": "offline" if record["last_seen"] >= closed_cutoff else "stale",
            }[record["state"]]
            output[record["username"]] = {"state": state, "observed_at": int(record["last_seen"].timestamp()),
                                          "nas": record["nas"]}
        return output, "ok"
    except Exception:
        return {}, "unavailable"
