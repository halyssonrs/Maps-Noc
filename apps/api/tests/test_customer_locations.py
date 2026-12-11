import json
import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from app.customer_locations import ImportFile, parse
from app.db import connect_database
from app.main import app

client = TestClient(app)
base = "/api/v1/inventory/customer-locations"
inventory = "/api/v1/inventory"


def payload(rows, source="radius"):
    return {"format": "json", "source": source, "content": json.dumps(rows)}


def test_csv_semicolon_and_json_contract():
    file = ImportFile(format="csv", source="erp", content="\ufeffusername;longitude;latitude\nlogin@example.test;-38.1;-4.5")
    assert parse(file) == [{"username": "login@example.test", "longitude": "-38.1", "latitude": "-4.5"}]


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
def test_preview_and_apply_locations_preserve_identity_and_reject_stale_batch():
    tag = uuid4().hex[:8]
    login = f"geo-{tag}@example.test"
    def create(path, body):
        response = client.post(inventory + path, json=body)
        assert response.status_code == 201, response.text
        return response.json()["id"]
    ont = create("/assets", {"kind": "ont", "code": f"ONU-{tag}", "name": "ONU teste", "point": [-38.1, -4.5]})
    port = create("/ports", {"asset_id": ont, "label": "IN", "direction": "in", "kind": "optical"})
    code = f"C-{tag}"
    customer = create("/customers", {"code": code, "name": "Cliente fictício", "point": [-38.1, -4.5],
        "service": {"code": f"S-{tag}", "pppoe_login": login, "ont_port_id": port}})
    def point():
        with connect_database() as db:
            return db.execute("SELECT ST_X(geom) AS x, ST_Y(geom) AS y FROM noc.customer WHERE id=%s", (customer,)).fetchone()
    def preview(data):
        response = client.post(base + "/preview", json=data)
        assert response.status_code == 200, response.text
        return response.json()
    def apply(data, token, confirmed=True):
        return client.post(base + "/apply", json={**data, "preview_token": token, "confirmed": confirmed})
    row = {"username": login, "customer_code": code, "longitude": -38.15, "latitude": -4.55}
    data = payload([row])
    result = preview(data)
    assert result["rows"][0]["action"] == "update"
    token = result["preview_token"]
    assert point() == {"x": -38.1, "y": -4.5}
    assert apply(data, token, False).status_code == 422
    bad = preview(payload([row, row, {**row, "username": login.upper()},
                           {**row, "longitude": 200}, {**row, "latitude": False},
                           {**row, "longitude": 0, "latitude": 0}, {**row, "customer_code": "OUTRO"}]))
    assert bad["preview_token"] is None
    assert all(item["issues"] for item in bad["rows"])
    assert apply(payload([row], "erp"), token).status_code == 409
    assert apply(data, token).json() == {"updated": 1, "unchanged": 0}
    assert point() == {"x": -38.15, "y": -4.55}
    assert apply(data, token).status_code == 409
    new = preview(data)
    assert new["rows"][0]["action"] == "unchanged"
    assert apply(data, new["preview_token"]).json() == {"updated": 0, "unchanged": 1}
    with connect_database() as db:
        service = db.execute("SELECT customer_id, ont_port_id FROM noc.access_service WHERE pppoe_login=%s", (login,)).fetchone()
        assert service == {"customer_id": customer, "ont_port_id": port}
        assert db.execute("SELECT count(*) AS n FROM noc.inventory_revision WHERE entity='customer' AND record_id=%s AND operation='UPDATE'", (customer,)).fetchone()["n"] == 1
        assert db.execute("SELECT count(*) AS n FROM noc.audit_event WHERE action='customer_location_import' AND details->>'source'='radius'").fetchone()["n"] >= 1
