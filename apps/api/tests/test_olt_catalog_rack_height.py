import os
from uuid import uuid4

import pytest
from app.db import connect_database
from fastapi.testclient import TestClient
from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
client = TestClient(app)
base = "/api/v1/inventory"
point = [-46.60, -23.55]


def post(path, **data):
    response = client.post(f"{base}/{path}", json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_catalog_olt_height_and_rack_occupancy():
    inventory = client.get(base).json()
    models = {(t["vendor"], t["model"]): t for t in inventory["equipment_templates"] if t["kind"] == "olt"}
    for vendor, model, height in [
        ("Huawei", "MA5800-X2", 2), ("Huawei", "MA5800-X7", 6),
        ("Huawei", "MA5800-X15", 11), ("Huawei", "MA5800-X17", 11),
        ("Parks", "Fiberlink 30028", 1), ("ZTE", "ZXA10 C620", 2),
        ("Intelbras", "AN6000-7", 6), ("TP-Link", "DS-P7001-08", 1),
        ("Ubiquiti", "UF-OLT", 1),
    ]:
        assert models[vendor, model]["rack_height_u"] == height
        assert models[vendor, model]["ports"] == []

    suffix = uuid4().hex[:8]
    pop = post("sites", code=f"POP-OLT-{suffix}", name="POP de teste", point=point)
    rack = post("assets", code=f"RACK-OLT-{suffix}", name="Rack", kind="rack", point=point,
                site_id=pop, slot_count=12, capacity=12)
    template = models["Huawei", "MA5800-X7"]
    common = dict(name="OLT teste", kind="olt", point=point, site_id=pop, mount_id=rack)
    olt = post("assets", **common, template_id=template["id"], slot=2)
    data = client.get(base).json()
    asset = next(a for a in data["assets"] if a["id"] == olt)
    assert (asset["slot"], asset["rack_height_u"], asset["vendor"], asset["model"]) == (2, 6, "Huawei", "MA5800-X7")
    assert not any(p["asset_id"] == olt for p in data["ports"])
    for slot in (3, 7):
        conflict = client.post(f"{base}/assets", json={**common, "slot": slot, "rack_height_u": 1})
        assert conflict.status_code == 422 and "ocupada" in conflict.json()["detail"]
    invalid = client.post(f"{base}/assets", json={**common, "slot": 8, "template_id": template["id"]})
    assert invalid.status_code == 422 and "não cabe" in invalid.json()["detail"]
    wrong = client.post(f"{base}/assets", json={**common, "slot": 8, "template_id": template["id"], "rack_height_u": 1})
    assert wrong.status_code == 422 and "corresponder" in wrong.json()["detail"]
    next_olt = post("assets", **common, slot=8, template_id=models["Parks", "Fiberlink 30028"]["id"])
    collision = client.patch(f"{base}/assets/{olt}", json={"rack_height_u": 7})
    assert collision.status_code == 422 and "ocupada" in collision.json()["detail"]
    assert client.patch(f"{base}/assets/{next_olt}", json={"rack_height_u": 2}).status_code == 200
    # An imported device occupies units 10 and 11, including half-depth devices.
    imported = post("assets", kind="switch", name="Switch importado", point=point, site_id=pop)
    with connect_database() as db:
        db.execute("INSERT INTO noc.netbox_rack_layout VALUES (%s,1,false)", (rack,))
        db.execute("INSERT INTO noc.netbox_rack_placement VALUES (%s,%s,10,2,'rear',false)", (imported, rack))
    conflict = client.post(f"{base}/assets", json={**common, "slot": 11, "rack_height_u": 1})
    assert conflict.status_code == 422 and "ocupada" in conflict.json()["detail"]
    custom = dict(name=f"OLT modelo teste {suffix}", kind="olt", vendor="Fabricante fictício",
                  model=f"Modelo-{suffix}", rack_height_u=2, ports=[])
    custom_id = post("equipment-templates", **custom)
    custom_asset = post("assets", kind="olt", name="OLT sem montagem", point=point, template_id=custom_id)
    assert client.patch(f"{base}/equipment-templates/{custom_id}", json={**custom, "rack_height_u": 3}).status_code == 200
    assert next(a for a in client.get(base).json()["assets"] if a["id"] == custom_asset)["rack_height_u"] == 2
