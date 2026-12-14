import os
import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app import incident_heatmap as heatmap
from app.db import connect_database
from app.incident_store import observed_cto_ids, persist
from app.main import app
from app.security import can_access

URL = "/api/v1/noc/incidents/heatmap"
requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável PostgreSQL/PostGIS.")


def box(cid, status="affected", offline=2):
    return {"id": cid, "status": status, "offline": offline}


def impact(*boxes, available=True, active=True, now=1000):
    return {"active": active, "kind": "pon_down", "at": now, "radius_available": available,
            "total": 4, "offline": 2, "online": 0, "unknown": 2, "ctos": boxes}


def test_heatmap_access_and_evidence_contract():
    assert can_access("admin", "GET", URL)
    assert can_access("operator", "GET", URL)
    assert not can_access("viewer", "GET", URL)
    assert not can_access("operator", "POST", URL)
    assert observed_cto_ids(impact(box(1), box(1), box(2, "mixed"), box(3, "potential"),
                                   box(4, "affected", 0), box("7"))) == {1, 2}
    assert observed_cto_ids(impact(box(1), available=False)) == set()


def fixture_cto(db, tag, x, *, archived=False, y=-23.55):
    pole_id = db.execute("""INSERT INTO noc.asset (code, kind, geom)
                          VALUES (%s, 'pole', ST_SetSRID(ST_MakePoint(%s,%s),4326)) RETURNING id""",
                         (tag + "-POLE", x, y)).fetchone()["id"]
    a = db.execute("""INSERT INTO noc.asset (code, kind, mount_id, geom, deleted_at)
                     VALUES (%s, 'cto', %s, ST_SetSRID(ST_MakePoint(%s,%s),4326),
                             CASE WHEN %s THEN clock_timestamp() ELSE NULL END) RETURNING id""",
                   (tag, pole_id, x, y, archived)).fetchone()["id"]
    return a


def incident(db, mode, stamp, details, scope):
    return db.execute("""INSERT INTO noc.optical_incident
                         (source_mode, olt_id, pon_id, opened_at, evaluated_at, last_stop_at, resolved_at, affected_onu_ids, details)
                         VALUES (%s, %s, %s, %s, %s, %s, %s, ARRAY[1,2]::bigint[], %s) RETURNING id""",
                      (mode, scope, scope, stamp, stamp, stamp, stamp, Jsonb(details))).fetchone()["id"]


