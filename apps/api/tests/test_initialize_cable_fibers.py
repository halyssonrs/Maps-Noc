import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg import connect
from psycopg.rows import dict_row

from app.main import app


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável.")
def test_empty_cable_recovery_preserves_geometry_and_refuses_to_replace_fibers():
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        route = db.execute("""INSERT INTO noc.cable (code, name, geom)
               VALUES (%s, 'Cabo fictício', ST_GeomFromText('LINESTRING(-40 -8, -40.01 -8.01)',4326))
               RETURNING id""", (f"FO-VAZIO-{tag}",)).fetchone()["id"]
    url = f"{base}/cables/{route}/initialize-fibers"
    snapshot = client.get(base).json()
    original = next(c for c in snapshot["cables"] if c["id"] == route)
    assert client.post(url,json={"strand_count":12,"tube_count":5}).status_code == 422
    assert not [f for f in client.get(base).json()["fibers"] if f["cable_id"] == route]
    saved = client.post(url,json={"strand_count":12,"tube_count":2})
    assert saved.status_code == 201, saved.text
    inventory = client.get(base).json()
    current = next(c for c in inventory["cables"] if c["id"] == route)
    assert current["geometry"] == original["geometry"] and current["code"] == original["code"]
    fibers = [f for f in inventory["fibers"] if f["cable_id"] == route]
    assert len(fibers) == 12 and fibers[6]["tube_number"] == 2 and fibers[6]["position_in_tube"] == 1
    assert client.post(url, json={"strand_count":24,"tube_count":2}).status_code == 409
    assert [f["id"] for f in client.get(base).json()["fibers"] if f["cable_id"] == route] == [f["id"] for f in fibers]
    assert client.post(f"{base}/cables/99999999/initialize-fibers",json={"strand_count":12}).status_code == 404


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável.")
def test_empty_cable_with_template_uses_catalog_count():
    client = TestClient(app)
    base = "/api/v1/inventory"
    model = next(c for c in client.get(base).json()["cable_templates"] if c["strand_count"] == 12)
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        route = db.execute("""INSERT INTO noc.cable (code,name,geom,template_id)
            VALUES (%s,'Cabo com modelo', ST_GeomFromText('LINESTRING(-40 -8, -40.01 -8.01)',4326),%s)
            RETURNING id""", (f"MODELO-{uuid4().hex[:8]}",model["id"])).fetchone()["id"]
    url = f"{base}/cables/{route}/initialize-fibers"
    assert client.post(url,json={"strand_count":6}).status_code == 422
    assert client.post(url,json={"strand_count":12,"tube_count":2}).status_code == 422
    good = client.post(url,json={"strand_count":12})
    assert good.status_code == 201, good.text
