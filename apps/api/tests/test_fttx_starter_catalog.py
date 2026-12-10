import os
import re
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 026.")


def test_default_catalog_has_types_and_generic_cables_without_claiming_specs():
    client = TestClient(app)
    response = client.get("/api/v1/inventory")
    assert response.status_code == 200, response.text
    inventory = response.json()
    defaults = {item["kind"]: item["code"] for item in inventory["catalog_type_codes"]}
    assert defaults["pole"] == "01" and defaults["cto"] == "02"
    assert set(defaults) >= {"pop", "ont", "olt", "switch", "cable", "backbone", "splitter", "optical_module"}
    models = {cable["code"]: cable for cable in inventory["cable_templates"] if cable["code"].startswith("FTTX-")}
    assert len(models) == 62
    assert models["FTTX-DROP-FLAT-001"]["strand_count"] == 1
    assert models["FTTX-ASU-144"]["strand_count"] == 144
    assert models["FTTX-MICRODUTO-048"]["construction"] == "duct"
    for template in models.values():
        assert not template["vendor"] and not template["fiber_type"] and not template["attenuation_db_km"]
    assert not any(asset["code"].startswith(("CAT-", "FTTX-")) for asset in inventory["assets"])
    assert not any(cable["code"].startswith("FTTX-") for cable in inventory["cables"])


def test_quick_cadastro_uses_names_without_guessing_cto_capacity_or_creating_ports():
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    common = {"point": [-46.6, -23.5]}

    def create(endpoint, name, extra, prefix):
        response = client.post(base + endpoint, json={**common, "name": f"{name} {tag}", **extra})
        assert response.status_code == 201, response.text
        row = response.json()
        assert re.fullmatch(prefix + r"-[0-9]{6,}", row["code"])
        return row["id"]

    pop = create("/sites", "POP de teste", {}, "POP")
    pole = create("/assets", "Poste de teste", {"kind": "pole", "site_id": pop}, "POSTE")
    cto = create("/assets", "CTO de teste", {"kind": "cto", "mount_id": pole, "site_id": pop}, "CTO")
    others = [create("/assets", kind, {"kind": kind, "site_id": pop}, prefix)
              for kind, prefix in [("ont", "ONU"), ("olt", "OLT"), ("switch", "SW")]]
    invalid = client.post(base + "/assets", json={**common, "name": "Sem suporte", "kind": "cto"})
    assert invalid.status_code == 422
    port = client.post(base + "/ports", json={"asset_id": cto, "label": "OUT-1", "kind": "optical", "direction": "out"})
    assert port.status_code == 409
    assert "capacidade real" in port.json()["detail"]
    inventory = client.get(base).json()
    assert next(row for row in inventory["assets"] if row["id"] == cto)["cto_capacity"] is None
    assert not any(port["asset_id"] in [cto, *others] for port in inventory["ports"])
