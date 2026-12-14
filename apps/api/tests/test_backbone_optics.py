import json
import os
from time import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.backbone_optics import BackboneOpticsConfig, Reading, numeric_value, reading_row
from app.db import connect_database
from app.main import app
from app.security import can_access

PATH = "/api/v1/monitoring/backbone-optics"
HOST = "demo:bbopt-ficticio"
NOW = 1_800_000_000
SYNC = {"mode": "demo", "last_success": NOW - 1, "failure": None}


def mapping(host=HOST):
    return {"link_code": "BB-DEMO-100G", "side": "a", "asset_code": "CORE-01", "port_label": "100G-1",
            "host_id": host, "readings": [{"metric": "rx_power", "lane": 1, "item_key": "opt.rx[1]", "unit": "dBm",
                                           "minimum": {"value": -18}, "maximum": {"item_key": "opt.rx.max[1]"}},
                                          {"metric": "tx_power", "lane": 2, "item_key": "opt.tx[2]", "unit": "dBm"},
                                          {"metric": "fec_corrected_total", "item_key": "fec.corrected", "unit": "codewords"}]}


def test_optical_cache_is_get_only_for_authorized_operator_and_admin():
    assert can_access("operator", "GET", PATH + "/1")
    assert can_access("admin", "GET", PATH + "/1")
    assert not can_access("viewer", "GET", PATH + "/1")
    assert not can_access("operator", "POST", PATH + "/1")


def test_mapping_validation_prevents_guessing_or_reusing_item_identity():
    data = mapping()
    cfg = BackboneOpticsConfig(mode="demo", endpoints=[data])
    assert cfg.endpoints[0].readings[1].lane == 2
    for endpoints in ([data, data], [data, {**data, "side": "z"}], [{**data, "host_id": "live:noc:1"}]):
        with pytest.raises(ValidationError):
            BackboneOpticsConfig(mode="demo", endpoints=endpoints)
    with pytest.raises(ValidationError):
        Reading(metric="rx_power", item_key="opt.rx[1]", lane=1, unit="mW")
    with pytest.raises(ValidationError):
        Reading(metric="temperature", item_key="opt.temperature", unit="°C",
                minimum={"value": 30}, maximum={"value": 10})
    with pytest.raises(ValidationError):
        Reading(metric="rx_power", item_key="opt.rx[1]", unit="dBm",
                maximum={"value": -7, "item_key": "opt.more"})


def item(key, value, units="dBm", **overrides):
    return {"key": key, "units": units, "active": True, "supported": True,
            "value": value, "sample_at": NOW - 3, **overrides}


def test_limit_provenance_and_freshness_without_using_another_lane():
    reading = Reading.model_validate(mapping()["readings"][0])
    rows = {"opt.rx[1]": [item("opt.rx[1]", "-19.1")], "opt.rx.max[1]": [item("opt.rx.max[1]", "-5")]}
    valid = reading_row(reading, rows, SYNC, NOW)
    assert valid["status"] == "fresh" and valid["comparison"] == "below_minimum"
    assert valid["value"] == -19.1 and valid["minimum"]["source"] == "configured"
    assert valid["maximum"]["source"] == "zabbix" and valid["maximum"]["value"] == -5
    assert valid["expires_at"] == NOW + 177
    for incompatible, expected in [
        (item("opt.rx[1]", "-19", units="mW"), "invalid_unit"),
        (item("opt.rx[1]", "-19", sample_at=NOW - 185), "stale"),
        (item("opt.rx[1]", "NaN"), "invalid_value"),
        (item("opt.rx[1]", "-19", active=False), "unavailable"),
    ]:
        changed = reading_row(reading, {**rows, "opt.rx[1]": [incompatible]}, SYNC, NOW)
        assert changed["status"] == expected and changed["value"] is None and changed["comparison"] is None
    duplicate = reading_row(reading, {**rows, "opt.rx[1]": 2 * rows["opt.rx[1]"]}, SYNC, NOW)
    assert duplicate["status"] == "ambiguous" and duplicate["value"] is None
    missing_limit = reading_row(reading, {"opt.rx[1]": rows["opt.rx[1]"]}, SYNC, NOW)
    assert missing_limit["comparison"] == "limits_unavailable"
    inverted = reading_row(reading, {**rows, "opt.rx.max[1]": [item("opt.rx.max[1]", "-20")]}, SYNC, NOW)
    assert inverted["comparison"] == "invalid_limits"
    invalid = reading_row(reading, rows, SYNC, NOW, "mode_mismatch")
    assert invalid["value"] is None and invalid["maximum"]["value"] is None


