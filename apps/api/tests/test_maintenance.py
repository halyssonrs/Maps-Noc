from dataclasses import asdict
from datetime import datetime, timezone
from os import getenv
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import maintenance
from app.db import connect_database
from app.incident_locator import OpticalAlarm, PppoeObservation, Segment, SubscriberPath, locate_incidents
from app.incident_store import persist, read_incidents
from app.main import app
from app.pon_impact import merge, summarize
from app.security import can_access, cookie_name, digest

pytestmark = pytest.mark.skipif(getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
ROOT = "/api/v1/noc/maintenance"
ORIGIN = "https://noc.invalid"


@pytest.fixture()
def admin_db():
    with connect_database() as db:
        if db.execute("SELECT to_regclass('noc.maintenance_window') AS t").fetchone()["t"] is None:
            pytest.skip("Requer migração 045.")
    return connect_database()


def iso(at):
    return datetime.fromtimestamp(at, timezone.utc).isoformat()


def test_schedule_cancel_api_role_and_no_auth_suppression_blocked(admin_db, monkeypatch):
    tag = uuid4().hex[:10]
    now = 1800000000
    monkeypatch.setattr(maintenance, "time", lambda: now)
    with admin_db as db:
        pon = db.execute("SELECT id FROM noc.port WHERE kind='pon' ORDER BY id LIMIT 1").fetchone()["id"]
        tokens = {}
        for role in ("admin", "operator", "viewer"):
            token = (role + tag * 5)[:43]
            account = db.execute("INSERT INTO noc.operator_account(username,password_hash,role) VALUES(%s,'fake',%s) RETURNING id",
                                 (role + tag, role)).fetchone()["id"]
            db.execute("INSERT INTO noc.operator_session(token_hash,account_id,expires_at) VALUES(%s,%s,now()+interval '1 h')",
                       (digest(token), account))
            tokens[role] = token
    creds = urlsplit(getenv("SOUL_DATABASE_URL"))
    monkeypatch.setenv("SOUL_DATABASE_URL", urlunsplit(creds._replace(netloc="soul_api@" + creds.netloc.split("@")[-1])))
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", ORIGIN)
    payload = dict(scope="pon", target_id=pon, starts_at=iso(now+60), ends_at=iso(now+360),
                   reason="Limpeza programada no laboratório", confirmed=True, suppress_telegram=True)

    def client(role):
        return TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}, cookies={cookie_name: tokens[role]})

    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    assert client("admin").post(ROOT, json=payload).status_code == 403
    local = client("admin").post(ROOT, json={**payload, "suppress_telegram": False})
    assert local.status_code == 201, local.text
    assert client("admin").post(f"{ROOT}/{local.json()['id']}/cancel",
                                json={"reason":"Fim do teste local", "confirmed":True}).status_code == 200
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    assert client("viewer").get(ROOT).status_code == 403
    assert client("operator").get(ROOT).status_code == 200
    assert client("operator").post(ROOT, json=payload).status_code == 403
    assert client("admin").post(ROOT, json={**payload, "confirmed": False}).status_code == 422
    assert client("admin").post(ROOT, json={**payload, "starts_at": "2027-01-15T08:01:00"}).status_code == 422
    assert client("admin").post(ROOT, json={**payload, "target_id": 2**31}).status_code == 404
    assert client("admin").post(ROOT, json={**payload, "scope": "backbone"}).status_code == 422
    created = client("admin").post(ROOT, json=payload)
    assert created.status_code == 201, created.text
    row = created.json()
    assert row["state"] == "scheduled" and row["starts_at"] == now+60
    assert client("admin").post(ROOT, json=payload).status_code == 409
    now += 180
    assert client("admin").get(ROOT).json()["rows"][0]["state"] == "active"
    cancellation = {"reason":"Atividade adiada no laboratório", "confirmed":True}
    assert client("operator").post(f"{ROOT}/{row['id']}/cancel", json=cancellation).status_code == 403
    cancelled = client("admin").post(f"{ROOT}/{row['id']}/cancel", json=cancellation)
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["state"] == "cancelled"
    assert client("admin").post(f"{ROOT}/{row['id']}/cancel", json=cancellation).status_code == 409
    assert not client("admin").get(ROOT).json()["rows"]
    assert client("operator").get(ROOT+"?history=true").json()["rows"][0]["state"] == "cancelled"

    monkeypatch.undo()
    with connect_database() as db:
        events = db.execute("SELECT action FROM noc.audit_event WHERE entity_type='maintenance' AND entity_id=%s ORDER BY id",
                            (row["id"],)).fetchall()
    assert [event["action"] for event in events] == ["maintenance_create","maintenance_cancel"]


