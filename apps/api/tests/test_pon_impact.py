import os
from dataclasses import asdict
from uuid import uuid4

import pytest
import httpx

from app.db import connect_database
from app.diagnostics import Rules
from app.incident_locator import OpticalAlarm, PppoeObservation, SubscriberPath, Segment
from app.incident_store import persist, read_incidents
from app.incident_telegram import Telegram, deliver_once
from app.noc_locator import locator_alarms
from app.pon_impact import summarize, merge


def samples(olt=1, pon=2):
    paths = [SubscriberPath(i, i+100, olt, pon, 10+(i-1)//4, (Segment(90+i, 1),), True)
             for i in range(1, 13)]
    services = [{"service_id": i, "customer_id": i} for i in range(1, 13)]
    # Duplicate service for first customer; must not inflate totals.
    paths.append(SubscriberPath(13, 101, olt, pon, 10, (Segment(91, 1),), True))
    services.append({"service_id": 13, "customer_id": 1})
    readings = [PppoeObservation(i, "offline" if i <= 7 or i == 13 else "online", 990)
                for i in range(1, 14) if i != 12]
    return paths, services, readings


def test_partial_counts_distinct_customers_and_only_offline_ctos():
    paths, services, readings = samples()
    impact = summarize(paths, services, readings, [OpticalAlarm("pon_partial", 1, 995, 2)],
                       now=1000, quality="ok", distances={(1, 10): 25.5})[(1, 2)]
    assert (impact["total"], impact["offline"], impact["online"], impact["unknown"]) == (12, 7, 4, 1)
    assert [(box["id"], box["status"]) for box in impact["ctos"]] == [(10, "affected"), (11, "mixed")]
    assert impact["ctos"][0]["max_distance_m"] == 25.5
    assert impact["ctos"][0]["located"] == 1
    report = merge({"mode": "live", "quality": "ok", "results": []}, {(1, 2): impact})
    row = report["results"][0]
    assert row["impact"]["offline"] == 7 and not row["candidates"]
    assert "affected_onus" not in row["impact"]


def test_full_alarm_with_no_radius_still_projects_potential_ctos_and_no_cut():
    paths, services, readings = samples()
    impact = summarize(paths, services, readings, [OpticalAlarm("pon_down", 1, 995, 2)],
                       now=1000, quality="unavailable")[(1, 2)]
    assert impact["total"] == 12 and impact["unknown"] == 12 and not impact["radius_available"]
    assert {box["status"] for box in impact["ctos"]} == {"potential"}
    row = merge({"results": []}, {(1, 2): impact})["results"][0]
    assert row["outcome"] == "upstream_or_power" and not row["candidates"]
    # No alarm is not an implicit recovery.
    assert not summarize(paths, services, readings, [], now=1000, quality="ok")


def test_alarm_rules_exact_bound_item_active_clear_and_stale():
    rule = {"olt": "OLT-TESTE", "pon": "0/1/2", "key": "alarm.test[2]",
            "kind": "pon_partial", "active_value": 1, "clear_value": 0}
    rules = Rules(pon_alarms=[rule])
    olts = [{"id": 1, "code": "OLT-TESTE"}]
    ports = [{"id": 2, "olt_id": 1, "label": "0/1/2"}]
    equipment = {1: ("online", 1000, "mock-host")}
    item = {"active": True, "supported": True, "sample_at": 990, "value": "1"}
    items = {("mock-host", rule["key"]): item}
    assert locator_alarms(None, rules, equipment, {}, olts, ports, items, (), 1000) == (
        OpticalAlarm("pon_partial", 1, 990, 2),)
    item["value"] = "0"
    assert locator_alarms(None, rules, equipment, {}, olts, ports, items, (), 1000) == (
        OpticalAlarm("pon_partial", 1, 990, 2, active=False),)
    assert not locator_alarms(None, rules, equipment, {}, olts, ports, items, (), 2000)
    assert not locator_alarms(None, rules, {1: ("online", 1000, None)}, {}, olts, ports, items, (), 1000)
    with pytest.raises(ValueError):
        Rules(pon_alarms=[{**rule, "clear_value": 1}])


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 036.")
@pytest.mark.parametrize("kind,available", [("pon_partial", True), ("pon_down", False)])
def test_full_flow_persist_telegram_and_positive_recovery(kind, available):
    # Real persistence and outbox, entirely synthetic sources and mock Telegram.
    n = int(uuid4().hex[:7], 16)
    olt, pon = n, n+1
    paths, services, readings = samples(olt, pon)
    tg = Telegram("999999:fake_test_value_not_a_bot_1234567", f"-100{n}", "https://noc.example.test")
    sent = []

    def frame(now, signals, read, quality):
        impacts = summarize(paths, services, read, signals, now=now, quality=quality)
        return {"generated_at": now, "olts": [{"id": olt, "code": "OLT-TESTE", "site_id": 1}],
                "sites": [{"id": 1, "name": "POP-TESTE", "city": "Cidade de teste"}],
                "ports": [{"id": pon, "label": "PON 1"}], "ctos": [{"id": 10+i, "code": f"CTO-{i}"} for i in range(3)],
                "zabbix": {"state": "fresh"},
                "localization": merge({"mode": "live", "quality": quality, "results": []}, impacts)}

    active = [OpticalAlarm(kind, olt, 995, pon)]
    quality = "ok" if available else "unavailable"
    with connect_database() as db:
        first = frame(1000, active, readings, quality)
        persist(db, first, paths, readings, active, mode="live", now=1000, destination=tg.key)
        persist(db, frame(1010, active, readings, quality), paths, readings, active, mode="live", now=1010, destination=tg.key)
        row = next(r for r in read_incidents(db, "live") if r["pon_id"] == pon)
        iid = row["id"]
        assert row["telegram"]["opening"] == "pending"
        assert row["impact"]["total"] == 12

    def handler(request):
        import json
        body = json.loads(request.content)
        sent.append(body["text"])
        return httpx.Response(200, json={"ok": True, "result": {"message_id": len(sent)}})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        assert deliver_once(connect_database, http, tg, 1011)
        assert not deliver_once(connect_database, http, tg, 1012)
        assert "Causa não confirmada" in sent[0]
        assert "Cidade de teste" in sent[0]
        assert ("7 de 12" if available else "quantidade offline não confirmada") in sent[0]
        online = [PppoeObservation(p.service_id, "online", 1020) for p in paths]
        cleared = [OpticalAlarm(kind, olt, 1021, pon, active=False)]
        with connect_database() as db:
            for idx, (signals, read, q) in enumerate([(cleared, online, "unavailable"), ([], online, "ok"),
                                                      (cleared, online[:-2], "ok")]):
                now = 1022+idx
                persist(db, frame(now, signals, read, q), paths, read, signals, mode="live", now=now, destination=tg.key)
                assert read_incidents(db, "live", incident_id=iid)[0]["resolved_at"] is None
            persist(db, frame(1030, cleared, online, "ok"), paths, online, cleared, mode="live", now=1030, destination=tg.key)
            persist(db, frame(1035, active, readings, quality), paths, readings, active, mode="live", now=1035, destination=tg.key)
            row = read_incidents(db, "live", incident_id=iid)[0]
            assert row["resolved_at"] == 1030
            assert row["telegram"]["recovery"] == "pending"
            assert len([r for r in read_incidents(db, "live") if r["pon_id"] == pon]) == 1
        assert deliver_once(connect_database, http, tg, 1031)
        assert not deliver_once(connect_database, http, tg, 1032)
        assert "0 de 12" in sent[1]


def test_live_radius_location_lookup_rejects_invalid_and_conflicting_points(monkeypatch):
    from app import radius_locations as locations
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "postgres")
    monkeypatch.setitem(locations.SOURCES, "postgres", lambda users: [
        ("a", -38.1, -4.5), ("b", 0, 0), ("c", -38.1, -4.5), ("c", -38.2, -4.5)])
    assert locations.lookup({"a", "b", "c"}) == ({"a": (-38.1, -4.5)}, "ok")


