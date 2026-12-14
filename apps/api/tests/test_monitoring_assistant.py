import os
from collections import defaultdict
from time import time
from uuid import uuid4

from fastapi.testclient import TestClient
from psycopg import connect
from psycopg.rows import dict_row
import pytest

from app import monitoring_assistant as assistant
from app.main import app
from app.security import can_access

PREFIX = "/api/v1/monitoring/assistant"
API = TestClient(app)
IF_KEY = "net.if.status[ifOperStatus.1]"
PORT = {"id": 1, "label": "GE 0/1", "kind": "ethernet", "direction": "out", "editor_fiber_id": None,
        "zabbix_item_key": None, "zabbix_metric_role": None}
ASSET = {"id": 1, "code": "SW-FICTICIO", "name": "Switch fictício", "kind": "switch", "vendor": "Huawei",
         "model": "S6730-H48X6C", "serial_number": "SIM-123"}
HOST = {"id": "42", "code": "SW-FICTICIO", "name": "Switch fictício", "monitored": True,
        "templates": ["Huawei S6730-H48X6C by SNMP"]}


def sample(now, **fields):
    return {"id": "100", "units": "", "key": IF_KEY, "name": "Interface GE 0/1: Operational status",
            "active": True, "supported": True, "sample_at": now - 1, "value": "1", **fields}


def test_host_match_is_exact_unique_and_preserves_preexisting():
    local = defaultdict(list)
    assert assistant.match_host(ASSET, [HOST], {"sw-ficticio": {1}}, local, {}) == (HOST, "sugerido")
    assert assistant.match_host(ASSET, [HOST, {**HOST, "id": "43"}], {}, local, {})[1] == "ambiguo"
    assert assistant.match_host(ASSET, [HOST], {"sw-ficticio": {1, 2}}, local, {})[1] == "ambiguo"
    assert assistant.match_host(ASSET, [HOST], {}, local, {"42": 7})[1] == "ambiguo"
    assert assistant.match_host(ASSET, [HOST], {}, defaultdict(list, {1: ["old"]}), {"old": 1})[1] == "vinculo_sem_cache"
    name_only = {**HOST, "code": "AB-12", "templates": ["Huawei S6730-H48X6C2"]}
    assert assistant.match_host(ASSET, [name_only], {}, local, {})[1] == "sem_correspondencia"
    assert assistant.match_host(ASSET, [{**name_only, "templates": HOST["templates"]}], {}, local, {})[1] == "sugerido"


def test_interfaces_and_onu_need_exact_identity_unit_and_fresh_state():
    now = int(time())
    def port(items, asset=ASSET, p=PORT, ports=None):
        return assistant.port_candidates(asset, p, ports or [p], HOST, items, [], now)
    valid = sample(now)
    assert port([valid]) == ("sugerido", valid, "interface_state")
    assert port([sample(now, key="icmpping")])[0] == "sem_item_compativel"
    assert port([sample(now, value="3")])[0] == "unidade_ou_estado_incompativel"
    assert port([sample(now, units="bps")])[0] == "unidade_ou_estado_incompativel"
    assert port([sample(now, sample_at=now-301)])[0] == "sem_amostra_recente"
    assert port([sample(now, supported=False)])[0] == "sem_amostra_recente"
    assert port([sample(now, name="Interface GE 0/11: Operational status")])[0] == "sem_item_compativel"
    assert port([valid, sample(now, id="102", active=False)])[0] == "ambiguo"
    assert port([valid], p={**PORT, "zabbix_item_key": "preservar"})[0] == "preservado"
    ont = {**ASSET, "kind": "ont"}
    rx = {**PORT, "kind": "optical", "direction": "in"}
    rx_item = sample(now, key="onu.rx", name="ONU RX optical power", units="dBm", value="-19.4")
    assert port([rx_item], ont, rx) == ("sugerido", rx_item, "rx_power")
    assert port([{**rx_item, "units": "dB"}], ont, rx)[0] == "unidade_ou_estado_incompativel"
    assert port([rx_item], ont, rx, [rx, {**rx, "id": 2}])[0] == "ambiguo"


