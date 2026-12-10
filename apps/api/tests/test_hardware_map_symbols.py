import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 032.")
def test_hardware_palette_and_shape_are_visual_overrides():
    client = TestClient(app)
    root = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    point = [-46.64, -23.53]

    def create(kind, **fields):
        reply = client.post(root + "/assets", json={"kind": kind, "name": "Equipamento fictício",
                            "code": f"HW-{tag}-{kind}", "point": point, "marker_color": "yellow", **fields})
        assert reply.status_code == 201, reply.text
        return reply.json()["id"]

    changes = {
        "olt": {"marker_style": "modular", "model": "OLT Teste"},
        "switch": {"marker_style": "compact"}, "router": {"marker_style": "rack"},
        "rack": {"slot_count": 24}, "dio": {"capacity": 24}, "odf": {}, "pole": {}, "splitter": {},
        "server": {"capacity": 1}, "optical_module": {"capacity": 1}, "patch_cord": {"capacity": 2},
    }
    ids = {kind: create(kind, **fields) for kind, fields in changes.items()}

    def inventory():
        reply = client.get(root)
        assert reply.status_code == 200, reply.text
        return reply.json()

    before = inventory()
    rows = {a["id"]: a for a in before["assets"]}
    for kind, key in ids.items():
        assert rows[key]["marker_color"] == "yellow"
        assert rows[key]["marker_style"] == changes[kind].get("marker_style")
    assert client.patch(f"{root}/assets/{ids['router']}", json={"marker_style": "modular"}).status_code == 422
    assert client.patch(f"{root}/assets/{ids['rack']}", json={"marker_style": "rack"}).status_code == 422
    assert client.patch(f"{root}/sites/1", json={"marker_color": "red"}).status_code == 422
    key = ids["olt"]
    assert client.patch(f"{root}/assets/{key}", json={"marker_color": None, "marker_style": None}).status_code == 200
    after = inventory()
    updated = next(a for a in after["assets"] if a["id"] == key)
    assert updated == {**rows[key], "marker_color": None, "marker_style": None}
    assert [p for p in before["ports"] if p["asset_id"] == key] == [p for p in after["ports"] if p["asset_id"] == key]
