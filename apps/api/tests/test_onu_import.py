import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg import connect

from app.main import app
from app.onu_import import match_port
from app.onu_report import ReportError, read_report
from app.security import can_access

PATH = "/api/v1/correlation/onu-imports"


@pytest.mark.parametrize("vendor,header", [
    ("huawei","F/S/P;ONT-ID;ONT SN"),
    ("parks","interface pon;ONU ID;serial onu"),
    ("zte","slot/pon;ONU ID;ONU SN"),
    ("intelbras","Porta GPON;ID ONU;Série ONU"),
])
def test_supported_delimited_profiles_without_claiming_raw_cli(vendor,header):
    rows = read_report("\ufeff" + header + "\n0/1/2;3;ABCD00007123",vendor,"semicolon",{})
    assert rows == [{"row":2,"slot":1,"pon":"0/1/2","onu_id":3,"serial":"ABCD00007123"}]


def test_explicit_mapping_invalid_rows_and_unused_customer_values_ignored():
    rows = read_report("a\tb\tc\td\tCliente\n7\t3\t2\tabcd00007123\tprivado-ficticio\n"
                       "7\t3\t999999\tInválido\tignorar","parks","tab",{"slot":1,"pon":2,"onu_id":3,"serial":4})
    assert rows[0]["serial"]=="ABCD00007123" and rows[0]["slot"]==7
    assert rows[1]["invalid"] and "serial" not in rows[1]
    assert "privado-ficticio" not in str(rows)
    with pytest.raises(ReportError,match="distintas"):
        read_report("serial,slot,pon,onu_id\nABCD0123,1,2,7","huawei","comma",{"serial":2})
    with pytest.raises(ReportError,match="aspas"):
        read_report('serial,slot,pon,onu_id\n"ABCD0123,1,2,7',"huawei","comma",{})


def test_bound_ten_thousand_and_never_infer_frame_when_ambiguous():
    raw = "serial,slot,pon,onu_id\n" + "".join(f"ABCD{i:08X},1,0/1/0,{i}\n" for i in range(10000))
    assert len(read_report(raw,"huawei","comma",{}))==10000
    with pytest.raises(ReportError,match="10.000"):
        read_report(raw+"ABCD00002710,1,0/1/0,10000","huawei","comma",{})
    assert match_port({"pon":"2","slot":7},{1:"0/7/2",2:"1/7/2"},{},{(7,2):[1,2]})[0] is None
    assert match_port({"pon":"0/7/2","slot":7},{1:"0/7/2",2:"1/7/2"},{"0/7/2":[1]},{(7,2):[1,2]})[0]==1


def test_existing_auth_policy():
    assert can_access("admin","POST",PATH)
    assert can_access("operator","POST",PATH+"/1/apply")
    assert not can_access("viewer","GET",PATH)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer Postgres descartável com schema 044.")
