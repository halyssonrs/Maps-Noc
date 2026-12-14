import logging
import os
import time
from collections import Counter as CountStates

import psycopg
from fastapi import APIRouter, HTTPException, Response
from fastapi.responses import JSONResponse
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest

from .db import connect_database
from .monitoring import checkpoint, status as monitoring_status
from .security import Database, access_control, category, enabled


router = APIRouter()
logger = logging.getLogger("soul.operations")
requests = Counter("soul_http_requests_total", "Solicitações HTTP da API", ("area", "status"))
latency = Histogram("soul_http_request_seconds", "Latência da API", ("area",))
audit_errors = Counter("soul_audit_errors_total", "Resultados de auditoria que falharam")
SCHEMA_REQUIRED = 47
STARTED_AT = time.monotonic()
db_ready = Gauge("soul_database_ready", "Banco acessível e migração operacional presente")
zabbix_age = Gauge("soul_zabbix_age_seconds", "Tempo desde a última coleta esperada do Zabbix")
zabbix_error = Gauge("soul_zabbix_failed", "Falha da última tentativa de coleta esperada")


def schema_status(db):
    db.execute("SET LOCAL statement_timeout = '2s'")
    row = db.execute(
        """SELECT max(version) AS version,
                  COALESCE(bool_or(version = %s), false) AS ready
           FROM noc.schema_migration""",
        (SCHEMA_REQUIRED,),
    ).fetchone()
    return row


def readiness():
    with connect_database() as db:
        return schema_status(db)["ready"]


@router.get("/api/v1/noc/service-health")
def service_health():
    """Local health only: never starts a collection or returns upstream errors."""
    database = {"status": "unavailable", "schema_version": None, "required_version": SCHEMA_REQUIRED}
    zabbix = {"status": "unavailable", "last_success": None}
    try:
        with connect_database() as db:
            schema = schema_status(db)
            database.update(status="ready" if schema["ready"] else "migration_required", schema_version=schema["version"])
            if schema["ready"]:
                sync = checkpoint(db)
                if sync and sync["last_success"]:
                    at = sync["last_success"]
                    zabbix.update(status="stale" if sync["failure"] or not 0 <= time.time() - at <= 180 else "fresh",
                                  last_success=at, mode=sync["mode"])
    except (psycopg.Error, OSError):
        pass
    is_ready = database["status"] == "ready"
    return JSONResponse({
        "status": "ready" if is_ready else "unavailable", "api": "running",
        "uptime_seconds": int(time.monotonic() - STARTED_AT), "database": database,
        "zabbix_cache": zabbix,
    }, status_code=200 if is_ready else 503)


@router.get("/internal/ready", include_in_schema=False)
def ready():
    try:
        if readiness():
            return {"status": "ready"}
    except (psycopg.Error, OSError):
        pass
    raise HTTPException(503, "Banco ou migrações indisponíveis.")


@router.get("/internal/metrics", include_in_schema=False)
def scrape():
    try:
        db_ready.set(int(readiness()))
        if os.getenv("SOUL_EXPECT_ZABBIX") == "true":
            with connect_database() as db:
                sync = db.execute("SELECT last_success, failure FROM noc.zabbix_sync").fetchone()
                zabbix_age.set(max(0, time.time() - sync["last_success"]) if sync["last_success"] else float("inf"))
                zabbix_error.set(int(bool(sync["failure"])))
    except (psycopg.Error, OSError):
        db_ready.set(0)
    return Response(generate_latest(), headers={"Content-Type": CONTENT_TYPE_LATEST})


async def observe(request, call_next):
    path = request.url.path
    if not path.startswith("/api/v1/"):
        return await call_next(request)
    start = time.monotonic()
    try:
        response = await access_control(request, call_next)
    except Exception as error:
        if not enabled():
            raise
        logger.error("Falha da API (%s), requisição %s.", type(error).__name__, request.state.request_id)
        response = JSONResponse({"detail": "Falha interna."}, status_code=500, headers={
            "Cache-Control": "no-store", "X-Request-ID": str(request.state.request_id),
        })
    if getattr(request.state, "audit_error", False):
        audit_errors.inc()
        logger.error("Falha ao registrar resultado de auditoria da requisição %s.", request.state.request_id)
    area = category(path)
    requests.labels(area, str(response.status_code)).inc()
    latency.labels(area).observe(time.monotonic() - start)
    return response


@router.get("/api/v1/auth/overview")
def overview(db: Database):
    data = monitoring_status(db)
    return {
        "states": CountStates(asset["status"] for asset in data["assets"]),
        "last_success": data["sync"]["last_success"],
        "collection_failed": bool(data["sync"]["failure"]),
    }