@requires_db
def test_heatmap_route_deduplicates_and_isolates_configured_source_modes(monkeypatch):
    tag = "HEAT-" + uuid4().hex[:10]
    scope = 20000000 + int(tag[5:11], 16)
    with connect_database() as db:
        # Leave previously created synthetic incidents outside the query period,
        # including on repeat runs under a role without DELETE.
        latest = db.execute("SELECT max(opened_at) AS latest FROM noc.optical_incident").fetchone()["latest"]
        now = max(int(time.time()), latest or 0) + 100 * 86400
        monkeypatch.setattr(heatmap, "time", lambda: now)
        live = fixture_cto(db, tag + "-LIVE", -46.62)
        demo = fixture_cto(db, tag + "-DEMO", -46.63)
        potential = fixture_cto(db, tag + "-POTENTIAL", -46.64)
        archived = fixture_cto(db, tag + "-ARCHIVED", -46.65, archived=True)
        placeholder = fixture_cto(db, tag + "-PLACEHOLDER", 0, y=0)
        original = db.execute("SELECT mode FROM noc.zabbix_sync").fetchone()["mode"]
        db.execute("UPDATE noc.zabbix_sync SET mode = 'live'")
        incident(db, "live", now - 120, {
            "impact": impact(box(live), box(live), box(potential, "potential"), box(archived), box(placeholder), box(99999999999)),
            "observed_cto_ids": [live, live], "historical_ctos": ["PPPoE-TESTE-NAO-EXPOSTO"],
        }, scope)
        incident(db, "live", now - 60, {"impact": impact(box(live, "mixed"))}, scope)
        incident(db, "live", now - 40, {"impact": impact(box(potential), available=False)}, scope)
        incident(db, "live", now - 30, {"impact": {"radius_available": True, "ctos": {"id": live}}}, scope)
        incident(db, "live", now - 8 * 86400, {"observed_cto_ids": [live]}, scope)
        incident(db, "live", now + 1, {"impact": impact(box(potential))}, scope)
        incident(db, "demo", now - 20, {"impact": impact(box(demo))}, scope)
    try:
        monkeypatch.setenv("SOUL_RADIUS_SOURCE", "postgres")
        with TestClient(app) as http:
            result = http.get(URL, params={"days": 7, "mode": "demo"})
            assert result.status_code == 200, result.text
            data = result.json()
            assert data["mode"] == "live" and data["available"] is True
            assert data["incidents_considered"] == 4
            assert data["incidents_mapped"] == 2
            assert data["incidents_without_observed_cto"] == 2
            assert data["unplaced_associations"] == 3
            assert data["geojson"]["features"] == [{
                "type": "Feature", "id": live, "geometry": {"type": "Point", "coordinates": [-46.62, -23.55]},
                "properties": {"cto_id": live, "code": tag + "-LIVE", "incident_count": 2, "mode": "live"},
            }]
            assert "PPPoE-TESTE" not in result.text
            assert http.get(URL, params={"days": 30}).json()["geojson"]["features"][0]["properties"]["incident_count"] == 3
            assert http.get(URL, params={"days": 8}).status_code == 422

            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_sync SET mode = 'demo'")
            mixed = http.get(URL).json()
            assert mixed["mode"] == "mixed" and not mixed["available"] and not mixed["geojson"]["features"]
            monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
            data = http.get(URL).json()
            assert data["mode"] == "demo" and data["available"] is True
            assert data["geojson"]["features"][0]["id"] == demo
            assert data["geojson"]["features"][0]["properties"]["mode"] == "demo"
            monkeypatch.setenv("SOUL_RADIUS_SOURCE", "disabled")
            disabled = http.get(URL).json()
            assert disabled["mode"] == "disabled" and not disabled["available"] and not disabled["geojson"]["features"]
    finally:
        with connect_database() as db:
            db.execute("UPDATE noc.zabbix_sync SET mode = %s", (original,))


@requires_db
def test_same_incident_keeps_verified_ctos_as_observation_changes():
    tag = "HEAT-PERSIST-" + uuid4().hex[:10]
    scope = 50000000 + int(tag[-10:-4], 16)
    with connect_database() as db:
        first = fixture_cto(db, tag + "-FIRST", -46.66)
        second = fixture_cto(db, tag + "-SECOND", -46.67)
        potential = fixture_cto(db, tag + "-POTENTIAL", -46.68)
        for now, boxes, available in ((1000, [box(first), box(potential, "potential")], True),
                                      (1010, [box(second, "mixed")], True),
                                      (1020, [box(potential, "potential")], False)):
            frame = {"generated_at": now, "olts": [{"id": scope, "code": tag + "-OLT"}],
                     "ports": [{"id": scope, "label": "PON-TESTE"}],
                     "zabbix": {"state": "fresh"},
                     "ctos": [{"id": id_, "code": tag + str(id_)} for id_ in (first, second, potential)],
                     "localization": {"mode": "live", "quality": "ok" if available else "unavailable", "results": [{
                         "olt_id": scope, "pon_id": scope, "affected_onu_ids": [100, 101], "confidence": "none",
                         "outcome": "upstream_or_power", "candidates": [], "affected_cto_ids": [b["id"] for b in boxes],
                         "impact": impact(*boxes, available=available, now=now),
                     }]}}
            persist(db, frame, (), (), (), mode="live", now=now)
        rows = db.execute("SELECT details FROM noc.optical_incident WHERE pon_id = %s AND source_mode = 'live'", (scope,)).fetchall()
        assert len(rows) == 1
        assert rows[0]["details"]["observed_cto_ids"] == [first, second]
