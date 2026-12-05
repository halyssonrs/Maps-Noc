import os

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.zabbix_worker import sync_once


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
client = TestClient(app)
base = "/api/v1/correlation"
link = {
    "customer_code": "CLI-DEMO-01", "username": "demo01@example.test", "onu_serial": "ONU-DEMO0001",
    "olt_code": "OLT-HW-01", "slot": 1, "pon": "0/1/0", "onu_id": 0, "cto_code": "CTO-DEMO-01",
    "point": [-46.598, -23.548], "zabbix_host_id": "demo:1", "evidence": "Ficha técnica de demonstração",
}


def preview(*rows):
    response = client.post(base + "/preview", json={"rows": rows})
    assert response.status_code == 200, response.text
    return response.json()["results"]


def apply(*rows, confirmed=True):
    return client.post(base + "/apply", json={"rows": rows, "confirmed": confirmed})


def test_correlation_review_blocks_unmatched_duplicates_and_conflicts():
    sync_once("demo")
    wrong = dict(link, slot=14, point=[0, 0], zabbix_host_id="demo:2")
    missing = dict(link, username="missing@example.test")
    results = preview(link, wrong, missing, {})
    assert {issue["kind"] for issue in results[0]["issues"]} == {"duplicate", "inconsistent"}
    assert {issue["kind"] for issue in results[1]["issues"]} == {"duplicate", "inconsistent"}
    assert results[2]["issues"][0]["kind"] == "unmatched"
    assert results[3]["issues"][0]["kind"] == "invalid"
    assert apply(link, missing).status_code == 409


def test_confirmed_link_and_radius_lookup(monkeypatch):
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    sync_once("demo")
    assert preview(link) == [{"row": 1, "issues": []}]
    assert apply(link, confirmed=False).status_code == 422
    assert apply(link).status_code == 200
    assert apply(link).status_code == 200
    response = client.get(base, params={"q": link["onu_serial"]})
    assert response.status_code == 200, response.text
    entry, = response.json()["rows"]
    assert entry["olt_code"] == link["olt_code"]
    assert entry["slot"] == 1 and entry["onu_id"] == 0
    assert entry["point"] == link["point"]
    assert entry["issues"] == []
    response = client.post(base + "/accounting", json={"username": entry["username"]})
    assert response.json()["sessions"][0]["state"] == "active"
    response = client.post(base + "/accounting", json={"username": "missing@example.test"})
    assert response.json()["sessions"] == []


def test_revalidates_host_when_binding_changes_after_preview():
    sync_once("demo")
    assert not preview(link)[0]["issues"]
    host = "/api/v1/monitoring/hosts/demo:1"
    asset_id = client.get(host).json()["binding"]["asset_id"]
    try:
        assert client.put(host + "/binding", json={"asset_id": None}).status_code == 200
        result = apply(link)
        assert result.status_code == 409
        assert result.json()["detail"][0]["issues"][0]["kind"] == "unmatched"
    finally:
        assert client.put(host + "/binding", json={"asset_id": asset_id}).status_code == 200