def test_pon_existing_vendor_rule_is_reviewed_without_overwrite():
    now = int(time())
    olt = {**ASSET, "kind": "olt"}
    port = {**PORT, "kind": "pon"}
    item = sample(now, key="gpon.state[GE 0/1]")
    rule = {"metric": "pon_state", "vendor": "Huawei", "template": HOST["templates"][0],
            "item_key": "gpon.state[{target}]", "online_value": "1", "offline_value": "2", "max_age_seconds": 300}
    assert assistant.port_candidates(olt, port, [port], HOST, [item], [rule], now) == ("regra_pon_confirmada", item, None)
    assert assistant.port_candidates(olt, port, [port], HOST, [item], [rule, rule], now)[0] == "regra_pon_ambigua"
    wildcard = {**rule, "template": "Huawei S6730*"}
    assert assistant.port_candidates(olt, port, [port], HOST, [sample(now)], [wildcard], now)[0] == "regra_pon_sem_amostra"


def test_assistant_respects_monitoring_configuration_permissions():
    assert can_access("admin", "POST", PREFIX + "/preview")
    assert can_access("admin", "POST", PREFIX + "/apply")
    assert not can_access("operator", "POST", PREFIX + "/apply")
    assert not can_access("viewer", "POST", PREFIX + "/preview")


def test_export_requires_reviewed_olt_path_exact_rx_and_documented_threshold(monkeypatch):
    now = int(time())
    reviewed = {"olt_id": 2, "pon_port_id": 20, "pon_label": "GPON 0/1/2", "onu_id": 5,
                "cto_asset_id": 3, "ont_port_id": 1, "zabbix_host_id": "77"}
    item = sample(now, key="onu.rx[GPON 0/1/2,5]", units="dBm", value="-16")
    asset = {**ASSET, "kind": "ont", "code": "ONU-SIM"}
    port = {**PORT, "min_rx_dbm": -24}
    bound = defaultdict(list, {2: ["77"]})
    rules = assistant.load_rules("live")[0]
    monkeypatch.setattr(assistant, "covered_path", lambda db, row: True)
    assert assistant.optical_draft(None, asset, [port], [reviewed], bound, {"77": [item]}, rules, now) == {
        "onu": "ONU-SIM", "key": "onu.rx[{pon},{onu_id}]", "minimum_dbm": -24, "via_olt": True, "max_age": 300}
    assert not assistant.optical_draft(None, asset, [{**port, "min_rx_dbm": None}], [reviewed], bound, {"77": [item]}, rules, now)
    monkeypatch.setattr(assistant, "covered_path", lambda db, row: False)
    assert not assistant.optical_draft(None, asset, [port], [reviewed], bound, {"77": [item]}, rules, now)


