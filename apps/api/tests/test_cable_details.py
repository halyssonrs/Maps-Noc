import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 015.")
client = TestClient(app)
base = "/api/v1/inventory"
point = [-46.6, -23.55]


def post(path, data):
    response = client.post(base + path, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_cable_length_colors_and_endpoint_compatibility():
    tag = uuid4().hex[:8]
    terminal = lambda code, kind: post("/assets", {
        "code": code + tag, "name": code, "kind": kind, "point": point, "capacity": 24,
    })
    olt = terminal("OLT-", "olt")
    dio = terminal("DIO-", "dio")
    other = terminal("DIO-B-", "dio")
    upstream = post("/ports", {"asset_id": olt, "kind": "pon", "label": "PON", "direction": "out"})
    downstream = post("/ports", {"asset_id": dio, "kind": "optical", "label": "IN", "direction": "in"})
    wrong = post("/ports", {"asset_id": other, "kind": "optical", "label": "IN", "direction": "in"})
    model = post("/cable-templates", {"code": f"CB-{tag}", "name": f"Cabo {tag}", "construction": "duct",
                                      "vendor": "Fabricante fictício", "model": f"T24-{tag}", "strand_count": 24,
                                      "tube_count": 2, "tube_colors": ["#112233", "#AABBCC"], "fiber_colors": ["#112244"]})
    updated = client.patch(f"{base}/cable-templates/{model}/colors",
                           json={"fiber_colors": ["#DDCC88"], "tube_colors": ["#112233", "#AABBCC"]})
    assert updated.status_code == 200, updated.text
    cable = post("/cables", {"code": f"CB-FIS-{tag}", "name": "Cabo fictício", "line": [point, [-46.601, -23.55]],
                              "measured_m": 150, "reserve_m": 12, "template_id": model,
                              "origin_asset_id": olt, "destination_asset_id": dio})
    snapshot = client.get(base).json()
    record = next(row for row in snapshot["cables"] if row["id"] == cable)
    assert record["measured_m"] == 150 and record["route_m"] != 150 and record["tube_count"] == 2
    assert record["construction"] == "duct" and record["vendor"] == "Fabricante fictício"
    data = next(row for row in snapshot["cable_templates"] if row["id"] == model)
    assert data["fibers_per_tube"] == 12 and data["tube_colors"] == ["#112233", "#AABBCC"]
    assert data["fiber_colors"] == ["#DDCC88"]
    fiber = next(row["id"] for row in snapshot["fibers"] if row["cable_id"] == cable)
    connection = {"upstream_port_id": upstream, "kind": "fiber", "fiber_id": fiber}
    assert client.post(base + "/links", json={**connection, "downstream_port_id": wrong}).status_code == 422
    post("/links", {**connection, "downstream_port_id": downstream})
    assert client.patch(f"{base}/cables/{cable}", json={"destination_asset_id": other}).status_code == 409
    assert client.patch(f"{base}/cables/{cable}", json={"measured_m": None}).status_code == 200


def test_manual_cable_configuration_rejects_nonuniform_tubes():
    line = [point, [-46.601, -23.55]]
    cable = {"code": f"CB-{uuid4().hex[:8]}", "name": "Cabo fictício", "line": line,
             "strand_count": 12, "construction": "asu", "vendor": "Fabricante fictício",
             "model": "M-12", "tube_count": 5}
    assert client.post(base + "/cables", json=cable).status_code == 422
    id = post("/cables", {**cable, "tube_count": 2})
    snapshot = client.get(base).json()
    record = next(row for row in snapshot["cables"] if row["id"] == id)
    assert record["tube_count"] == 2 and record["construction"] == "asu" and record["model"] == "M-12"
