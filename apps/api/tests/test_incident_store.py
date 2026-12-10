import os
from dataclasses import asdict, replace
from uuid import uuid4

import httpx
import pytest

from app.db import connect_database
from app.incident_locator import Candidate, Evidence, Localization, OpticalAlarm, PppoeObservation, Segment, SubscriberPath
from app.incident_store import persist, read_incidents
from app.incident_telegram import Telegram, claim, deliver_once
from app.security import can_access

requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 028.")


def test_incident_links_only_extend_read_access_to_noc_operational_accounts():
    path = "/api/v1/noc/incidents/12"
    assert can_access("operator", "GET", path)
    assert not can_access("viewer", "GET", path)
    assert not can_access("operator", "POST", path)


def test_telegram_configuration_is_opt_in_and_accepts_only_group_and_https(tmp_path, monkeypatch):
    monkeypatch.delenv("SOUL_INCIDENTS_TELEGRAM", raising=False)
    assert Telegram.from_env() is None
    token_file, chat_file = tmp_path / "token", tmp_path / "chat-id"
    token_file.write_text("999999:fake_test_value_not_a_bot_1234567")
    chat_file.write_text("1234")
    monkeypatch.setenv("SOUL_INCIDENTS_TELEGRAM", "true")
    monkeypatch.setenv("SOUL_TELEGRAM_TOKEN_FILE", str(token_file))
    monkeypatch.setenv("SOUL_TELEGRAM_CHAT_FILE", str(chat_file))
    monkeypatch.setenv("SOUL_INCIDENTS_PUBLIC_URL", "https://noc.example.test")
    with pytest.raises(ValueError):
        Telegram.from_env()
    chat_file.write_text("-1004001234567")
    assert Telegram.from_env().origin == "https://noc.example.test"
    monkeypatch.setenv("SOUL_INCIDENTS_PUBLIC_URL", "http://noc.example.test")
    with pytest.raises(ValueError):
        Telegram.from_env()


def config():
    return Telegram("999999:fake_test_value_not_a_bot_1234567", "-1004001234567", "https://noc.example.test")


def fixture(db, mode="live"):
    tag = uuid4().hex[:10]
    cable = db.execute(
        """INSERT INTO noc.cable (code, name, geom)
           VALUES (%s, 'Cabo fictício', ST_GeomFromText('LINESTRING(-46.6 -23.5,-46.5 -23.5)',4326)) RETURNING id""",
        (f"RAMAL-{tag}",),
    ).fetchone()["id"]
    olt, pon = 100000 + cable, 200000 + cable
    paths = (
        SubscriberPath(1, 501, olt, pon, 103, (Segment(cable, 1),), True),
        SubscriberPath(2, 502, olt, pon, 104, (Segment(cable, 1),), True),
    )
    result = Localization(olt, pon, "candidate", "medium", (Candidate(cable, "cable"),), (501, 502), (103, 104),
                          1, (Evidence("RADIUS", "confirmed_stops_in_window", 990, 2),))
    frame = {"generated_at": 1000, "olts": [{"id": olt, "code": "OLT-TESTE"}],
             "ctos": [{"id": 103, "code": "CTO-A"}, {"id": 104, "code": "CTO-B"}],
             "ports": [{"id": pon, "label": "PON 1"}], "zabbix": {"state": "fresh"},
             "localization": {"mode": mode, "quality": "ok", "results": [asdict(result)]}}
    return frame, paths, result


def advance(frame, result, now, quality="ok"):
    return {**frame, "generated_at": now,
            "localization": {**frame["localization"], "quality": quality, "results": [asdict(result)]}}


