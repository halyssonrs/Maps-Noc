from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from app import radius_sources as sources
from app.main import app
from app.radius import SessionQuery, normalize

client = TestClient(app)
path = "/api/v1/radius/sessions"


def test_demo_current_and_history(monkeypatch):
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    page = client.post(path, json={})
    assert page.headers["cache-control"] == "no-store"
    assert [row["state"] for row in page.json()["sessions"]] == ["active"]
    query = {"username": "demo01@example.test", "active": False, "limit": 1}
    first = client.post(path, json=query).json()
    assert first["has_more"]
    second = client.post(path, json={**query, "offset": 1}).json()
    row, = second["sessions"]
    assert not second["has_more"]
    assert row["state"] == "closed" and row["seconds"] == 1200 * 60
    assert row["nas"] and row["started"] < row["stopped"]
    stale, = client.post(path, json={"username": "demo02@example.test", "active": False}).json()["sessions"]
    assert stale["state"] == "stale" and stale["stopped"] is None
    assert client.post(path, json={"username": "ausente@example.test"}).json()["sessions"] == []
    assert client.post(path, json={"limit": 101}).status_code == 422


@pytest.mark.parametrize("source", ["postgres", "mysql"])
def test_database_contract(monkeypatch, source):
    import pymysql
    from json import dumps
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", source)
    monkeypatch.setattr(sources, "secret", lambda key: dumps({}) if source == "mysql" else "")
    connect = MagicMock()
    monkeypatch.setattr(sources.psycopg if source == "postgres" else pymysql, "connect", connect)
    db = connect.return_value
    conn = db.__enter__.return_value if source == "postgres" else db
    cursor = conn.cursor.return_value.__enter__.return_value
    now = datetime.now(UTC) - timedelta(seconds=3)
    login = "demo'@example.test"
    cursor.fetchall.return_value = [("a", login, "NAS-DEMO", now, None, now, 0)]
    result = client.post(path, json={"username": login}).json()["sessions"]
    assert result[0]["state"] == "active"
    statement, params = cursor.execute.call_args.args
    assert statement.startswith("SELECT ") and "acctstoptime IS NULL" in statement
    assert login not in statement and params[0] == login
    if source == "postgres":
        assert "default_transaction_read_only=on" in connect.call_args.kwargs["options"]
    else:
        assert ("START TRANSACTION READ ONLY",) in [call.args for call in cursor.execute.call_args_list]


def test_rest_mapping_and_read_contract(monkeypatch):
    import json
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "rest")
    config = {"url": "https://radius.example.test/history", "fields": {"id": "uid"}, "collection": "rows"}
    monkeypatch.setattr(sources, "secret", lambda _: json.dumps(config))
    opener = MagicMock()
    monkeypatch.setattr(sources, "build_opener", lambda _: opener)
    now = datetime.now(UTC).isoformat()
    record = dict(uid="demo", username="demo@example.test", nas=None, started=now, stopped=None, updated=None, seconds=None)
    opener.open.return_value.__enter__.return_value.read.return_value = json.dumps({"rows": [record]}).encode()
    result = client.post(path, json={"username": record["username"]})
    assert result.json()["sessions"][0]["seconds"] == 0
    req = opener.open.call_args.args[0]
    assert req.get_method() == "GET" and "active=true" in req.full_url
    assert client.post(path, json={"username": "other@example.test"}).status_code == 503
    config["url"] = "http://radius.example.test/history"
    assert client.post(path, json={}).status_code == 503


def test_staleness_boundary_and_missing_stop():
    now = datetime.now(UTC)
    cutoff = now - timedelta(seconds=900)
    record = dict(id="demo", username="demo", nas=None, started=cutoff, stopped=None, updated=None, seconds=None)
    assert normalize(record, cutoff, now)["state"] == "active"
    record["started"] -= timedelta(seconds=1)
    assert normalize(record, cutoff, now)["state"] == "stale"


def test_failed_source_does_not_look_empty(monkeypatch):
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "unconfigured")
    assert client.post(path, json={}).status_code == 503


def test_unconfigured_radius_never_returns_demo(monkeypatch):
    from app.radius import subscriber_observations

    monkeypatch.delenv("SOUL_RADIUS_SOURCE", raising=False)
    assert client.post(path, json={}).status_code == 503
    assert subscriber_observations(["demo01@example.test"]) == ({}, "disabled")