def test_bulk_preview_reprocess_atomic_apply_and_preservation(monkeypatch):
    dsn = os.environ["SOUL_DATABASE_URL"]
    monkeypatch.setenv("SOUL_DATABASE_URL",dsn.replace("soul_admin@","soul_api@"))
    monkeypatch.setenv("SOUL_AUTH_REQUIRED","false")
    unique = uuid4().hex[:12].upper()
    serials = ["FICT"+unique+str(i) for i in range(1,6)]
    with connect(dsn) as db:
        def asset(kind, idx, serial=None):
            return db.execute("""INSERT INTO noc.asset(code,kind,geom,serial_number)
                                 VALUES (%s,%s,ST_SetSRID(ST_MakePoint(-38,-3),4326),%s) RETURNING id""",
                              (f"FICT-{unique}-{idx}",kind,serial)).fetchone()[0]
        def port(aid, name, kind, direction):
            return db.execute("""INSERT INTO noc.port(asset_id,label,kind,direction)
                                 VALUES (%s,%s,%s,%s) RETURNING id""",(aid,name,kind,direction)).fetchone()[0]
        olt = asset("olt",0)
        pon1, pon2, pon3 = [port(olt,f"0/1/{i}","pon","out") for i in range(1,4)]
        aids = [asset("ont",i,serial) for i,serial in enumerate(serials,1)]
        inputs = [port(aid,"RX","optical","in") for aid in aids]
        db.execute("INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind) VALUES (%s,%s,'patch')",(pon1,inputs[0]))
        db.execute("INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind) VALUES (%s,%s,'patch')",(pon3,inputs[2]))
        db.execute("""INSERT INTO noc.onu_registration(onu_asset_id,serial,pon_port_id,slot,onu_id)
                      VALUES (%s,%s,%s,1,99)""",(aids[2],serials[2],pon3))

    private = "PRIVADO-TESTE-PPPOE"
    raw = "Serial,Slot,PON,ONU ID,Cliente\n" + "\n".join(
        f"{sn},1,{pon},{onu},{private}" for sn,pon,onu in [
            (serials[0],"0/1/1",7),(serials[1],"0/1/2",8),(serials[2],"0/1/3",91),
            (serials[0],"1",7),("FICT-SEM-ATIVO","0/1/2",10), (serials[3],"0/1/1",500),
            (serials[4],"0/1/1",500)])
    data = {"report":raw,"manufacturer":"huawei","olt_id":olt,"pon_ids":[pon1,pon2,pon3]}
    batch_id = None
    try:
        with TestClient(app) as api:
            invalid = api.post(PATH,json={**data,"pon_ids":[inputs[0]]})
            assert invalid.status_code == 422
            created = api.post(PATH,json=data)
            assert created.status_code==201,created.text
            assert private not in created.text and serials[0] not in created.text
            p = created.json()
            batch_id = p["id"]
            assert p["counts"]=={"ready":1,"pending":2,"conflict":3,"invalid":0,"duplicate":1,"existing":0,"applied":0}
            filtered = api.get(f"{PATH}/{batch_id}?state=conflict&limit=1&offset=1").json()
            assert filtered["total"]==3 and len(filtered["items"])==1
            url=f"{PATH}/{batch_id}/apply"
            assert api.post(url,json={"stamp":p["stamp"],"confirmed":False}).status_code==422
            with connect(dsn) as db:
                assert db.execute("SELECT count(*) FROM noc.onu_registration WHERE onu_asset_id=ANY(%s)",(aids,)).fetchone()[0]==1
                assert private not in str(db.execute("SELECT report_rows FROM noc.onu_import_batch WHERE id=%s",(batch_id,)).fetchone())
                db.execute("INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind) VALUES (%s,%s,'patch')",(pon2,inputs[1]))
            assert api.post(url,json={"stamp":p["stamp"],"confirmed":True}).status_code==409
            with connect(dsn) as db:
                assert db.execute("SELECT count(*) FROM noc.onu_registration WHERE onu_asset_id=ANY(%s)",(aids,)).fetchone()[0]==1
            retry = api.post(f"{PATH}/{batch_id}/reprocess",json={}).json()
            assert retry["counts"]["ready"]==2 and retry["stamp"]!=p["stamp"]
            saved = api.post(url,json={"stamp":retry["stamp"],"confirmed":True})
            assert saved.status_code==200,saved.text
            assert saved.json()["counts"]["applied"]==2 and saved.json()["counts"]["pending"]==1
            assert api.post(url,json={"stamp":retry["stamp"],"confirmed":True}).status_code==409
            with connect(dsn) as db:
                assert db.execute("SELECT onu_id FROM noc.onu_registration WHERE onu_asset_id=ANY(%s) ORDER BY onu_id",(aids,)).fetchall()==[(7,),(8,),(99,)]
                assert db.execute("SELECT count(*) FROM noc.service_correlation WHERE onu_asset_id=ANY(%s)",(aids,)).fetchone()[0]==0
                assert db.execute("SELECT count(*) FROM noc.audit_event WHERE entity_type='onu_import_batch' AND entity_id=%s AND action='onu_import_apply'",(batch_id,)).fetchone()[0]==1
    finally:
        with connect(dsn) as db:
            if batch_id:
                db.execute("DELETE FROM noc.onu_import_batch WHERE id=%s",(batch_id,))
            db.execute("DELETE FROM noc.onu_registration WHERE onu_asset_id=ANY(%s)",(aids,))
            db.execute("DELETE FROM noc.optical_edge WHERE downstream_port_id=ANY(%s)",(inputs,))
            db.execute("DELETE FROM noc.port WHERE asset_id=ANY(%s)",([olt,*aids],))
            db.execute("DELETE FROM noc.asset WHERE id=ANY(%s)",([olt,*aids],))


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer Postgres descartável com schema 044.")
def test_full_10k_preview_remains_paged():
    dsn = os.environ["SOUL_DATABASE_URL"]
    unique = uuid4().hex[:12].upper()
    with connect(dsn) as db:
        olt = db.execute("""INSERT INTO noc.asset(code,kind,geom)
                            VALUES (%s,'olt',ST_SetSRID(ST_MakePoint(-38,-3),4326)) RETURNING id""",
                         (f"FICT-MASS-{unique}",)).fetchone()[0]
        pon = db.execute("INSERT INTO noc.port(asset_id,label,kind,direction) VALUES (%s,'0/1/0','pon','out') RETURNING id",
                         (olt,)).fetchone()[0]
    batch_id = None
    try:
        raw = "serial,slot,pon,onu_id\n" + "\n".join(f"FICT{unique}{i:04d},1,0/1/0,{i}" for i in range(10000))
        with TestClient(app) as api:
            created = api.post(PATH,json={"report":raw,"olt_id":olt,"pon_ids":[pon],"manufacturer":"parks"})
            assert created.status_code==201,created.text[:500]
            result = created.json()
            batch_id = result["id"]
            assert result["counts"]["pending"]==result["total"]==10000
            assert len(result["items"])==50
            last = api.get(f"{PATH}/{batch_id}?state=pending&offset=9999&limit=50").json()
            assert last["items"][0]["row"]==10001
            assert len(last["items"])==1
    finally:
        with connect(dsn) as db:
            if batch_id:
                db.execute("DELETE FROM noc.onu_import_batch WHERE id=%s",(batch_id,))
            db.execute("DELETE FROM noc.port WHERE id=%s",(pon,))
            db.execute("DELETE FROM noc.asset WHERE id=%s",(olt,))
