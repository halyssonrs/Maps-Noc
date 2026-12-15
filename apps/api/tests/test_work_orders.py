import base64
import io
import os

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from app.db import connect_database
from app.main import app
from app.security import can_access
from app.work_orders import safe_photo

BASE = "/api/v1/noc/work-orders"
DB = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável migrado.")


def jpeg_with_metadata():
    buffer = io.BytesIO()
    with Image.new("RGB", (20, 20), "blue") as image:
        exif = Image.Exif()
        exif[270] = "metadata-sintetica"
        image.save(buffer, format="JPEG", exif=exif)
    return base64.b64encode(buffer.getvalue()).decode()


def test_photo_is_reencoded_without_metadata():
    with Image.open(io.BytesIO(safe_photo(jpeg_with_metadata()))) as image:
        assert image.format == "JPEG" and image.size == (20, 20)
        assert not image.getexif()
    for invalid in ("???", base64.b64encode(b"<svg>not a photograph</svg>").decode(), "a" * 666668):
        with pytest.raises(HTTPException) as exc:
            safe_photo(invalid)
        assert exc.value.status_code == 422


@pytest.mark.parametrize("role,allowed", [("viewer", False), ("operator", True), ("admin", True)])
def test_work_order_policy(role, allowed):
    for method, path in (("GET", BASE), ("POST", BASE), ("POST", BASE + "/1/transition"),
                         ("GET", BASE + "/1/photos/2")):
        assert can_access(role, method, path) is allowed


def incidents():
    ids = []
    with connect_database() as db:
        scope = db.execute("SELECT nextval('noc.optical_incident_id_seq') AS n").fetchone()["n"] + 100000
        for mode in ("live", "demo"):
            row = db.execute(
                """INSERT INTO noc.optical_incident(source_mode,olt_id,pon_id,opened_at,evaluated_at,last_stop_at,
                   affected_onu_ids,details) VALUES (%s,%s,%s,1000,1100,1050,ARRAY[11,12]::bigint[],
                   '{"olt":"OLT fictícia","pon":"PON 1","site_code":"POP-T"}'::jsonb) RETURNING id""",
                (mode,scope,scope),
            ).fetchone()
            ids.append(row["id"])
    return ids


@DB
def test_work_order_lifecycle_and_telemetry_independence(monkeypatch):
    live, demo = incidents()
    real_dsn = os.getenv("SOUL_WORK_ORDER_TEST_API_DSN")
    if real_dsn:
        monkeypatch.setenv("SOUL_DATABASE_URL", real_dsn)
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    with TestClient(app) as client:
        assert client.post(BASE, json={"incident_id": demo, "title": "Teste de demonstração"}).status_code == 404
        body = {"incident_id": live, "title": "Atender rompimento fictício", "note": "Inspeção de rota"}
        created = client.post(BASE, json=body)
        assert created.status_code == 201, created.text
        work = created.json()
        assert work["status"] == "new" and work["team"] is None and work["revision"] == 1
        assert client.post(BASE, json=body).status_code == 409
        route = f"{BASE}/{work['id']}"
        assert client.get(BASE, params={"incident_id": live}).json()["rows"][0]["id"] == work["id"]

        def change(path, expected=200, **values):
            nonlocal work
            response = client.post(f"{route}/{path}", json={"revision": work["revision"], **values})
            assert response.status_code == expected, response.text
            if expected == 200:
                work = response.json()

        change("transition", expected=409, status="resolved", note="Ainda não atendida", confirmed=True)
        change("transition", status="acknowledged")
        assert work["acknowledged_at"]
        change("transition", expected=422, status="in_progress")
        change("assign", team="Equipe fictícia")
        assert work["team"] == "Equipe fictícia"
        change("transition", status="in_progress")
        assert work["started_at"]
        stale = client.post(f"{route}/assign", json={"revision": 1, "team": "Outro time"})
        assert stale.status_code == 409
        change("evidence", kind="measurement", note="Medição em CTO fictícia", measured_dbm=-22.37, wavelength_nm=1490)
        change("evidence", expected=422, kind="measurement", note="Inválido", measured_dbm=-150, wavelength_nm=1490)
        change("evidence", expected=422, kind="photo", note="Inválido", photo_base64="???")
        change("evidence", kind="note", note="Aguardando inspeção")
        for _ in range(5):
            change("evidence", kind="photo", note="Caixa de teste", photo_base64=jpeg_with_metadata())
        change("evidence", expected=409, kind="photo", note="Acima do limite", photo_base64=jpeg_with_metadata())
        change("transition", expected=422, status="resolved")
        change("transition", status="resolved", note="Fusão refeita e medição registrada", confirmed=True)
        assert work["closed_at"] and work["telemetry_resolved_at"] is None
        change("assign", expected=409, team="Equipe substituta")
        detail = client.get(route).json()
        assert len(detail["events"]) == 12
        assert detail["order"]["status"] == "resolved"
        assert next(event["measured_dbm"] for event in detail["events"] if event["kind"] == "measurement") == -22.37
        photo = next(event for event in detail["events"] if event["has_photo"])
        assert "photo_jpeg" not in photo
        result = client.get(f"{route}/photos/{photo['id']}")
        assert result.status_code == 200 and result.headers["content-type"] == "image/jpeg"
        assert "no-store" in result.headers["cache-control"]
        with Image.open(io.BytesIO(result.content)) as image:
            assert not image.getexif()
        assert client.get(f"{BASE}/{work['id'] + 1}/photos/{photo['id']}").status_code == 404
    with connect_database() as db:
        telemetry = db.execute("SELECT resolved_at FROM noc.optical_incident WHERE id=%s", (live,)).fetchone()
        assert telemetry["resolved_at"] is None
        audit = db.execute(
            "SELECT action,details FROM noc.audit_event WHERE entity_type='work_order' AND entity_id=%s",
            (work["id"],),
        ).fetchall()
        assert len(audit) == 12
        assert all(set(r["details"]) <= {"event_id", "status"} for r in audit)


@DB
def test_database_guard_rejects_demo_incident():
    import psycopg
    _, demo = incidents()
    with connect_database() as db:
        with pytest.raises(psycopg.errors.CheckViolation), db.transaction():
            db.execute("INSERT INTO noc.work_order (incident_id,title) VALUES (%s,%s)", (demo, "Inválida"))
