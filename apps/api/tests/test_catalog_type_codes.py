import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 023.")
client = TestClient(app)
base = "/api/v1/inventory"


def write(method, path, body, expected=200):
    response = client.request(method, base + path, json=body)
    assert response.status_code == expected, response.text
    return response.json()


def test_type_code_updates_existing_and_new_units_across_pops():
    suffix = uuid4().hex[:8]
    type_code = f"01-{suffix}".upper()
    path = "/catalog/type-codes/pole"
    units = []
    previous = next((row["code"] for row in client.get(base).json()["catalog_type_codes"] if row["kind"] == "pole"), None)
    try:
        for index in range(2):
            site = write("POST", "/sites", {"code": f"POP-{suffix}-{index}", "name": "POP de teste", "point": [-46.6, -23.55]}, 201)
            code = f"POSTE-{suffix}-{index}"
            asset = write("POST", "/assets", {
                "kind": "pole", "site_id": site["id"], "code": code, "name": "Poste de teste", "point": [-46.6, -23.55],
            }, 201)
            units.append((asset["id"], site["id"], code))
            if index == 0:
                assert write("PUT", path, {"code": type_code.lower()}) == {"kind": "pole", "code": type_code}

        def check(code):
            response = client.get(base)
            assert response.status_code == 200, response.text
            records = {asset["id"]: asset for asset in response.json()["assets"]}
            for asset_id, site_id, unit_code in units:
                assert records[asset_id]["catalog_code"] == code
                assert records[asset_id]["code"] == unit_code
                assert records[asset_id]["site_id"] == site_id

        check(type_code)
        write("PUT", path, {"code": "02-" + suffix})
        check(("02-" + suffix).upper())
        write("PUT", path, {"code": None})
        check(None)
    finally:
        write("PUT", path, {"code": previous})


def test_model_override_and_catalog_code_conflicts():
    suffix = uuid4().hex[:8]
    type_code = f"10-{suffix}".upper()
    exact = f"SW-{suffix}".upper()
    path = "/catalog/type-codes/switch"
    previous = next((row["code"] for row in client.get(base).json()["catalog_type_codes"] if row["kind"] == "switch"), None)
    model = {"kind": "switch", "vendor": "Fábrica fictícia", "ports": []}
    try:
        write("PUT", path, {"code": type_code})
        write("PUT", "/catalog/type-codes/invalid", {"code": "99"}, 422)
        write("PUT", path, {"code": "AUTO-123"}, 422)
        write("PUT", "/catalog/type-codes/olt", {"code": type_code.lower()}, 409)
        write("POST", "/equipment-templates", {**model, "name": f"Conflito {suffix}", "code": type_code.lower()}, 409)
        write("POST", "/cable-templates", {"name": f"Cabo {suffix}", "construction": "asu", "strand_count": 12, "code": type_code.lower()}, 409)

        tests = [(None, type_code), (exact, exact)]
        for index, (model_code, expected) in enumerate(tests):
            payload = {**model, "code": model_code, "name": f"Switch {suffix}-{index}", "model": f"F-{suffix}-{index}"}
            model_row = write("POST", "/equipment-templates", payload, 201)
            if model_code:
                write("PUT", "/catalog/type-codes/olt", {"code": exact.lower()}, 409)
            else:
                assert model_row["code"].startswith("AUTO-")
            asset = write("POST", "/assets", {
                "kind": "switch", "template_id": model_row["id"], "code": f"UNIT-{suffix}-{index}",
                "name": "Switch fictício", "point": [-46.6, -23.55],
            }, 201)
            snapshot = client.get(base)
            assert snapshot.status_code == 200, snapshot.text
            assert next(a for a in snapshot.json()["assets"] if a["id"] == asset["id"])["catalog_code"] == expected
            if model_code:
                changed_code = f"SW-NEW-{suffix}".upper()
                write("PATCH", f"/equipment-templates/{model_row['id']}", {**payload, "code": changed_code})
                assert next(a for a in client.get(base).json()["assets"] if a["id"] == asset["id"])["catalog_code"] == changed_code
    finally:
        write("PUT", path, {"code": previous})
