import json
import os
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from time import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.zabbix_client import READ_METHODS, ZabbixClient, ZabbixError
from app.zabbix_metrics import equipment_state, series, target_for
from app.zabbix_sync import collect
from app.zabbix_worker import sync_once


@contextmanager
def fake_zabbix(version="7.4.0", *, tls=None):
    calls = []
    groups_property = "groups" if version.startswith("6.0") else "hostgroups"

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            method = request["method"]
            calls.append((method, request, self.headers.get("Authorization")))
            result = {
                "apiinfo.version": version,
                "hostgroup.get": [{"groupid": "7", "name": "OLTs fictícias"}],
                "host.get": [{"hostid": "2", "host": "demo-olt", "name": "OLT teste", "status": "0",
                              groups_property: [{"groupid": "7"}], "parentTemplates": [{"name": "OLT teste"}],
                              "interfaces": [{"main": "1", "type": "1", "available": "1"},
                                             {"main": "1", "type": "2", "available": "2"}]}],
                "item.get": [{"itemid": "21", "hostid": "2", "key_": "pon.state[0/1/0]", "name": "PON", "units": "",
                              "lastclock": "999", "lastvalue": "2", "value_type": "3", "state": "0", "status": "0"}],
                "problem.get": [{"eventid": "23", "objectid": "30", "name": "Falha fictícia", "severity": "4",
                                 "clock": "995", "acknowledged": "0", "r_eventid": "0"},
                                {"eventid": "24", "objectid": "30", "r_eventid": "27"}],
                "trigger.get": [{"triggerid": "30", "hosts": [{"hostid": "2"}, {"hostid": "999"}]}],
            }[method]
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}).encode())

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        if tls is not None:
            server.socket = tls.wrap_socket(server.socket, server_side=True)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"{'https' if tls is not None else 'http'}://127.0.0.1:{server.server_port}/zabbix", calls
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.parametrize("version", ["6.0.40", "7.4.0", "8.0.0"])
def test_rpc_collects_vendors_read_only_compatible_with_legacy_and_bearer(version):
    with fake_zabbix(version) as (url, calls):
        client = ZabbixClient(url, "fictitious-test-token")
        with pytest.raises(ZabbixError, match="de leitura"):
            client.call("host.update", {"hostid": "2"})
        snapshot = collect(client, 1000, ["7"])

    assert set(method for method, _, _ in calls) == READ_METHODS
    assert calls[0][1]["params"] == [] and calls[0][2] is None and "auth" not in calls[0][1]
    if version.startswith("6.0"):
        assert all(call.get("auth") == "fictitious-test-token" and header is None for _, call, header in calls[1:])
    else:
        assert all("auth" not in call and header == "Bearer fictitious-test-token" for _, call, header in calls[1:])
    assert snapshot.hosts[0]["availability"] == "offline"
    assert snapshot.hosts[0]["group_ids"] == ["7"]
    assert snapshot.items[0]["sample_at"] == 999
    assert [(item["id"], item["host_id"]) for item in snapshot.problems] == [("23", "2")]


def test_freshness_rate_conversion_and_missing_values():
    item = {"key": "net.if.in[pon-1]", "active": True, "supported": True, "sample_at": 900, "value": "10"}
    rule = {"id": 1, "metric": "traffic_in", "item_key": "net.if.in[{target}]", "max_age_seconds": 90, "traffic_unit": "Mbps"}
    sample = series([item], [rule], 1000)[0]
    assert (sample["target"], sample["value"], sample["quality"]) == ("pon-1", 10_000_000, "stale")
    assert series([{**item, "value": None}], [rule], 1000)[0]["quality"] == "unavailable"
    assert series([{**item, "sample_at": 995, "value": "0"}], [rule], 1000)[0]["value"] == 0
    assert target_for("net.if.inextra", "net.if.in[{target}]") is None
    host = {"monitored": True, "availability": "offline", "availability_at": 900}
    assert equipment_state(host, [], [], 1000)[0] == "offline"
    assert equipment_state(host, [], [], 1100)[0] == "stale"
    assert equipment_state({**host, "monitored": False}, [], [], 1000)[0] == "unavailable"


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 004.")
def test_demo_storage_api_mapping_and_failed_sync_preserve_current_records(monkeypatch):
    sync_once("demo")
    client = TestClient(app)
    base = "/api/v1/monitoring"
    response = client.get(base + "/status")
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["sync"]["mode"] == "demo"
    assert {row["host_id"]: row["status"] for row in data["assets"] if row["host_id"]} == {
        "demo:1": "online", "demo:2": "offline", "demo:3": "stale", "demo:4": "unavailable",
    }
    list_response = client.get(base + "/hosts", params={"group_id": "demo:g1"})
    assert list_response.status_code == 200, list_response.text
    assert len(list_response.json()) == 4
    details = client.get(base + "/hosts/demo:2").json()
    assert details["status"] == "offline" and details["problems"][0]["severity"] == 4
    assert any(row["metric"] == "onu_online" and row["value"] == 0 for row in details["telemetry"])
    assert any(row["metric"] == "traffic_in" and row["value"] == 1854000000 for row in details["telemetry"])
    assert set(row["vendor"] for row in client.get(base + "/config").json()["mappings"]) == {
        "Huawei", "Parks", "ZTE", "Intelbras",
    }

    mapping = {"vendor": "Huawei", "template": "SOUL Demo Huawei", "metric": "availability",
               "item_key": f"icmp.ficticio[{uuid4().hex}]", "online_value": "1", "offline_value": "0"}
    added = client.post(base + "/mappings", json=mapping)
    assert added.status_code == 201, added.text
    assert client.get(base + "/hosts/demo:1").json()["status"] == "unavailable"
    assert client.delete(base + f"/mappings/{added.json()['id']}").status_code == 204
    assert client.get(base + "/hosts/demo:1").json()["status"] == "online"

    monkeypatch.setenv("ZABBIX_URL", "http://example.test")
    monkeypatch.delenv("ZABBIX_TOKEN_FILE", raising=False)
    sync_once("live", clock=lambda: time() + 1)
    after = client.get(base + "/status").json()
    assert after["sync"]["failure"]
    assert after["sync"]["last_success"] == data["sync"]["last_success"]
    assert len(client.get(base + "/hosts").json()) == 4
    assert client.post(base + "/refresh").status_code == 202
    sync_once("demo")
