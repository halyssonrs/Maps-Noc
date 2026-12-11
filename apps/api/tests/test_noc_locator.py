import os
from time import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import noc_snapshot
from app.db import connect_database
from app.main import app
from app.noc_locator import source_mode


def test_demo_and_live_telemetry_are_not_mixed():
    assert source_mode("demo", "demo") == "demo"
    assert source_mode("live", "postgres") == "live"
    assert source_mode("live", "demo") == "mixed"
    assert source_mode("demo", "postgres") == "mixed"
    assert source_mode("live", "disabled") == "disabled"


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
def test_locator_reads_graph_and_recent_accounting_without_publishing_logins(monkeypatch):
    client = TestClient(app)
    suffix = uuid4().hex[:8]
    seq = 0
    base = "/api/v1/inventory"
    point = [-46.64, -23.52]
    now = int(time())

    def add(route, data):
        result = client.post(base + route, json=data)
        assert result.status_code == 201, result.text
        return result.json()["id"]

    def asset(kind, **extra):
        nonlocal seq
        seq += 1
        return add("/assets", {"kind": kind, "point": point, "name": "Equipamento fictício",
                               "code": f"{kind}-{suffix}-{seq}", **extra})

    def port(owner, name, direction, kind="optical"):
        return add("/ports", {"asset_id": owner, "label": name, "direction": direction, "kind": kind})

    def cable(up, down, label):
        cid = add("/cables", {"name": label, "code": f"{label}-{suffix}", "strand_count": 1,
                               "line": [point, [-46.645, -23.52]]})
        fid = next(row["id"] for row in client.get(base).json()["fibers"] if row["cable_id"] == cid)
        add("/links", {"upstream_port_id": up, "downstream_port_id": down, "fiber_id": fid, "kind": "fiber"})
        return cid

    def split(up, down):
        add("/links", {"upstream_port_id": up, "downstream_port_id": down, "kind": "split"})

    olt, first, branch = asset("olt"), asset("splitter"), asset("splitter")
    pon = port(olt, "1", "out", "pon")
    first_in, first_a, first_b = port(first, "IN", "in"), port(first, "A", "out"), port(first, "B", "out")
    branch_in, branch_a, branch_b = port(branch, "IN", "in"), port(branch, "A", "out"), port(branch, "B", "out")
    cable(pon, first_in, "FEED")
    candidate = cable(first_a, branch_in, "RAMAL")
    for inp, out in [(first_in, first_a), (first_in, first_b), (branch_in, branch_a), (branch_in, branch_b)]:
        split(inp, out)

    readings = {}
    for i, out in enumerate([branch_a, branch_b, first_b]):
        onu = asset("ont")
        terminal = port(onu, "IN", "in")
        cable(out, terminal, f"DROP-{i}")
        login = f"{suffix}-{i}@example.test"
        add("/customers", {"code": f"C-{suffix}-{i}", "name": "Cliente fictício", "point": point,
                           "service": {"code": f"S-{suffix}-{i}", "pppoe_login": login, "ont_port_id": terminal}})
        readings[login] = {"state": "offline" if i < 2 else "online", "observed_at": now - 10 + i, "nas": None}

    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    monkeypatch.setattr(noc_snapshot, "subscriber_observations", lambda _: (readings, "ok"))
    with connect_database() as db:
        db.execute("UPDATE noc.zabbix_sync SET mode = 'demo'")
    data = noc_snapshot.collect(connect_database)
    result, = [row for row in data["localization"]["results"] if row["pon_id"] == pon]
    assert result["outcome"] == "candidate"
    assert result["candidates"] == ({"cable_id": candidate, "scope": "cable", "fiber_ids": ()},)
    assert result["comparison_onu_count"] == 1
    assert all(login not in str(data) for login in readings)

    # Simulate the mapped fresh Zabbix PON state on the real disposable graph.
    sample = {"quality": "fresh", "value": "offline", "sample_at": now,
              "item_key": "pon.test[1]"}
    monkeypatch.setattr(noc_snapshot, "telemetry", lambda db, at: (
        {olt: ("online", now, "synthetic-host")}, {olt: {"1": sample}}, {}, {}))
    monkeypatch.setattr(noc_snapshot, "checkpoint", lambda db: {
        "mode": "demo", "last_success": now, "failure": None})
    data = noc_snapshot.collect(connect_database)
    row = next(r for r in data["localization"]["results"] if r["pon_id"] == pon)
    assert row["outcome"] == "upstream_or_power" and not row["candidates"]
    assert row["impact"]["total"] == 3 and row["impact"]["offline"] == 2
    assert row["impact"]["kind"] == "pon_down"
