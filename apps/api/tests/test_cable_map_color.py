import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 030.")
def test_cable_map_color_is_an_optional_override_and_never_changes_fibers():
    client = TestClient(app)
    root = "/api/v1/inventory"
    code = "COR-" + uuid4().hex[:8]
    line = [[-46.64, -23.53], [-46.63, -23.53]]
    declaration = {"code": code, "name": "Cabo fictício", "line": line, "strand_count": 36}
    assert client.post(root + "/cables", json={**declaration, "map_color": "red"}).status_code == 422
    result = client.post(root + "/cables", json=declaration)
    assert result.status_code == 201, result.text
    cable_id = result.json()["id"]
    url = f"{root}/cables/{cable_id}"

    def snapshot():
        inventory = client.get(root).json()
        return (
            next(c for c in inventory["cables"] if c["id"] == cable_id),
            [f["id"] for f in inventory["fibers"] if f["cable_id"] == cable_id],
        )

    before, ids = snapshot()
    assert before["map_color"] is None and len(ids) == 36
    assert client.patch(url, json={"map_color": "#842af1"}).status_code == 200
    assert client.patch(url, json={"map_color": "#123"}).status_code == 422
    assert client.patch(url, json={"notes": "Não altera a cor"}).status_code == 200
    after, after_ids = snapshot()
    assert after["map_color"] == "#842af1"
    assert after["geometry"] == before["geometry"] and after_ids == ids
    assert client.patch(url, json={"map_color": None}).status_code == 200
    assert snapshot()[0]["map_color"] is None
    other = client.post(root + "/cables", json={**declaration, "code": code + "-B", "map_color": "#ab23EF"})
    assert other.status_code == 201, other.text
    assert next(c for c in client.get(root).json()["cables"] if c["id"] == other.json()["id"])["map_color"] == "#ab23EF"
