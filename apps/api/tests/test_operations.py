import os
import secrets

import pytest
from fastapi.testclient import TestClient

from app import db as database
from app import security
from app.accounts import manage
from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 006.")
origin = "https://noc.example.test"


@pytest.fixture
def accounts(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", origin)
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    password = secrets.token_urlsafe(20)
    passwords = security.hasher.hash(password)
    accounts = {role: f"{role}-{secrets.token_hex(5)}" for role in ("viewer", "operator", "admin")}
    with database.connect_database() as db:
        for role, name in accounts.items():
            manage(db, name, "create", role, passwords)
        db.execute("DELETE FROM noc.login_attempt")
    try:
        yield accounts, password
    finally:
        with database.connect_database() as db:
            db.execute("DELETE FROM noc.operator_session WHERE account_id IN (SELECT id FROM noc.operator_account WHERE username=ANY(%s))", (list(accounts.values()),))
            db.execute("UPDATE noc.operator_account SET role='viewer', active=false WHERE username=ANY(%s)", (list(accounts.values()),))


def client():
    return TestClient(app, base_url=origin, headers={"Origin": origin}, follow_redirects=False)


def login(api, name, password):
    return api.post("/api/v1/auth/login", json={"username": name, "password": password})


def test_authentication_roles_csrf_private_responses_and_audit(accounts):
    users, password = accounts
    with client() as api:
        private = "/api/v1/inventory"
        assert api.get(private).status_code == 401
        assert api.get("/api/v1/health").status_code == 200
        assert api.get("/api/v1/noc/service-health").status_code == 401
        forged = api.post("/api/v1/auth/login", headers={"Origin": "https://foreign.example.test"},
                          json={"username": users["viewer"], "password": password})
        assert forged.status_code == 403
        signed = login(api, users["viewer"], password)
        assert signed.status_code == 200, signed.text
        assert all(flag in signed.headers["set-cookie"].lower() for flag in ("secure", "httponly", "samesite=strict"))
        assert signed.headers["cache-control"] == "no-store"
        summary = api.get("/api/v1/auth/overview")
        assert set(summary.json()) == {"states", "collection_failed", "last_success"}
        assert api.get("/api/v1/monitoring/status").status_code == 403
        assert api.get("/api/v1/noc/service-health").status_code == 403
        assert api.get(private).status_code == 403
        assert api.get("/api/v1/auth/audit").status_code == 403
        assert api.post("/api/v1/auth/logout").status_code == 204
        assert api.get("/api/v1/auth/session").status_code == 401

        assert login(api, users["operator"], password).status_code == 200
        assert api.get(private).status_code == 200
        assert api.get("/api/v1/correlation").status_code == 200
        health = api.get("/api/v1/noc/service-health")
        assert health.status_code == 200, health.text
        assert health.json()["database"]["status"] == "ready"
        assert health.json()["database"]["schema_version"] >= health.json()["database"]["required_version"]
        assert set(health.json()["zabbix_cache"]) <= {"status", "last_success", "mode"}
        assert health.headers["Cache-Control"] == "no-store"
        assert api.post("/api/v1/radius/sessions", json={"username": "demo01@example.test"}).status_code == 200
        assert api.post("/api/v1/monitoring/refresh").status_code == 403
        assert api.post("/api/v1/inventory/sites", headers={"Origin": "null"}, json={}).status_code == 403
        assert api.post("/api/v1/auth/logout").status_code == 204

        assert login(api, users["admin"], password).status_code == 200
        events = api.get("/api/v1/auth/audit").json()["events"]
        assert any(e["action"] == "snapshot" and e["outcome"] == "200" for e in events)
        assert any(e["outcome"] == "403" and e["username"] == users["viewer"] for e in events)
        assert all("password_hash" not in e for e in events)
        assert password not in str(events)
        assert "demo01@example.test" not in str(events)
        with database.connect_database() as db:
            manage(db, users["admin"], "password", password_hash=security.hasher.hash(secrets.token_urlsafe(20)))
        assert api.get(private).status_code == 401


def test_login_throttles_and_does_not_echo_secrets(accounts):
    users, password = accounts
    with client() as api:
        for _ in range(8):
            assert login(api, users["viewer"], password[::-1]).status_code == 401
        assert login(api, users["viewer"], password).status_code == 429
        response = login(api, f"inválido-{password}", password)
        assert response.status_code == 422
        assert password not in response.text
        metrics = api.get("/internal/metrics")
        assert "soul_database_ready 1.0" in metrics.text
        assert users["viewer"] not in metrics.text
