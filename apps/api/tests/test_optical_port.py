import os
from decimal import Decimal

import pytest
from app.main import app
from app.optical_port import PortOpticalUpdate, json_value
from fastapi.testclient import TestClient
from pydantic import ValidationError

client = TestClient(app)


def test_optical_update_requires_zabbix_pair():
    with pytest.raises(ValidationError):
        PortOpticalUpdate(revision=1, zabbix_item_key="optical.rx")


def test_optical_update_allows_empty_zabbix():
    assert PortOpticalUpdate(revision=1, connector="SC/APC").zabbix_metric_role is None


def test_json_value_converts_database_scalars():
    assert json_value(Decimal("10.50")) == 10.5
    assert json_value(None) is None


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com demonstração.")
def test_port_optical_update_writes_history():
    inventory = client.get("/api/v1/inventory").json()
    port = next(row for row in inventory["ports"] if row["kind"] == "optical")
    detail = client.get(f"/api/v1/ports/{port['id']}/detail")
    assert detail.status_code == 200, detail.text
    response = client.patch(f"/api/v1/ports/{port['id']}/optical", json={
        "revision": detail.json()["port"]["revision"],
        "connector": "SC/APC",
        "tx_power_dbm": 3,
        "note": "Teste de Fase 1+2",
    })
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["port"]["connector"] == "SC/APC"
    assert body["port"]["tx_power_dbm"] == 3
    assert body["history"]