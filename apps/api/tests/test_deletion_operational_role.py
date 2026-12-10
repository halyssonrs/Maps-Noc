import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.db import connect_database
from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 027.")


def test_purge_all_inventory_entities_under_the_api_role():
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    point = [-46.61, -23.55]

    def add(entity, spec):
        code = f"EXCL-{entity}-{tag}"
        result = client.post(f"{base}/{entity}", json={"code": code, "name": code, **spec})
        assert result.status_code == 201, result.text
        return result.json()["id"], result.json().get("code", code)

    entries = [
        ("sites", {"point": point}),
        ("assets", {"kind": "switch", "point": point}),
        ("customers", {"point": point}),
        ("cables", {"line": [point, [-46.62, -23.55]], "strand_count": 2}),
        ("equipment-templates", {"kind": "switch", "ports": []}),
        ("cable-templates", {"construction": "drop", "strand_count": 2}),
    ]
    for entity, spec in entries:
        record_id, code = add(entity, spec)
        path = f"{base}/{entity}/{record_id}"
        child_id = None
        if entity == "assets":
            port = client.post(f"{base}/ports", json={
                "asset_id": record_id, "label": "ETH-1", "kind": "ethernet", "direction": "out",
            })
            assert port.status_code == 201, port.text
            child_id = port.json()["id"]
        with connect_database() as connection:
            db_guard = connection.execute("SELECT noc.purge_inventory_record(%s,%s,%s) AS state",
                                          (entity, record_id, code)).fetchone()
            assert db_guard["state"] == "active"
        assert client.delete(path + "/permanent", params={"confirm": code}).status_code == 409
        assert client.delete(path).status_code == 204
        assert client.delete(path + "/permanent", params={"confirm": "errado"}).status_code == 422
        result = client.delete(path + "/permanent", params={"confirm": code})
        assert result.status_code == 204, result.text
        assert client.get(path + "/dependencies").status_code == 404
        snapshot = client.get(base).json()
        if child_id is not None:
            assert not any(port["id"] == child_id for port in snapshot["ports"])
        if entity == "cables":
            assert not any(fiber["cable_id"] == record_id for fiber in snapshot["fibers"])


def test_purge_does_not_cascade_to_linked_inventory():
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    point = [-46.60,-23.55]
    code = f"POP-DEP-{tag}"
    pop = client.post(base + "/sites", json={"code": code, "name": code, "point": point}).json()["id"]
    sw = client.post(base + "/assets", json={
        "code": f"SW-DEP-{tag}", "name": "Switch de teste", "kind": "switch", "point": point, "site_id": pop,
    }).json()["id"]
    blocked = client.delete(f"{base}/sites/{pop}")
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["dependencies"][0]["id"] == sw
    assert client.delete(f"{base}/assets/{sw}").status_code == 204
    assert client.delete(f"{base}/sites/{pop}").status_code == 204
    blocked = client.delete(f"{base}/sites/{pop}/permanent", params={"confirm": code})
    assert blocked.status_code == 409 and blocked.json()["detail"]["dependencies"][0]["id"] == sw
    assert client.get(f"{base}/assets/{sw}/dependencies").status_code == 200
    with connect_database() as connection:
        assert connection.execute(
            "SELECT deleted_at IS NOT NULL AS archived FROM noc.site WHERE id = %s", (pop,)
        ).fetchone()["archived"]
