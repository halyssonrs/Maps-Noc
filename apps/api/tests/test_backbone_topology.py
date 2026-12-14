import os

import pytest
from fastapi.testclient import TestClient

from app.backbone_topology import topology
from app.db import connect_database
from app.main import app
from app.security import can_access


def test_backbone_topology_permission():
    path = "/api/v1/inventory/backbone-topology"
    assert not can_access("viewer", "GET", path)
    assert can_access("operator", "GET", path)
    assert can_access("admin", "GET", path)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável de inventário.")
def test_endpoint_reads_real_port_asset_site_joins_without_geometry(monkeypatch):
    # A local transaction proves geom is optional; leave the fixture unchanged.
    with connect_database() as db:
        asset = db.execute(
            """SELECT l.port_a_id, a.code AS asset_code, p.label AS port_label, s.code AS site_code
               FROM noc.backbone_link l JOIN noc.port p ON p.id=l.port_a_id
               JOIN noc.asset a ON a.id=p.asset_id JOIN noc.site s ON s.id=a.site_id
               WHERE l.code='BB-DEMO-100G'"""
        ).fetchone()
        assert asset
        db.execute("UPDATE noc.backbone_link SET geom=NULL WHERE code='BB-DEMO-100G'")
        link = next(row for row in topology(db)["links"] if row["code"] == "BB-DEMO-100G")
        assert link["a"] == {
            "port_id": asset["port_a_id"], "asset_id": link["a"]["asset_id"], "asset_code": asset["asset_code"],
            "port_label": asset["port_label"], "site_id": link["a"]["site_id"], "site_code": asset["site_code"],
        }
        assert link["a"]["asset_id"] != link["z"]["asset_id"]
        assert link["capacity_bps"] == 100_000_000_000
        assert "geom" not in link and "geometry" not in link
        db.rollback()

    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    with TestClient(app) as api:
        response = api.get("/api/v1/inventory/backbone-topology")
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
        assert any(row["code"] == "BB-DEMO-100G" for row in response.json()["links"])
