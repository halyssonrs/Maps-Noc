import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
client = TestClient(app)
base = "/api/v1/inventory"


def test_project_assignment_history_and_archive():
    suffix = uuid4().hex[:8]
    pop = client.post(base + "/sites", json={"code": f"POP-{suffix}", "name": "POP fictício", "point": [-46.6, -23.55]})
    assert pop.status_code == 201
    project = {"code": f"GIS-{suffix}", "name": "Expansão fictícia", "city": "São Paulo", "region": "Centro",
               "site_id": pop.json()["id"]}
    created = client.post(base + "/projects", json=project)
    assert created.status_code == 201, created.text
    project_id = created.json()["id"]
    item = {"code": f"P-{suffix}", "kind": "pole", "name": "Poste fictício", "point": [-46.61, -23.55], "project_id": project_id}
    new = client.post(base + "/assets", json=item)
    assert new.status_code == 201, new.text
    asset_id = new.json()["id"]
    assert client.patch(f"{base}/assets/{asset_id}", json={"point": [-46.62, -23.55]}).status_code == 200
    assert client.post(base + "/assets", json=item).status_code == 409
    snapshot = client.get(base).json()
    recorded = next(row for row in snapshot["assets"] if row["id"] == asset_id)
    assert recorded["project_id"] == project_id and recorded["site_id"] == pop.json()["id"]
    assert next(row for row in snapshot["projects"] if row["id"] == project_id)["region"] == "Centro"
    events = client.get(base + "/history", params={"entity": "asset", "record_id": asset_id}).json()["events"]
    assert [r["operation"] for r in events] == ["UPDATE", "INSERT"]
    assert events[0]["fields"] == ["geom"]
    project.pop("code")
    assert client.put(f"{base}/projects/{project_id}", json={**project, "archived": True}).status_code == 200
    assert client.post(base + "/assets", json={**item, "code": f"P2-{suffix}"}).status_code == 422
    assert client.put(f"{base}/projects/assignment/assets/{asset_id}", json={"project_id": None}).status_code == 200