@pytest.mark.parametrize("cancel_early", [False, True])
def test_worker_records_expected_incident_then_releases_only_fresh_match(admin_db, cancel_early):
    tag = uuid4().hex[:10]
    olt = int(tag[:7], 16) + 1000
    pon, other, prior, within = olt+1, olt+2, olt+3, olt+4
    start, end = 1000, 1200
    with admin_db as db:
        existing_actor = db.execute("SELECT id FROM noc.operator_account WHERE role='admin' LIMIT 1").fetchone()
        actor = existing_actor["id"] if existing_actor else db.execute(
            "INSERT INTO noc.operator_account(username,password_hash,role) VALUES(%s,'fake','admin') RETURNING id", (tag,)
        ).fetchone()["id"]
        ids = []
        for target in (pon, prior, within):
            ids.append(db.execute("""INSERT INTO noc.maintenance_window(scope,target_id,target_label,starts_at,ends_at,reason,
                         suppress_telegram,created_at,created_by) VALUES('pon',%s,'PON-LAB',%s,%s,'Janela teste',true,900,%s) RETURNING id""",
                         (target, start, end, actor)).fetchone()["id"])

        def evaluate(target, now, alarm_at, *, active=True, fresh=True):
            paths = [SubscriberPath(i, 100+i, olt, target, 20, (Segment(i, 1),), True) for i in (1, 2)]
            services = [{"service_id": i, "customer_id": i} for i in (1, 2)]
            readings = [PppoeObservation(i, "offline" if active else "online", alarm_at) for i in (1, 2)]
            alarms = [OpticalAlarm("pon_down", olt, alarm_at, target, active=active)]
            impact = summarize(paths, services, readings, alarms, now=now, quality="ok")
            loc = asdict(locate_incidents(paths, readings, alarms, now=now))
            frame = {"generated_at": now, "localization": merge({**loc, "mode":"live","quality":"ok"}, impact),
                     "olts":[{"id":olt,"code":"OLT-LAB","site_id":99}],"ports":[{"id":target,"label":"PON-LAB","olt_id":olt}],
                     "ctos":[{"id":20,"code":"CTO-LAB"}],"zabbix":{"state":"fresh" if fresh else "stale"}}
            persist(db, frame, paths, readings, alarms, mode="live", now=now, destination="dummy")
            return next((row for row in read_incidents(db, "live") if row["pon_id"] == target), None)

        first = evaluate(pon, 1020, 1010)
        assert first["resolved_at"] is None and first["telegram"]["opening"] is None
        assert first["maintenance_muted"] == [ids[0]]
        assert evaluate(other, 1030, 1010)["telegram"]["opening"] == "pending"
        # An older event arriving after the window starts does not qualify as planned.
        assert evaluate(prior, 1030, 999)["telegram"]["opening"] == "pending"
        assert evaluate(prior, 1040, 1039)["telegram"]["opening"] == "pending"
        # An already notified incident still recovers normally during the window.
        assert evaluate(prior, 1050, 1049, active=False)["telegram"]["recovery"] == "pending"
        # An expected incident that resolves during the window has no alerts at all.
        assert evaluate(within, 1050, 1049)["telegram"]["opening"] is None
        recovered = evaluate(within, 1060, 1059, active=False)
        assert recovered["resolved_at"] == 1060 and recovered["telegram"] == {"opening": None, "recovery":None}
        deadline = end
        if cancel_early:
            deadline = 1100
            db.execute("""UPDATE noc.maintenance_window SET cancelled_by=%s,cancelled_at=%s,cancellation_reason='Fim antecipado'
                          WHERE id=%s""", (actor, deadline, ids[0]))
        stale = evaluate(pon, deadline+1, deadline-1)
        assert stale["id"] == first["id"] and stale["telegram"]["opening"] is None
        assert evaluate(pon, deadline+2, deadline+1, fresh=False)["telegram"]["opening"] is None
        released = evaluate(pon, deadline+3, deadline+2)
        assert released["id"] == first["id"] and released["telegram"]["opening"] == "pending"
        assert released["maintenance_windows"] == [ids[0]]
        evaluate(pon, deadline+4, deadline+3)
        assert db.execute("SELECT count(*) AS n FROM noc.incident_telegram_outbox WHERE incident_id=%s AND event_kind='opening'",
                          (first["id"],)).fetchone()["n"] == 1
        assert evaluate(pon, deadline+10, deadline+9, active=False)["telegram"]["recovery"] == "pending"
        db.rollback()


def test_access_matrix():
    assert can_access("operator", "GET", ROOT)
    assert not can_access("viewer", "GET", ROOT)
    assert not can_access("operator", "POST", ROOT)
    assert not can_access("operator", "POST", ROOT + "/1/cancel")