def test_alarm_scoped_coordinate_lookup(monkeypatch):
    from app import noc_snapshot
    paths = [SubscriberPath(1, 101, 1, 2, 10, (Segment(1, 1),), True),
             SubscriberPath(2, 102, 1, 3, 11, (Segment(2, 1),), True)]
    services = [{"service_id": 1, "customer_id": 1, "pppoe_login": "a"},
                {"service_id": 2, "customer_id": 2, "pppoe_login": "b"}]
    def lookup(users):
        assert users == {"a"}
        return {"a": (-38.1, -4.5)}, "ok"
    monkeypatch.setattr(noc_snapshot, "lookup_locations", lookup)
    distances, quality = noc_snapshot.radius_impact_distances(paths, services, [OpticalAlarm("pon_partial", 1, 995, 2)],
                                                              {10: (-38.1, -4.501), 11: (-38.2, -4.5)})
    assert quality == "ok" and 110 < distances[(1, 10)] < 113
    assert len(distances) == 1


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 036.")
def test_alarm_without_registered_subscribers_is_still_recorded():
    n = int(uuid4().hex[:8], 16)
    alarm = OpticalAlarm("pon_down", n, 995, n+1)
    impacts = summarize([], [], [], [alarm], now=1000, quality="unavailable")
    frame = {"generated_at": 1000, "olts": [], "ports": [], "ctos": [], "zabbix": {"state": "fresh"},
             "localization": merge({"mode": "demo", "quality": "unavailable", "results": []}, impacts)}
    with connect_database() as db:
        persist(db, frame, [], [], [alarm], mode="demo", now=1000, destination="not-a-real-destination")
        row = next(row for row in read_incidents(db, "demo") if row["pon_id"] == n+1)
        assert row["affected_onus"] == 0 and row["impact"]["total"] == 0
        assert row["telegram"]["opening"] is None
