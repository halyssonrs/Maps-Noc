import json
import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import preventive_optics
from app.db import connect_database
from app.main import app
from app.security import can_access

URL = "/api/v1/monitoring/preventive"
requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1",
                                 reason="Banco descartável PostgreSQL/PostGIS.")


def test_preventive_is_read_only_and_operators_only():
    assert can_access("admin", "GET", URL)
    assert can_access("operator", "GET", URL)
    assert not can_access("operator", "POST", URL)
    assert not can_access("viewer", "GET", URL)
    path = URL + "/optical-quality"
    assert can_access("operator", "GET", path)
    assert not can_access("viewer", "GET", path)
    assert not can_access("operator", "POST", path)


@requires_db
def test_preventive_history_and_map_from_verified_optical_observations(monkeypatch, tmp_path):
    tag = "PREV-" + uuid4().hex[:8]
    now = 2_000_020_000
    end_day = now // 86400 * 86400
    host = "live:test:" + tag
    samples = f"{host}-rx", f"{host}-state"
    monkeypatch.setattr(preventive_optics, "time", lambda: now)
    with connect_database() as db:
        saved = db.execute("SELECT mode,last_success,last_attempt,failure FROM noc.zabbix_sync").fetchone()
        site = db.execute("SELECT id FROM noc.site WHERE code='POP-DEMO'").fetchone()["id"]
        olt = db.execute("INSERT INTO noc.asset (code,kind,site_id,geom) VALUES (%s,'olt',%s,ST_SetSRID(ST_MakePoint(-46,-23),4326)) RETURNING id",
                         (tag+"-OLT",site)).fetchone()["id"]
        pon = db.execute("INSERT INTO noc.port (asset_id,label,kind,direction) VALUES (%s,'TEST-PON','pon','out') RETURNING id",
                         (olt,)).fetchone()["id"]
        onu = db.execute("""INSERT INTO noc.asset (code,kind,vendor,serial_number,site_id,geom)
                           VALUES (%s,'ont','Huawei',%s,%s,ST_SetSRID(ST_MakePoint(-46.1,-23.1),4326)) RETURNING id""",(tag,tag+"-SN",site)).fetchone()["id"]
        pole = db.execute("INSERT INTO noc.asset (code,kind,geom) VALUES (%s,'pole',ST_SetSRID(ST_MakePoint(-46,-23),4326)) RETURNING id",
                          (tag+"-POLE",)).fetchone()["id"]
        cto = db.execute("""INSERT INTO noc.asset (code,kind,mount_id,geom)
                           VALUES (%s,'cto',%s,ST_SetSRID(ST_MakePoint(-46,-23),4326)) RETURNING id""",
                         (tag+"-CTO",pole)).fetchone()["id"]
        port = db.execute("""INSERT INTO noc.port (asset_id,label,kind,direction,zabbix_metric_role,zabbix_item_key)
                           VALUES (%s,'OPT','optical','in','rx_power','test.rx') RETURNING id""",(onu,)).fetchone()["id"]
        service = db.execute("""INSERT INTO noc.access_service (code,pppoe_login,ont_port_id)
                              VALUES (%s,%s,%s) RETURNING id""",(tag+"-SVC",tag+"-PPPOE-SECRET",port)).fetchone()["id"]
        db.execute("""INSERT INTO noc.onu_registration (onu_asset_id,serial,pon_port_id,slot,onu_id)
                      VALUES (%s,%s,%s,0,1)""",(onu,tag+"-SN",pon))
        db.execute("""INSERT INTO noc.service_correlation (service_id,onu_asset_id,cto_asset_id,evidence,reviewed_point)
                      VALUES (%s,%s,%s,'Sintético',ST_SetSRID(ST_MakePoint(-46.1,-23.1),4326))""",(service,onu,cto))
        db.execute("""INSERT INTO noc.zabbix_host (id,code,name,monitored,availability,availability_at,group_ids,templates)
                    VALUES (%s,%s,%s,true,'online',%s,ARRAY[]::text[],ARRAY[%s])""",(host,tag,tag,now,tag))
        db.execute("""INSERT INTO noc.zabbix_mapping (vendor,template,metric,item_key,online_value,offline_value,max_age_seconds)
                    VALUES ('Huawei',%s,'availability','test.state','1','2',300)""",(tag,))
        db.execute("""INSERT INTO noc.external_reference (source_id,object_kind,external_key,asset_id)
                    SELECT id,'host',%s,%s FROM noc.integration_source WHERE code='ZABBIX-NOC'""",(host,onu))
        for i,key,unit in ((samples[0],"test.rx","dBm"),(samples[1],"test.state","")):
            db.execute("""INSERT INTO noc.zabbix_item (id,host_id,key,name,units,active,supported)
                         VALUES (%s,%s,%s,%s,%s,true,true)""",(i,host,key,key,unit))
        for day_index,level in ((2,-18),(1,-22),(0,-23)):
            for hour in range(1,5):
                stamp = end_day - day_index*86400 + hour*3600
                db.execute("UPDATE noc.zabbix_item SET sample_at=%s,value=%s WHERE id=%s",(stamp,str(level),samples[0]))
                preventive_optics.capture_preventive(db,"live",stamp)
                preventive_optics.capture_preventive(db,"live",stamp)
        for index,state in enumerate(("1","2","1","2","1")):
            stamp = now-4500+index*900
            db.execute("UPDATE noc.zabbix_item SET sample_at=%s,value=%s WHERE id=%s",(stamp,state,samples[1]))
            preventive_optics.capture_preventive(db,"live",stamp)
        db.execute("UPDATE noc.zabbix_item SET sample_at=%s,value='-23' WHERE id=%s",(now-20,samples[0]))
        expired = (now-15*86400)//3600*3600
        db.execute("""INSERT INTO noc.preventive_sample (mode,asset_id,port_id,mapping_id,metric,bucket,sample_at,value)
                      VALUES ('demo',%s,%s,'expired','rx',%s,%s,-20)""",(onu,port,expired,expired))
        db.execute("SET LOCAL ROLE soul_api")
        preventive_optics.capture_preventive(db,"live",now)
        preventive_optics.capture_preventive(db,"demo",now)
        assert not db.execute("SELECT 1 FROM noc.preventive_sample WHERE mapping_id='expired'").fetchone()
        db.execute("UPDATE noc.zabbix_sync SET mode='live',last_success=%s,failure=NULL",(now-10,))
    try:
        with TestClient(app) as client:
            res = client.get(URL, params={"port":port, "days":7})
            assert res.status_code == 200, res.text
            detail = res.json()
            assert detail["fresh"] and detail["onus"][0]["recurrent"]
            assert len([row for row in detail["series"] if row["metric"]=="rx"]) == 13
            assert detail["states"][0]["drops"] == detail["states"][0]["recoveries"] == 2
            assert "PPPOE-SECRET" not in res.text
            summary = client.get(URL, params={"pon":pon}).json()
            assert summary["pon_power"][-1]["median"] == -23
            assert summary["pon_power"][-1]["onus"] == 1
            points = client.get(URL, params={"map_only":"true"}).json()["geojson"]["features"]
            point = next(row for row in points if row["id"]==cto)
            assert point["geometry"]["coordinates"] == [-46,-23]
            assert point["properties"] == dict(mode="live",cto_id=cto,code=tag+"-CTO",affected_onus=1)
            # Current RX, independent of the historical trend, without subscriber identity.
            quality_url = URL + "/optical-quality"
            with connect_database() as db:
                db.execute("UPDATE noc.port SET min_rx_dbm=-25 WHERE id=%s",(port,))
            quality=client.get(quality_url)
            assert quality.status_code == 200, quality.text
            row=next(r for r in quality.json()["ctos"] if r["cto_id"]==cto)
            assert row["registered"]==row["measured"]==row["assessed"]==1
            assert row["worst_rx"]==-23 and row["worst_margin"]==2
            assert row["critical"]==0 and row["warning"]==1
            assert row["expires_at"]==now-20+180
            assert tag+"-PPPOE-SECRET" not in quality.text and tag+"-SN" not in quality.text
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_item SET value='-26' WHERE id=%s",(samples[0],))
            assert next(r for r in client.get(quality_url).json()["ctos"] if r["cto_id"]==cto)["critical"]==1
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_item SET value='-23', units='dB' WHERE id=%s",(samples[0],))
            assert next(r for r in client.get(quality_url).json()["ctos"] if r["cto_id"]==cto)["measured"]==0
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_item SET units='dBm',sample_at=%s WHERE id=%s",(now-181,samples[0]))
            assert next(r for r in client.get(quality_url).json()["ctos"] if r["cto_id"]==cto)["measured"]==0
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_item SET sample_at=%s WHERE id=%s",(now-20,samples[0]))
            assert client.get(URL, params={"port":-1}).status_code == 422
            assert client.get(URL, params={"port":port, "pon":pon}).status_code == 422
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_sync SET failure='Fictício'")
            assert not client.get(quality_url).json()["fresh"]
            assert not client.get(URL, params={"map_only":"true"}).json()["geojson"]["features"]
            assert not client.get(URL, params={"pon":pon}).json()["onus"][0]["recurrent"]
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_sync SET mode='demo',failure=NULL")
            assert not client.get(quality_url).json()["ctos"]
            assert not client.get(URL, params={"port":port}).json()["series"]
            with connect_database() as db:
                db.execute("UPDATE noc.zabbix_sync SET mode='live',failure=NULL")
                db.execute("UPDATE noc.port SET zabbix_item_key='test.other' WHERE id=%s",(port,))
            assert not client.get(URL, params={"port":port}).json()["onus"]
            # The common OLT-only case: both measurements describe this ONU,
            # never the OLT itself. No association until trace is documented.
            later = now + 1200
            monkeypatch.setattr(preventive_optics, "time", lambda: later)
            config = tmp_path / "diagnostico-ficticio.json"
            config.write_text(json.dumps({
                "optical":[{"onu":tag,"key":"test.via.rx[{pon},{onu_id}]","minimum_dbm":-27,"via_olt":True}],
                "onu_states":[{"onu":tag,"key":"test.via.state[{pon},{onu_id}]","online_value":1,"offline_value":2}],
            }))
            monkeypatch.setenv("SOUL_DIAGNOSTIC_RULES_FILE",str(config))
            olt_host = host + ":olt"
            with connect_database() as db:
                db.execute("""INSERT INTO noc.zabbix_host (id,code,name,monitored,availability,availability_at,group_ids,templates)
                              VALUES (%s,%s,%s,true,'online',%s,ARRAY[]::text[],ARRAY[]::text[])""",
                           (olt_host,tag+"-OLT",tag+"-OLT",later))
                db.execute("""INSERT INTO noc.external_reference (source_id,object_kind,external_key,asset_id)
                              SELECT id,'host',%s,%s FROM noc.integration_source WHERE code='ZABBIX-NOC'""",(olt_host,olt))
                db.execute("DELETE FROM noc.external_reference WHERE asset_id=%s AND external_key=%s",(onu,host))
                db.execute("UPDATE noc.service_correlation SET zabbix_host_id=%s WHERE service_id=%s",(olt_host,service))
                db.execute("UPDATE noc.port SET zabbix_item_key=NULL,zabbix_metric_role=NULL WHERE id=%s",(port,))
                for metric,unit,value in (("rx","dBm","-25"),("state","","2")):
                    key = f"test.via.{metric}[TEST-PON,1]"
                    db.execute("""INSERT INTO noc.zabbix_item (id,host_id,key,name,units,active,supported,sample_at,value)
                                  VALUES (%s,%s,%s,%s,%s,true,true,%s,%s)""",
                               (olt_host+metric,olt_host,key,key,unit,later-10,value))
                assert not db.execute(preventive_optics.BINDING_SQL+"SELECT * FROM valid",{
                    "mode":"live","now":later,"via":preventive_optics.via_rules("live"),
                }).fetchall()
                db.execute("INSERT INTO noc.optical_edge (upstream_port_id,downstream_port_id,kind) VALUES (%s,%s,'patch')",
                           (pon,port))
                db.execute("SET LOCAL ROLE soul_api")
                preventive_optics.capture_preventive(db,"live",later)
                db.execute("UPDATE noc.zabbix_sync SET last_success=%s",(later,))
            row=next(r for r in client.get(quality_url).json()["ctos"] if r["cto_id"]==cto)
            assert row["worst_rx"]==-25 and row["measured"]==1
            via = client.get(URL, params={"port":port}).json()
            assert [row["value"] for row in via["series"] if row["metric"]=="rx"] == [-25]
            assert via["states"][0]["latest_state"] == 0
            assert via["onus"][0]["pon_port_id"] == pon and not via["onus"][0]["recurrent"]
            with connect_database() as db:
                db.execute("DELETE FROM noc.optical_edge WHERE downstream_port_id=%s",(port,))
            assert not client.get(URL, params={"port":port}).json()["series"]

    finally:
        with connect_database() as db:
            db.execute("""UPDATE noc.zabbix_sync SET mode=%(mode)s,last_success=%(last_success)s,
                              last_attempt=%(last_attempt)s,failure=%(failure)s""",saved)
