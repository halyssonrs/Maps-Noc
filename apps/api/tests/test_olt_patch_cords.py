import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 034.")
client = TestClient(app)
base = "/api/v1/inventory"


def post(path, data):
    response = client.post(base + path, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_olt_cord_catalog_and_links_are_documented_without_fibers():
    inventory = client.get(base).json()
    models = [m for m in inventory["equipment_templates"] if m["code"].startswith("COR-") and not m["code"].startswith("COR-ETH-")]
    assert len(models) == 105
    assert all(m["kind"] == "patch_cord" and all(p["kind"] == "optical" for p in m["ports"]) for m in models)
    model = next(m for m in models if m["code"] == "COR-OS2-SIMPLEX-SC-APC-SC-APC")
    suffix = uuid4().hex[:8]
    point = [-40.1, -8.1]

    def site(letter):
        return post("/sites", {"code": f"POP-{letter}-{suffix}", "name": "POP fictício", "point": point})

    def asset(kind, site_id):
        return post("/assets", {"code": f"{kind}-{site_id}-{suffix}", "name": f"{kind} fictício", "kind": kind,
                                "point": point, "site_id": site_id, **({"capacity": 24} if kind == "dio" else {})})

    def port(asset_id, label, kind, direction):
        return post("/ports", {"label": label, "asset_id": asset_id, "kind": kind, "direction": direction})

    local, remote = site("A"), site("Z")
    olt, dio, other_dio = asset("olt", local), asset("dio", local), asset("dio", remote)
    pon = port(olt, "PON 1", "pon", "out")
    uplink = port(olt, "SFP1", "optical", "out")
    ethernet = port(olt, "RJ45", "ethernet", "out")
    target = port(dio, "A 1", "optical", "in")
    other_local = port(dio, "A 2", "optical", "in")
    other_site = port(other_dio, "A 3", "optical", "in")

    def payload(up, down):
        return {"kind": "patch", "upstream_port_id": up, "downstream_port_id": down, "cord_template_id": model["id"]}

    for incompatible in [payload(ethernet, target), payload(pon, other_site),
                         {**payload(pon, target), "cord_template_id": 99999999},
                         {**payload(pon, target), "kind": "split"}]:
        assert client.post(base + "/links", json=incompatible).status_code == 422
    links = [post("/links", payload(pon, target)), post("/links", payload(uplink, other_local))]
    assert client.post(base + "/links", json=payload(pon, target)).status_code == 409
    inventory = client.get(base).json()
    rows = [row for row in inventory["links"] if row["id"] in links]
    assert len(rows) == 2
    assert all(row["fiber_id"] is None and row["cord_template_id"] == model["id"]
               and row["cord_model_name"] == model["name"] for row in rows)
    dependencies = client.get(f"{base}/equipment-templates/{model['id']}/dependencies").json()
    assert dependencies["blocking"] is True
    for id in links:
        assert client.delete(f"{base}/links/{id}").status_code == 204