@requires_db
def test_persists_one_open_and_one_recovery_and_cannot_reopen_replayed_stops():
    telegram = config()
    sent = []

    def handler(request):
        import json
        body = json.loads(request.content)
        sent.append(body)
        assert body["chat_id"] == telegram.chat_id
        assert "https://noc.example.test/?incidente=" in body["text"]
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 100 + len(sent)}})

    with connect_database() as db:
        frame, paths, result = fixture(db)
        stops = (PppoeObservation(1, "offline", 980), PppoeObservation(2, "offline", 990))
        persist(db, frame, paths, stops, [], mode="live", now=1000, destination=telegram.key)
        persist(db, advance(frame, result, 1010), paths, stops, [], mode="live", now=1010, destination=telegram.key)
        row = next(item for item in read_incidents(db, "live") if item["pon_id"] == result.pon_id)
        incident_id = row["id"]
        assert row["telegram"]["opening"] == "pending"

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        assert deliver_once(connect_database, client, telegram, 1011)
        assert not deliver_once(connect_database, client, telegram, 1012)

        with connect_database() as db:
            clear = replace(result, outcome="no_event", candidates=())
            # Stale sensors, missing observations, and a still-active LOS must not close it.
            online = (PppoeObservation(1, "online", 1015), PppoeObservation(2, "online", 1016))
            persist(db, advance(frame, clear, 1020, quality="unavailable"), paths, online, [], mode="live", now=1020, destination=telegram.key)
            persist(db, advance(frame, clear, 1021), paths, online[:1], [], mode="live", now=1021, destination=telegram.key)
            persist(db, advance(frame, clear, 1022), paths, online,
                    [OpticalAlarm("los", result.olt_id, 1020, result.pon_id, 501)], mode="live", now=1022, destination=telegram.key)
            assert read_incidents(db, "live", incident_id=incident_id)[0]["resolved_at"] is None

            persist(db, advance(frame, clear, 1030), paths, online, [], mode="live", now=1030, destination=telegram.key)
            persist(db, advance(frame, result, 1035), paths, stops, [], mode="live", now=1035, destination=telegram.key)
            row = read_incidents(db, "live", incident_id=incident_id)[0]
            assert row["resolved_at"] == 1030
            assert row["telegram"] == {"opening": "sent", "recovery": "pending"}
            assert "affected_onu_ids" not in row
            assert len([item for item in read_incidents(db, "live") if item["pon_id"] == result.pon_id]) == 1

        assert deliver_once(connect_database, client, telegram, 1031)
        assert not deliver_once(connect_database, client, telegram, 1032)

    assert len(sent) == 2
    assert "Trecho óptico suspeito" in sent[0]["text"]
    assert "Conectividade recuperada" in sent[1]["text"]


@requires_db
def test_demo_and_low_confidence_do_not_send_and_ambiguous_delivery_is_not_retried():
    telegram = Telegram(config().token, "-1004007654321", config().origin)
    with connect_database() as db:
        demo, paths, result = fixture(db, "demo")
        persist(db, demo, paths, (), (), mode="demo", now=1000, destination=telegram.key)
        assert read_incidents(db, "demo")[0]["telegram"]["opening"] is None

        frame, paths, result = fixture(db)
        low = replace(result, confidence="low")
        persist(db, advance(frame, low, 1000), paths, (), (), mode="live", now=1000, destination=telegram.key)
        row = next(item for item in read_incidents(db, "live") if item["pon_id"] == result.pon_id)
        assert row["telegram"]["opening"] is None
        persist(db, advance(frame, result, 1001), paths, (), (), mode="live", now=1001, destination=telegram.key)
        incident_id = row["id"]

    def disconnect(request):
        raise httpx.ReadTimeout("simulated timeout after request")
    with httpx.Client(transport=httpx.MockTransport(disconnect)) as client:
        assert deliver_once(connect_database, client, telegram, 1002)
        assert not deliver_once(connect_database, client, telegram, 1010)
    with connect_database() as db:
        assert read_incidents(db, "live", incident_id=incident_id)[0]["telegram"]["opening"] == "uncertain"


@requires_db
def test_only_explicit_429_defers_attempt_and_does_not_forward_to_different_chat():
    tg = Telegram(config().token, "-1004003214567", config().origin)
    with connect_database() as db:
        frame, paths, result = fixture(db)
        persist(db, frame, paths, (), (), mode="live", now=1000, destination=tg.key)
        assert claim(db, config(), 1001) is None
    attempts = []
    def server(request):
        attempts.append(request)
        if len(attempts) == 1:
            return httpx.Response(429, json={"ok": False, "parameters": {"retry_after": 20}})
        return httpx.Response(200, json={"ok": True, "result": {"message_id": 321}})
    with httpx.Client(transport=httpx.MockTransport(server)) as client:
        assert deliver_once(connect_database, client, tg, 1001)
        assert not deliver_once(connect_database, client, tg, 1020)
        assert deliver_once(connect_database, client, tg, 1021)
        assert not deliver_once(connect_database, client, tg, 1022)
    assert len(attempts) == 2