@pytest.fixture
def pilot(monkeypatch):
    if os.getenv("SOUL_INVENTORY_TEST_DB") != "1":
        pytest.skip("Requer PostgreSQL descartável.")
    dsn = os.environ["SOUL_DATABASE_URL"]
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    monkeypatch.setenv("SOUL_DATABASE_URL", dsn.replace("soul_admin@", "soul_api@"))
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "disabled")
    tag = uuid4().hex[:10]
    code = f"SW-SIM-{tag}"
    host, item = f"sim-{tag}", f"item-{tag}"
    with connect(dsn, row_factory=dict_row) as db:
        old_sync = db.execute("SELECT mode,last_success,last_attempt,failure FROM noc.zabbix_sync").fetchone()
        site = db.execute("INSERT INTO noc.site(code,name,geom) VALUES(%s,'POP laboratório',ST_SetSRID(ST_MakePoint(-38,-3),4326)) RETURNING id",
                          (f"POP-SIM-{tag}",)).fetchone()["id"]
        asset = db.execute("""INSERT INTO noc.asset(code,name,kind,site_id,vendor,model,geom)
                              VALUES(%s,%s,'switch',%s,'Huawei','S6730-H48X6C',ST_SetSRID(ST_MakePoint(-38,-3),4326)) RETURNING id""",
                           (code, code, site)).fetchone()["id"]
        port = db.execute("INSERT INTO noc.port(asset_id,kind,label,direction) VALUES(%s,'ethernet','GE 0/1','out') RETURNING id",
                          (asset,)).fetchone()["id"]
        now = int(time())
        db.execute("""INSERT INTO noc.zabbix_host(id,code,name,monitored,availability,availability_at,group_ids,templates)
                      VALUES(%s,%s,%s,true,'online',%s,ARRAY[]::text[],ARRAY['Huawei S6730-H48X6C'])""",
                   (host, code, code, now))
        db.execute("""INSERT INTO noc.zabbix_item(id,host_id,key,name,units,active,supported,sample_at,value)
                      VALUES(%s,%s,%s,'Interface GE 0/1: Operational status','',true,true,%s,'1')""",
                   (item, host, IF_KEY, now))
        db.execute("UPDATE noc.zabbix_sync SET mode='live',last_success=%s,last_attempt=%s,failure=NULL", (now, now))
    try:
        yield dsn, {"site_id": site}, asset, host, port
    finally:
        with connect(dsn) as db:
            db.execute("DELETE FROM noc.external_reference WHERE asset_id=%s", (asset,))
            db.execute("DELETE FROM noc.port_history WHERE port_id=%s", (port,))
            db.execute("DELETE FROM noc.zabbix_item WHERE host_id=%s", (host,))
            db.execute("DELETE FROM noc.zabbix_host WHERE id=%s", (host,))
            db.execute("DELETE FROM noc.port WHERE id=%s", (port,))
            db.execute("DELETE FROM noc.asset WHERE id=%s", (asset,))
            db.execute("DELETE FROM noc.site WHERE id=%s", (site,))
            db.execute("""UPDATE noc.zabbix_sync SET mode=%(mode)s,last_success=%(last_success)s,
                          last_attempt=%(last_attempt)s,failure=%(failure)s""", old_sync)


def test_explicit_apply_preserves_port_revision_and_rejects_stale_review(pilot):
    dsn, scope, asset, host, port = pilot
    preview = API.post(PREFIX + "/preview", json={"scope": scope})
    assert preview.status_code == 200, preview.text
    review = preview.json()
    assert review["mode"] == "live" and review["rows"][0]["netbox"] == "ausente"
    assert review["radius"]["queried"] == 0
    assert [a["id"] for a in review["actions"]] == [f"host:{asset}", f"port:{port}"]
    apply = {"scope": scope, "stamp": review["stamp"], "selected": [f"port:{port}"], "confirmed": True}
    assert API.post(PREFIX + "/apply", json=apply).status_code == 422
    assert API.post(PREFIX + "/apply", json={**apply, "confirmed": False}).status_code == 422
    with connect(dsn) as db:
        assert not db.execute("SELECT FROM noc.external_reference WHERE asset_id=%s", (asset,)).fetchone()
        db.execute("UPDATE noc.port SET notes='Edição posterior' WHERE id=%s", (port,))
    apply["selected"] += [f"host:{asset}"]
    assert API.post(PREFIX + "/apply", json=apply).status_code == 409
    review = API.post(PREFIX + "/preview", json={"scope": scope}).json()
    response = API.post(PREFIX + "/apply", json={**apply, "stamp": review["stamp"]})
    assert response.status_code == 200, response.text
    assert response.json() == {"hosts": 1, "ports": 1}
    with connect(dsn) as db:
        assert db.execute("SELECT external_key FROM noc.external_reference WHERE asset_id=%s", (asset,)).fetchone()[0] == host
        assert db.execute("SELECT zabbix_item_key,zabbix_metric_role,notes FROM noc.port WHERE id=%s", (port,)).fetchone() == (
            IF_KEY, "interface_state", "Edição posterior")
        assert db.execute("SELECT count(*) FROM noc.port_history WHERE port_id=%s", (port,)).fetchone()[0] == 2
    later = API.post(PREFIX + "/preview", json={"scope": scope}).json()
    assert later["actions"] == [] and later["rows"][0]["status"] == "preservado"


