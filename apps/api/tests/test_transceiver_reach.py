import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.cabling import compatible, endpoint, model_profile
from app.main import app


@pytest.mark.parametrize("reach", [20, 60, 100])
def test_commercial_bidi_reach_retains_simplex_media(reach):
    optic = endpoint({"kind": "optical", "module_profile_code": f"ETH-SFPPLUS-BIDI{reach}"})
    assert optic["speed"] == 10
    simplex = model_profile({"code": "COR-OS2-SIMPLEX-LC-UPC-LC-UPC"})
    duplex = model_profile({"code": "COR-OS2-DUPLEX-LC-UPC-LC-UPC"})
    assert compatible(optic, optic, simplex)
    assert not compatible(optic, optic, duplex)


@pytest.mark.parametrize("reach", [20, 60, 100])
def test_commercial_duplex_reach_retains_two_fibers(reach):
    optic = endpoint({"kind": "optical", "module_profile_code": f"ETH-SFPPLUS-DUPLEX{reach}"})
    assert optic["speed"] == 10
    simplex = model_profile({"code": "COR-OS2-SIMPLEX-LC-UPC-LC-UPC"})
    duplex = model_profile({"code": "COR-OS2-DUPLEX-LC-UPC-LC-UPC"})
    assert compatible(optic, optic, duplex)
    assert not compatible(optic, optic, simplex)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável")
def test_catalogue_reach_appears_only_in_matching_family():
    client = TestClient(app)
    tag = uuid4().hex[:8]
    base = "/api/v1/inventory"

    def post(route, payload):
        r = client.post(base + route, json=payload)
        assert r.status_code == 201, r.text
        return r.json()["id"]

    site = post("/sites", {"code": f"reach-{tag}", "name": "Reach lab", "point": [-46.6, -23.5]})
    sw = post("/assets", {"code": f"reach-sw-{tag}", "name": "Switch lab", "kind": "switch", "site_id": site, "point": [-46.6, -23.5]})
    port = post("/ports", {"asset_id": sw, "label": "XGE", "direction": "out", "kind": "optical"})
    response = client.get(f"/api/v1/ports/{port}/detail")
    assert response.status_code == 200, response.text
    profiles = {p["code"]: p["nominal_reach_m"] for p in response.json()["module_profiles"]}
    assert profiles["ETH-SFPPLUS-LR"] == 10000
    assert profiles["ETH-SFPPLUS-ER"] == 40000
    assert [profiles[f"ETH-SFPPLUS-BIDI{km}"] for km in (20, 60, 100)] == [20000, 60000, 100000]
    assert [profiles[f"ETH-SFPPLUS-DUPLEX{km}"] for km in (20, 60, 100)] == [20000, 60000, 100000]
    assert profiles["ETH-QSFP28-ZR4"] == 80000
    assert "GPON-CP" not in profiles
    olt = post("/assets", {"code": f"reach-olt-{tag}", "name": "OLT lab", "kind": "olt", "site_id": site, "point": [-46.6, -23.5]})
    pon = post("/ports", {"asset_id": olt, "label": "PON", "direction": "out", "kind": "pon"})
    response = client.get(f"/api/v1/ports/{pon}/detail")
    assert response.status_code == 200, response.text
    profiles = {p["code"]: p["nominal_reach_m"] for p in response.json()["module_profiles"]}
    assert profiles["GPON-CP"] is None
    assert "ETH-SFPPLUS-BIDI100" not in profiles
