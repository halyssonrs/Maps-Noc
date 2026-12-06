import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 014.")
client = TestClient(app)
base = "/api/v1/inventory"
image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBoAAAAAASUVORK5CYII="


def post(path, data):
    response = client.post(base + path, json=data)
    assert response.status_code == 201, response.text
    return response.json()


def test_shared_model_and_independent_installations():
    suffix = uuid4().hex[:8]
    item = {
        "code": f"eq-{suffix}", "name": f"DIO fictício {suffix}", "kind": "dio", "vendor": "Fábrica fictícia",
        "model": f"F-24-{suffix}", "capacity": 24, "slot_count": 2,
        "ports": [{"label": "IN-1", "kind": "optical", "direction": "in"},
                  {"label": "OUT-1", "kind": "optical", "direction": "out"}],
        "dimensions_mm": {"width": 430}, "image_data": image,
    }
    model = post("/equipment-templates", item)
    assert model["code"] == item["code"].upper()
    dup = {**item, "code": f"ALT-{suffix}", "name": "Nome alternativo", "vendor": item["vendor"].upper()}
    assert client.post(base + "/equipment-templates", json=dup).status_code == 409
    cable = {"name": f"Cabo {suffix}", "construction": "asu", "strand_count": 12, "code": item["code"].upper()}
    assert client.post(base + "/cable-templates", json=cable).status_code == 409
    assert post("/cable-templates", {**cable, "code": None})["code"].startswith("AUTO-M-")
    invalid = client.post(base + "/equipment-templates", json={**item, "image_data": "data:image/svg+xml;base64,PHN2Zy8+"})
    assert invalid.status_code == 422
    response = client.get(f"{base}/catalog/equipment/{model['id']}/image")
    assert response.headers["content-type"] == "image/png"
    assert response.content.startswith(b"\x89PNG")

    installed = []
    addresses = ["192.0.2.19", "2001:db8::19"]
    for index, address in enumerate(addresses):
        point = [-46.6, -23.55]
        site = post("/sites", {"code": f"POP-{suffix}-{index}", "name": "POP fictício", "point": point})
        asset = post("/assets", {"code": f"DIO-{suffix}-{index}", "name": "Unidade fictícia", "point": point,
                                 "kind": "dio", "site_id": site["id"], "template_id": model["id"],
                                 "serial_number": f"SN-{index}", "ip_address": address})
        installed.append(asset["id"])
    inventory = client.get(base).json()
    assert len({p["id"] for p in inventory["ports"] if p["asset_id"] in installed}) == 4
    assert {a["ip_address"] for a in inventory["assets"] if a["id"] in installed} == set(addresses)
    model_row = next(row for row in inventory["equipment_templates"] if row["id"] == model["id"])
    assert model_row["dimensions_mm"]["width"] == 430 and model_row["has_image"]
    assert "image_data" not in model_row
    assert client.patch(f"{base}/assets/{installed[0]}", json={"ip_address": None}).status_code == 200