def test_batch_cross_checks_metadata_and_accounting_without_returning_login(pilot, monkeypatch):
    dsn, scope, asset, host, port = pilot
    tag = uuid4().hex[:10]
    login, serial = f"assinante-ficticio-{tag}", f"ONU-SIM-{tag}"
    with connect(dsn, row_factory=dict_row) as db:
        location = "ST_SetSRID(ST_MakePoint(-38,-3),4326)"
        db.execute("UPDATE noc.asset SET kind='olt' WHERE id=%s", (asset,))
        db.execute("UPDATE noc.port SET kind='pon' WHERE id=%s", (port,))
        onu = db.execute(f"""INSERT INTO noc.asset(code,kind,site_id,serial_number,geom)
                         VALUES(%s,'ont',%s,%s,{location}) RETURNING id""",
                         (serial, scope["site_id"], serial)).fetchone()["id"]
        ont_port = db.execute("""INSERT INTO noc.port(asset_id,kind,label,direction) VALUES
                              (%s,'optical','Entrada','in') RETURNING id""", (onu,)).fetchone()["id"]
        cto = db.execute("SELECT id FROM noc.asset WHERE kind='cto' AND deleted_at IS NULL ORDER BY id LIMIT 1").fetchone()["id"]
        service = db.execute("""INSERT INTO noc.access_service(code,pppoe_login,ont_port_id)
                             VALUES(%s,%s,%s) RETURNING id""", (f"SVC-SIM-{tag}", login, ont_port)).fetchone()["id"]
        db.execute("""INSERT INTO noc.onu_registration(onu_asset_id,serial,pon_port_id,slot,onu_id)
                      VALUES(%s,%s,%s,0,1)""", (onu, serial, port))
        db.execute(f"""INSERT INTO noc.service_correlation(service_id,onu_asset_id,cto_asset_id,zabbix_host_id,evidence,reviewed_point)
                       VALUES(%s,%s,%s,%s,'revisão fictícia',{location})""", (service, onu, cto, host))
        object_id = db.execute("""INSERT INTO noc.netbox_object(source_id,object_type,object_id,payload,fingerprint,local_kind,local_id)
                        SELECT id,'device',%s,'{}','simulado','asset',%s FROM noc.integration_source WHERE code='netbox'
                        RETURNING id""", (asset + 9_000_000, asset)).fetchone()["id"]
    calls = []

    def observed(usernames):
        calls.append(usernames)
        return {login: {"state": "online", "nas": "NAS-FICTICIO", "observed_at": int(time())}}, "ok"

    monkeypatch.setattr(assistant, "subscriber_observations", observed)
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "demo")
    try:
        unqueried = API.post(PREFIX + "/preview", json={"scope": scope}).json()
        assert unqueried["radius"]["queried"] == 0 and not calls
        response = API.post(PREFIX + "/preview", json={"scope": scope, "check_radius": True})
        assert response.status_code == 200, response.text
        report = response.json()
        assert len(calls) == 1 and calls[0] == [login]
        assert login not in response.text and "NAS-FICTICIO" not in response.text
        assert report["radius"] == {"state":"ok","mode":"demo","queried":1,"truncated":False}
        olt = next(r for r in report["rows"] if r["asset_id"] == asset)
        assert olt["netbox"] == "vinculado" and olt["correlation"]["host_disagreements"] == 0
        assert olt["correlation"]["queried"] == olt["correlation"]["observed"] == 1
        assert report["stamp"] == unqueried["stamp"]
        with connect(dsn) as db:
            db.execute("UPDATE noc.netbox_object SET last_action='conflict' WHERE id=%s", (object_id,))
        next_review = API.post(PREFIX + "/preview", json={"scope": scope}).json()
        assert next_review["actions"] == [] and next_review["rows"][0]["status"] == "revisao_cruzada"
    finally:
        with connect(dsn) as db:
            db.execute("DELETE FROM noc.netbox_object WHERE id=%s", (object_id,))
            db.execute("DELETE FROM noc.service_correlation WHERE service_id=%s", (service,))
            db.execute("DELETE FROM noc.onu_registration WHERE onu_asset_id=%s", (onu,))
            db.execute("DELETE FROM noc.access_service WHERE id=%s", (service,))
            db.execute("DELETE FROM noc.port WHERE id=%s", (ont_port,))
            db.execute("DELETE FROM noc.asset WHERE id=%s", (onu,))