def test_counter_precision_and_rate_are_distinct():
    assert numeric_value("18446744073709551615", "fec_corrected_total") == "18446744073709551615"
    assert numeric_value("18446744073709551616", "fec_corrected_total") is None
    assert numeric_value("1.5", "fec_corrected_total") is None
    assert numeric_value("1.5", "fec_corrected_rate") == 1.5
    assert numeric_value("-1", "fec_uncorrectable_rate") is None
    assert numeric_value("1e999999999", "fec_uncorrectable_total") is None


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável de inventário.")
def test_api_reads_both_ends_and_refuses_changed_mode_and_identity(monkeypatch, tmp_path):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    host = f"demo:bbopt-{uuid4().hex}"
    with connect_database() as db:
        link = db.execute("SELECT id FROM noc.backbone_link WHERE code='BB-DEMO-100G'").fetchone()
        source = db.execute("SELECT id FROM noc.integration_source WHERE code='ZABBIX-NOC'").fetchone()
        asset = db.execute("SELECT id FROM noc.asset WHERE code='CORE-01'").fetchone()
        saved_sync = db.execute("SELECT mode,last_success,failure FROM noc.zabbix_sync").fetchone()
        now = int(time())
        db.execute("""INSERT INTO noc.zabbix_host (id,code,name,monitored,availability,availability_at,group_ids,templates)
                      VALUES (%s,'BB-LAB','Backbone fictício',true,'unavailable',%s,'{}','{}')""", (host, now))
        db.execute("""INSERT INTO noc.external_reference (source_id,object_kind,external_key,asset_id)
                      VALUES (%s,'host',%s,%s)""", (source["id"], host, asset["id"]))
        for suffix, key, value, unit in [
            ("a", "opt.rx[1]", "-19.1", "dBm"), ("b", "opt.tx[2]", "-1.2", "dBm"),
            ("c", "opt.rx.max[1]", "-5", "dBm"), ("d", "fec.corrected", "18446744073709551615", "codewords"),
        ]:
            db.execute("""INSERT INTO noc.zabbix_item (id,host_id,key,name,units,active,supported,sample_at,value)
                          VALUES (%s,%s,%s,%s,%s,true,true,%s,%s)""",
                       (host + suffix, host, key, key, unit, now, value))
        db.execute("UPDATE noc.zabbix_sync SET mode='demo',last_success=%s,failure=NULL", (now,))
    path = tmp_path / "optics.json"
    endpoint = PATH + f"/{link['id']}"

    def write(value):
        path.write_text(json.dumps(value))
        monkeypatch.setenv("SOUL_BACKBONE_OPTICS_FILE", str(path))

    try:
        write({"mode": "demo", "endpoints": [mapping(host)]})
        # Exercise the role used by the API, not the bootstrap administrator.
        dsn = os.environ["SOUL_DATABASE_URL"]
        with monkeypatch.context() as web:
            web.setenv("SOUL_DATABASE_URL", dsn.replace("soul_admin@", "soul_api@"))
            with TestClient(app) as client:
                response = client.get(endpoint)
                assert response.status_code == 200, response.text
                assert response.headers["cache-control"] == "no-store"
                data = response.json()
                assert data["mode"] == "demo" and data["cache_status"] == "fresh"
                assert data["endpoints"]["a"]["host_id"] == host
                assert data["endpoints"]["z"]["status"] == "not_configured"
                reads = {row["metric"]: row for row in data["endpoints"]["a"]["readings"]}
                assert reads["rx_power"]["value"] == -19.1
                assert reads["tx_power"]["lane"] == 2
                assert reads["fec_corrected_total"]["value"] == "18446744073709551615"
                write({"mode": "demo", "endpoints": [{**mapping(host), "port_label": "outra-porta"}]})
                assert client.get(endpoint).json()["endpoints"]["a"]["status"] == "endpoint_changed"
                write({"mode": "live", "endpoints": [mapping("live:ficticio:1")]})
                assert client.get(endpoint).json()["endpoints"]["a"]["status"] == "mode_mismatch"
                write({"invalid": True})
                assert client.get(endpoint).json()["config_status"] == "invalid"
                write({"mode": "demo", "endpoints": [mapping("demo:sem-vinculo")]})
                assert client.get(endpoint).json()["endpoints"]["a"]["status"] == "host_unconfirmed"
        with connect_database() as db:
            db.execute("UPDATE noc.zabbix_sync SET last_success=%s", (now - 181,))
        write({"mode": "demo", "endpoints": [mapping(host)]})
        with TestClient(app) as client:
            reply = client.get(endpoint).json()
            assert reply["cache_status"] == "stale"
            assert all(row["status"] == "stale" and row["value"] is None for row in reply["endpoints"]["a"]["readings"])
    finally:
        with connect_database() as db:
            db.execute("DELETE FROM noc.zabbix_item WHERE host_id=%s", (host,))
            db.execute("DELETE FROM noc.zabbix_host WHERE id=%s", (host,))
            db.execute("DELETE FROM noc.external_reference WHERE external_key=%s AND object_kind='host'", (host,))
            db.execute("UPDATE noc.zabbix_sync SET mode=%s,last_success=%s,failure=%s",
                       tuple(saved_sync[key] for key in ("mode", "last_success", "failure")))
