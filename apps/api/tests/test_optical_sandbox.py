import os

import pytest
from fastapi.testclient import TestClient

from app.db import connect_database
from app.main import app
from app.zabbix_worker import sync_once


client = TestClient(app)
base = "/api/v1/optical-sandbox"


def test_loss_budget_and_split_ratios():
    data = {
        "tx_dbm": 3, "sensitivity_dbm": -28, "reserve_db": 3,
        "components": [
            {"label": "Fibra", "kind": "fiber", "length_m": 10000, "loss": 0.25},
            {"label": "Emenda", "kind": "splice", "count": 3, "loss": 0.1},
            {"label": "Conectores", "kind": "connector", "count": 2, "loss": 0.5},
            {"label": "Balanceado", "kind": "balanced", "outputs": 4, "loss": 0.5},
            {"label": "Derivação", "kind": "unbalanced", "share_percent": 10, "loss": 0.1},
            {"label": "Datasheet", "kind": "balanced", "outputs": 8, "loss": 2, "insertion_db": 9},
        ],
    }
    result = client.post(base + "/calculate", json=data).json()
    assert result["distance_m"] == 10000
    assert result["breakdown"] == pytest.approx([2.5, 0.3, 1, 6.520599913, 10.1, 9])
    assert result["rx_dbm"] == pytest.approx(3 - sum(result["breakdown"]))
    assert result["margin_db"] == pytest.approx(result["rx_dbm"] + 28 - 3)
    data["components"][4]["share_percent"] = 0
    assert client.post(base + "/calculate", json=data).status_code == 422


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
def test_inventory_copy_and_optical_measurement(monkeypatch):
    monkeypatch.delenv("SOUL_DIAGNOSTIC_RULES_FILE", raising=False)
    sync_once("demo")
    with connect_database() as db:
        row = db.execute(
            """SELECT s.id, s.customer_id, s.ont_port_id, p.asset_id FROM noc.access_service s
               JOIN noc.port p ON p.id = s.ont_port_id WHERE s.code = 'ACS-DEMO-01'"""
        ).fetchone()
    correlation = {
        "customer_code": "CLI-DEMO-01", "username": "demo01@example.test", "onu_serial": "ONU-DEMO0001",
        "olt_code": "OLT-HW-01", "slot": 1, "pon": "0/1/0", "onu_id": 0, "cto_code": "CTO-DEMO-01",
        "point": [-46.598, -23.548], "zabbix_host_id": "demo:1", "evidence": "Ficha fictícia",
    }
    assert client.post("/api/v1/correlation/apply", json={"rows": [correlation], "confirmed": True}).status_code == 200
    before = client.get("/api/v1/inventory").json()
    prefix = f"{base}/customers/{row['customer_id']}"
    query = {"service_id": row["id"]}
    response = client.get(prefix + "/scenario", params=query)
    assert response.status_code == 200, response.text
    scenario = response.json()
    assert sum(c["kind"] == "balanced" for c in scenario["components"]) == 2
    assert sum(c["kind"] == "splice" for c in scenario["components"]) == 1
    scenario["components"][1]["length_m"] += 999
    assert client.post(base + "/calculate", json=scenario).status_code == 200
    measured = client.get(prefix + "/measurement", params={**query, "source": "olt", "item_key": "onu.rx[{pon},{onu_id}]"})
    assert measured.json()["dbm"] == -17.4 and measured.json()["mode"] == "demo"
    assert client.get(prefix + "/measurement", params={**query, "source": "olt", "item_key": "onu.rx[0/1/0,0]"}).status_code == 422
    assert client.get(prefix + "/measurement", params={**query, "item_key": "unknown"}).json()["quality"] == "unavailable"
    detail = client.get(f"/api/v1/ports/{row['ont_port_id']}/detail")
    assert detail.status_code == 200, detail.text
    automatic = detail.json()["onu_rx"]
    assert automatic["origin"] == "olt" and automatic["mode"] == "demo"
    assert automatic["quality"] == "fresh" and automatic["dbm"] == measured.json()["dbm"]
    assert automatic["sample_at"] == measured.json()["sample_at"]
    assert client.get("/api/v1/inventory").json() == before
