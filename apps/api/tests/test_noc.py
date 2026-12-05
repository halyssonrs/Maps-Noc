import os
import secrets

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app import noc_dashboard
from app.accounts import manage
from app.db import connect_database
from app.main import app
from app.security import cookie_name, hasher
from app.zabbix_worker import sync_once


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 007.")
path = "/api/v1/noc/stream"


@pytest.fixture
def noc(monkeypatch):
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    monkeypatch.setattr(noc_dashboard, "interval", 0.15)
    monkeypatch.setattr(app.state, "noc_cache", noc_dashboard.SnapshotCache(), raising=False)
    sync_once("demo")


def test_stream_refreshes_optical_impact_and_preserves_pppoe(noc):
    with connect_database() as db:
        output = db.execute(
            "SELECT p.id FROM noc.port p JOIN noc.asset a ON a.id = p.asset_id WHERE a.code = 'CTO-DEMO-01' AND p.label = 'OUT-1'"
        ).fetchone()["id"]
        edges = db.execute(
            """SELECT e.id, e.upstream_port_id FROM noc.optical_edge e JOIN noc.port p ON p.id = e.downstream_port_id
               JOIN noc.asset a ON a.id = p.asset_id WHERE a.code IN ('ONT-DEMO-01', 'ONT-DEMO-02') ORDER BY a.code"""
        ).fetchall()
        splitter = db.execute(
            """INSERT INTO noc.asset (code, kind, geom)
               VALUES ('SPLIT-NOC-TEST', 'splitter', ST_SetSRID(ST_MakePoint(-46.6, -23.55), 4326)) RETURNING id"""
        ).fetchone()["id"]
        ports = db.execute(
            """INSERT INTO noc.port (asset_id, label, kind, direction) VALUES
               (%s, 'IN', 'optical', 'in'), (%s, 'OUT-1', 'optical', 'out'), (%s, 'OUT-2', 'optical', 'out')
               RETURNING id""", (splitter, splitter, splitter),
        ).fetchall()
        entrance, first, second = [row["id"] for row in ports]
        for edge, endpoint in zip(edges, (first, second), strict=True):
            db.execute("UPDATE noc.optical_edge SET upstream_port_id = %s WHERE id = %s", (endpoint, edge["id"]))
        internal = db.execute(
            """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind) VALUES
               (%s, %s, 'patch'), (%s, %s, 'split'), (%s, %s, 'split') RETURNING id""",
            (output, entrance, entrance, first, entrance, second),
        ).fetchall()
    try:
        with TestClient(app) as client, client.websocket_connect(path) as ws:
            initial = ws.receive_json()
            assert initial["type"] == "snapshot"
            assert initial["sites"] and {"online", "offline", "stale"}.issubset({row["state"] for row in initial["sessions"]})
            assert len(initial["alarms"]) == 1
            assert initial["backbone"][0]["rx_bps"] == 32_000_000_000
            assert not any(onu["affected"] for onu in initial["onus"])
            assert "demo01@example.test" not in str(initial)
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_item SET value = '2' WHERE host_id = 'demo:1' AND key = 'pon.state[0/1/0]'")
            for _ in range(6):
                updated = ws.receive_json()
                if any(onu["affected"] for onu in updated["onus"]):
                    break
            assert sum(onu["affected"] for onu in updated["onus"]) == 3
            cto = next(row for row in updated["ctos"] if row["code"] == "CTO-DEMO-01")
            assert len(cto["onus"]) == 2
            assert updated["sessions"] == initial["sessions"]
            assert "affected" in updated["asset_states"].values()
    finally:
        with connect_database() as db:
            db.execute("DELETE FROM noc.optical_edge WHERE id = ANY(%s)", ([row["id"] for row in internal],))
            for edge in edges:
                db.execute("UPDATE noc.optical_edge SET upstream_port_id = %s WHERE id = %s", (edge["upstream_port_id"], edge["id"]))
            db.execute("DELETE FROM noc.port WHERE asset_id = %s", (splitter,))
            db.execute("DELETE FROM noc.asset WHERE id = %s", (splitter,))
        sync_once("demo")


def test_production_stream_requires_origin_role_and_valid_session(noc, monkeypatch):
    origin = "https://noc.example.test"
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", origin)
    password = secrets.token_urlsafe(20)
    users = {role: role + "-" + secrets.token_hex(6) for role in ("viewer", "operator")}
    with connect_database() as db:
        for role, username in users.items():
            manage(db, username, "create", role, hasher.hash(password))
    with TestClient(app, base_url=origin) as client:
        for role, username in users.items():
            login = client.post("/api/v1/auth/login", headers={"Origin": origin}, json={"username": username, "password": password})
            assert login.status_code == 200
            cookie = { "Cookie": f"{cookie_name}={login.cookies[cookie_name]}" }
            for origin_value in (origin, "https://foreign.example.test"):
                headers = {**cookie, "Origin": origin_value}
                if role == "viewer" or origin_value != origin:
                    with pytest.raises(WebSocketDisconnect) as denied, client.websocket_connect(path, headers=headers):
                        pytest.fail("WebSocket unexpectedly authorized")
                    assert denied.value.code == 1008
                else:
                    with client.websocket_connect(path, headers=headers) as ws:
                        assert ws.receive_json()["type"] == "snapshot"
                        with connect_database() as db:
                            manage(db, username, "disable")
                        with pytest.raises(WebSocketDisconnect) as closed:
                            ws.receive_json()
                        assert closed.value.code == 1008


def test_accounting_summary_prefers_open_record_and_keeps_absent_unknown(monkeypatch):
    from app import radius_sources
    from app.radius import subscriber_states

    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "postgres")
    monkeypatch.setattr(radius_sources, "secret", lambda _: os.environ["SOUL_DATABASE_URL"])
    with connect_database() as db:
        db.execute(
            """CREATE TABLE public.radacct (
                acctuniqueid text, username text, nasipaddress text, acctstarttime timestamptz,
                acctstoptime timestamptz, acctupdatetime timestamptz, acctsessiontime int
            )"""
        )
        db.execute(
            """INSERT INTO public.radacct VALUES
               ('demo1', 'pppoe1@example.test', NULL, now() - interval '2 hours', NULL, now(), 7200),
               ('demo2', 'pppoe1@example.test', NULL, now() - interval '12 minutes', now(), now(), 720),
               ('demo3', 'pppoe2@example.test', NULL, now() - interval '1 hour', now(), now(), 3600)"""
        )
    try:
        result, state = subscriber_states({"pppoe1@example.test", "pppoe2@example.test", "missing@example.test"})
        assert state == "ok"
        assert result == {"pppoe1@example.test": "online", "pppoe2@example.test": "offline"}
    finally:
        with connect_database() as db:
            db.execute("DROP TABLE public.radacct")
