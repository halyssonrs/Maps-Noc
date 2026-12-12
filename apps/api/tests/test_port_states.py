import os
from time import time

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.optical_port import PortOpticalUpdate
from app.port_states import compute_port_states

NOW = 1000
SYNC = {"mode": "live", "last_success": 990, "failure": None}
SWITCH = {"id": 1, "asset_id": 9, "asset_kind": "switch", "vendor": "MikroTik",
          "kind": "ethernet", "label": "ether1", "editor_fiber_id": None,
          "zabbix_item_key": "net.if.status[ifOperStatus.1]", "zabbix_metric_role": "interface_state",
          "zabbix_max_age_seconds": 60}
HOST = {"id": "ficticio-1", "asset_id": 9, "monitored": True, "templates": ["Switch fictício"]}
ITEM = {"host_id": HOST["id"], "key": SWITCH["zabbix_item_key"], "active": True,
        "supported": True, "sample_at": 980, "value": "1"}


def compute(ports=None, hosts=None, items=None, rules=(), sync=SYNC):
    return compute_port_states([SWITCH] if ports is None else ports, [HOST] if hosts is None else hosts,
                               [ITEM] if items is None else items, rules, sync, NOW)


def test_interface_state_exact_key_up_down_and_expiry():
    assert compute()["ports"] == [{"port_id": 1, "state": "online", "sample_at": 980, "valid_for_seconds": 40}]
    assert compute(items=[{**ITEM, "value": "2"}])["ports"][0]["state"] == "offline"
    assert compute(sync={**SYNC, "mode": "demo"})["mode"] == "demo"
    assert PortOpticalUpdate(revision=1, zabbix_item_key=ITEM["key"], zabbix_metric_role="interface_state")


@pytest.mark.parametrize("change", [
    {"value": "0"}, {"value": "3"}, {"value": "7"}, {"value": None}, {"value": "not-a-number"},
    {"active": False}, {"supported": False}, {"sample_at": NOW-61}, {"sample_at": NOW+61},
    {"key": "icmpping"}, {"key": "net.if.status[ifOperStatus.2]"},
])
def test_no_led_from_unmapped_stale_or_invalid_sample(change):
    assert compute(items=[{**ITEM, **change}])["ports"] == []


def test_no_led_for_ambiguous_host_key_passive_or_unmonitored():
    assert compute(hosts=[HOST, {**HOST, "id": "other"}])["ports"] == []
    assert compute(hosts=[{**HOST, "monitored": False}])["ports"] == []
    assert compute(items=[ITEM, {**ITEM, "value": "2"}])["ports"] == []
    assert compute(ports=[SWITCH, {**SWITCH, "id": 2, "label": "ether2"}])["ports"] == []
    assert compute(ports=[{**SWITCH, "asset_kind": "dio"}])["ports"] == []
    assert compute(ports=[{**SWITCH, "zabbix_metric_role": "availability"}])["ports"] == []
    assert compute(ports=[{**SWITCH, "editor_fiber_id": 4}])["ports"] == []


@pytest.mark.parametrize("sync", [
    {"mode": "live", "last_success": 819, "failure": None},
    {"mode": "live", "last_success": 999, "failure": "Falha fictícia"},
    {"mode": None, "last_success": 999, "failure": None},
    {"mode": "live", "last_success": None, "failure": None},
])
def test_collector_failure_never_means_offline(sync):
    assert compute(sync=sync)["ports"] == []


def test_existing_pon_mapping_uses_configured_values_and_exact_port_label():
    port = {**SWITCH, "asset_kind": "olt", "kind": "pon", "vendor": "Huawei", "label": "0/1/0",
            "zabbix_item_key": None, "zabbix_metric_role": None}
    host = {**HOST, "templates": ["OLT fictícia"]}
    rule = {"id": 1, "metric": "pon_state", "vendor": "Huawei", "template": "OLT fictícia",
            "item_key": "pon.state[{target}]", "online_value": "10", "offline_value": "20", "max_age_seconds": 60}
    item = {**ITEM, "key": "pon.state[0/1/0]", "value": "20"}
    assert compute([port], [host], [item], [rule])["ports"][0]["state"] == "offline"
    assert compute([port], [host], [{**item, "value": "10"}], [rule])["ports"][0]["state"] == "online"
    assert compute([port], [host], [{**item, "key": "pon.state[0/1/1]"}], [rule])["ports"] == []
    assert compute([port], [host], [item], [rule, {**rule, "id": 2}])["ports"] == []


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
def test_port_states_endpoint_is_site_scoped_read_only():
    client = TestClient(app)
    inventory = client.get("/api/v1/inventory").json()
    site_id = inventory["sites"][0]["id"]
    response = client.get("/api/v1/monitoring/port-states", params={"site_id": site_id})
    assert response.status_code == 200, response.text
    result = response.json()
    assets = {a["id"] for a in inventory["assets"] if a["site_id"] == site_id}
    eligible = {p["id"] for p in inventory["ports"] if p["asset_id"] in assets}
    assert all(p["port_id"] in eligible for p in result["ports"])
    assert abs(time() - result["generated_at"]) < 30


def test_cache_filters_escape_literal_wildcards():
    from app.port_states import cache_keys
    assert cache_keys([SWITCH], [
        {"metric": "pon_state", "item_key": "pon_state[%{target}]"},
        {"metric": "traffic_in", "item_key": "net.if.in[{target}]"},
    ]) == ([ITEM["key"]], [r"pon\_state[\%%]"])


def test_readonly_http_endpoint_uses_scoped_batched_cache(monkeypatch):
    from app.db import database

    now = int(time())
    calls = []

    class Result:
        def __init__(self, rows):
            self.rows = rows

        def fetchall(self):
            return self.rows

        def fetchone(self):
            return self.rows[0]

    class Cache:
        def execute(self, sql, params=()):
            calls.append((sql, params))
            if sql.startswith("SET TRANSACTION"):
                assert "READ ONLY" in sql
                return Result([])
            if "FROM noc.zabbix_sync" in sql:
                return Result([{**SYNC, "last_success": now - 5}])
            if "FROM noc.port p JOIN noc.asset" in sql:
                assert params[0] == 12 and "a.site_id = %s" in sql
                return Result([SWITCH])
            if "JOIN noc.zabbix_host h" in sql:
                assert params == ([SWITCH["asset_id"]],)
                return Result([HOST])
            if "FROM noc.zabbix_mapping" in sql:
                return Result([])
            if "FROM noc.zabbix_item" in sql:
                assert params == ([HOST["id"]], [ITEM["key"]], [])
                return Result([{**ITEM, "sample_at": now - 2}])
            raise AssertionError(sql)

    def local_cache():
        yield Cache()

    monkeypatch.setitem(app.dependency_overrides, database, local_cache)
    client = TestClient(app)
    response = client.get("/api/v1/monitoring/port-states", params={"site_id": 12})
    assert response.status_code == 200, response.text
    assert response.json()["ports"][0]["state"] == "online"
    assert len(calls) == 6
    assert client.get("/api/v1/monitoring/port-states", params={"site_id": 0}).status_code == 422
