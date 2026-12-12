import os
from uuid import uuid4

import pytest
from app.db import connect_database
from app.main import app
from app.optical_port import PortOpticalUpdate, module_families
from fastapi.testclient import TestClient
from psycopg.errors import CheckViolation
from pydantic import ValidationError


@pytest.mark.parametrize("asset,kind,expected", [
    ("olt", "pon", ["GPON", "XGS-PON"]),
    ("olt", "optical", ["ETHERNET"]),
    ("switch", "optical", ["ETHERNET"]),
    ("router", "optical", ["ETHERNET"]),
    ("switch", "ethernet", []),
    ("dio", "optical", []),
    ("ont", "optical", []),
])
def test_profile_families(asset, kind, expected):
    port = {"kind": kind, "editor_fiber_id": None}
    assert module_families(port, {"kind": asset}) == expected
    assert module_families({**port, "editor_fiber_id": 1}, {"kind": asset}) == []


def test_module_payload_is_additive_and_rejects_invalid_format():
    assert PortOpticalUpdate(revision=1, module_profile_code="GPON-CPP").model_dump(exclude_unset=True) == {
        "revision": 1, "module_profile_code": "GPON-CPP"}
    assert PortOpticalUpdate(revision=1, module_profile_code=None).module_profile_code is None
    with pytest.raises(ValidationError):
        PortOpticalUpdate(revision=1, module_form_factor="GBIC-invalido")
    with pytest.raises(ValidationError):
        PortOpticalUpdate(revision=1, module_part_number=" ")


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 040.")
def test_transceiver_selections_persist_and_guard_port_compatibility():
    client = TestClient(app)
    base = "/api/v1/inventory"
    suffix = uuid4().hex[:8]

    def post(path, **data):
        r = client.post(f"{base}/{path}", json=data)
        assert r.status_code == 201, r.text
        return r.json()["id"]

    point = [-46.60, -23.55]
    site = post("sites", code=f"POP-MOD-{suffix}", name="Laboratório fictício", point=point)
    olt = post("assets", kind="olt", name="OLT teste", point=point, site_id=site)
    sw = post("assets", kind="switch", name="SW teste", point=point, site_id=site)
    rb = post("assets", kind="router", code=f"RB-MOD-{suffix}", name="RB teste", point=point, site_id=site)
    pon = post("ports", asset_id=olt, label="PON 1", kind="pon", direction="out")
    uplink = post("ports", asset_id=olt, label="Uplink", kind="optical", direction="out")
    sfp = post("ports", asset_id=sw, label="SFP+ 1", kind="optical", direction="in")
    qsfp = post("ports", asset_id=rb, label="QSFP28 1", kind="optical", direction="in")
    copper = post("ports", asset_id=rb, label="RJ45 1", kind="ethernet", direction="in")

    def detail(port):
        r = client.get(f"/api/v1/ports/{port}/detail")
        assert r.status_code == 200, r.text
        return r.json()

    def patch(port, **data):
        revision = detail(port)["port"]["revision"]
        return client.patch(f"/api/v1/ports/{port}/optical", json={"revision": revision, **data})

    assert detail(pon)["port"]["module_profile_code"] is None
    pon_profiles = {p["code"]: p for p in detail(pon)["module_profiles"]}
    assert {"GPON-BP", "GPON-CP", "GPON-CPP", "GPON-CPPP"} <= pon_profiles.keys()
    assert pon_profiles["GPON-CPPP"]["commercial"] is True
    assert all(p["family"] != "ETHERNET" for p in pon_profiles.values())
    assert {"ETH-SFPPLUS-LR", "ETH-QSFPPLUS-LR4", "ETH-QSFP28-ZR4"} <= {
        p["code"] for p in detail(qsfp)["module_profiles"]}
    assert detail(copper)["module_profiles"] == []
    assert {p["family"] for p in detail(uplink)["module_profiles"]} == {"ETHERNET"}

    assert patch(pon, tx_power_dbm=5.5, zabbix_item_key="pon.state[ficticio]",
                 zabbix_metric_role="interface_state").status_code == 200
    r = patch(pon, module_form_factor="SFP", module_profile_code="GPON-CPP", module_part_number="Modelo fictício")
    assert r.status_code == 200, r.text
    result = r.json()
    assert result["port"]["tx_power_dbm"] == 5.5
    assert result["port"]["zabbix_item_key"] == "pon.state[ficticio]"
    assert any(h["field"] == "module_profile_code" for h in result["history"])

    assert patch(sfp, module_form_factor="SFP+", module_profile_code="ETH-SFPPLUS-LR").status_code == 200
    assert patch(qsfp, module_form_factor="QSFP28", module_profile_code="ETH-QSFP28-ZR4").status_code == 200
    for port, data in [(pon, {"module_profile_code": "ETH-SFP"}),
                       (sfp, {"module_profile_code": "GPON-CP"}),
                       (qsfp, {"module_profile_code": "ETH-SFPPLUS-LR"}),
                       (copper, {"module_profile_code": "ETH-SFP"}),
                       (sfp, {"module_profile_code": "NOT-EXISTING"}),
                       (sfp, {"module_profile_code": None, "module_part_number": "Fictício"})]:
        assert patch(port, **data).status_code == 422
    # Trigger rejects direct writes as well as API writes.
    with pytest.raises(CheckViolation):
        with connect_database() as db:
            db.execute("UPDATE noc.port SET module_profile_code='GPON-CP' WHERE id=%s", (qsfp,))
    ports = {p["id"]: p for p in client.get(base).json()["ports"]}
    assert ports[pon]["module_profile_label"] == "GPON SFP C++ (comercial)"
    assert ports[sfp]["module_profile_code"] == "ETH-SFPPLUS-LR"
    assert ports[qsfp]["module_profile_code"] == "ETH-QSFP28-ZR4"
    r = patch(pon, module_profile_code=None, module_part_number=None, module_form_factor=None)
    assert r.status_code == 200, r.text
    assert r.json()["port"]["module_profile_code"] is None
    assert r.json()["port"]["tx_power_dbm"] == 5.5
