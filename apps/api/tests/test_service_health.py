from time import time

import psycopg
from fastapi.testclient import TestClient

from app import operations
from app.main import app


def test_health_hides_connection_errors_and_does_not_cache(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")

    def unavailable():
        raise psycopg.OperationalError("sensitive internal diagnostic")

    monkeypatch.setattr(operations, "connect_database", unavailable)
    with TestClient(app) as api:
        response = api.get("/api/v1/noc/service-health")
        assert response.status_code == 503
        assert response.json()["database"]["status"] == "unavailable"
        assert "sensitive" not in response.text
        assert response.headers["Cache-Control"] == "no-store"


def test_zabbix_cache_stale_does_not_mark_application_down(monkeypatch):
    from contextlib import nullcontext

    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    monkeypatch.setattr(operations, "connect_database", lambda: nullcontext(None))
    monkeypatch.setattr(operations, "schema_status", lambda _: {"ready": True, "version": operations.SCHEMA_REQUIRED})
    monkeypatch.setattr(operations, "checkpoint", lambda _: {
        "mode": "live", "last_success": int(time()) - 181, "failure": "sensitive worker diagnostic",
    })
    with TestClient(app) as api:
        response = api.get("/api/v1/noc/service-health")
        assert response.status_code == 200
        assert response.json()["status"] == "ready"
        assert response.json()["zabbix_cache"]["status"] == "stale"
        assert "sensitive" not in response.text
