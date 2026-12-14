import os
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.db import connect_database
from app.main import app
from app.security import can_access

BASE = "/api/v1/optical-sandbox/bidirectional"
db_only = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Banco descartável PostgreSQL/PostGIS.")


def test_direction_wave_and_optical_role_contract():
    with TestClient(app) as client:
        body = dict(onu_port_id=1,technology="XGS-PON",direction="upstream",wavelength_nm=1577)
        assert client.post(BASE+"/calculate",json=body).status_code==422
        body["wavelength_nm"]=1270
        body["losses"]=[dict(edge_id=9,loss_db=1),dict(edge_id=9,loss_db=2)]
        assert client.post(BASE+"/calculate",json=body).status_code==422
        body["losses"]=[dict(edge_id=9,loss_db=-1)]
        assert client.post(BASE+"/calculate",json=body).status_code==422
    assert can_access("operator","POST",BASE+"/measurements")
    assert can_access("admin","POST",BASE+"/measurements")
    assert not can_access("viewer","POST",BASE+"/measurements")
    assert not can_access("viewer","POST",BASE+"/calculate")
    assert can_access("operator","GET","/api/v1/ports/1/detail")
    assert can_access("operator","PATCH","/api/v1/ports/1/optical")
    assert not can_access("operator","DELETE","/api/v1/ports/1/optical")
    assert not can_access("viewer","PATCH","/api/v1/ports/1/optical")


@db_only
@pytest.mark.parametrize("technology,down,up,down_loss,up_loss",[
    ("GPON",1490,1310,12.4,12.6),("XGS-PON",1577,1270,12.34,12.7),
])
def test_same_fiber_path_in_both_directions_calibration_cascades_and_history(monkeypatch,technology,down,up,down_loss,up_loss):
    key = "BI-"+uuid4().hex[:8]
    with connect_database() as db:
        site = db.execute("SELECT id FROM noc.site WHERE code='POP-DEMO'").fetchone()["id"]
        def asset(suffix,kind,profile=None):
            return db.execute("""INSERT INTO noc.asset (code,kind,site_id,geom,splitter_profile)
                                VALUES (%s,%s,%s,ST_SetSRID(ST_MakePoint(-46.6,-23.5),4326),%s) RETURNING id""",
                              (key+suffix,kind,site,Jsonb(profile) if profile else None)).fetchone()["id"]
        def port(asset_id,label,kind,direction,tx=None,minimum=None,tech=None):
            return db.execute("""INSERT INTO noc.port (asset_id,label,kind,direction,technology,tx_power_dbm,min_rx_dbm)
                                VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
                              (asset_id,label,kind,direction,tech or "passive",tx,minimum)).fetchone()["id"]
        def edge(a,z,kind,fiber=None,continuous=False):
            return db.execute("""INSERT INTO noc.optical_edge (upstream_port_id,downstream_port_id,kind,fiber_id,continuous)
                                VALUES (%s,%s,%s,%s,%s) RETURNING id""",(a,z,kind,fiber,continuous)).fetchone()["id"]
        p = port(asset("-OLT","olt"),"PON-FICTICIA","pon","out",4,-28,technology)
        onu = port(asset("-ONU","ont"),"FO","optical","in",2,-26,technology)
        first = asset("-S10-90","splitter",{"outputs":2,"mode":"unbalanced","shares":[10,90],"insertion_db":[10.8,.8]})
        second = asset("-S1X8","splitter",{"outputs":8,"mode":"balanced","insertion_db":[10.5]*8})
        a,z = port(first,"IN","optical","in"),port(first,"OUT-2","optical","out")
        b,y = port(second,"IN","optical","in"),port(second,"OUT-1","optical","out")
        through = asset("-DIO","dio")
        u,v = port(through,"IN","optical","in"),port(through,"OUT","optical","out")
        template = db.execute("""INSERT INTO noc.cable_template (name,construction,strand_count,attenuation_db_km)
                                VALUES (%s,'drop',1,%s) RETURNING id""",
                              (key+"-CAT",Jsonb({"1490":.25,"1310":.35,"1577":.22,"1270":.4}))).fetchone()["id"]
        cable = db.execute("""INSERT INTO noc.cable (code,geom,template_id,measured_m,reserve_m)
                             VALUES (%s,ST_GeomFromText('LINESTRING(-46.6 -23.5,-46.59 -23.5)',4326),%s,1900,100) RETURNING id""",
                           (key+"-CABO",template)).fetchone()["id"]
        fiber = db.execute("INSERT INTO noc.fiber (cable_id,strand) VALUES (%s,1) RETURNING id",(cable,)).fetchone()["id"]
        edge(p,a,"patch")
        splitter = edge(a,z,"split")
        edge(z,u,"fiber",fiber)
        continuity = edge(u,v,"patch",continuous=True)
        # Count the same continuous fibre through the pass-through. The
        # continuation uses a second registered strand and same template.
        cable2 = db.execute("""INSERT INTO noc.cable (code,geom,template_id,measured_m,reserve_m)
                              VALUES (%s,ST_GeomFromText('LINESTRING(-46.59 -23.5,-46.58 -23.5)',4326),%s,1,0) RETURNING id""",
                            (key+"-CABO2",template)).fetchone()["id"]
        fiber2 = db.execute("INSERT INTO noc.fiber (cable_id,strand) VALUES (%s,1) RETURNING id",(cable2,)).fetchone()["id"]
        edge(v,b,"fiber",fiber2)
        edge(b,y,"split")
        edge(y,onu,"patch")
    admin_url = os.environ["SOUL_DATABASE_URL"]
    monkeypatch.setenv("SOUL_DATABASE_URL",admin_url.replace("soul_admin@", "soul_api@"))
    base = dict(onu_port_id=onu,technology=technology,direction="downstream",wavelength_nm=down)
    opts = dict(connector_references=True,splitter_reciprocity=True,reserve_db=3,max_rx_dbm=-6)
    with TestClient(app) as client:
        strict = client.post(BASE+"/calculate",json=base)
        assert strict.status_code==200,strict.text
        assert strict.json()["status"]=="incomplete" and strict.json()["loss_db"] is None
        payload = {**base,**opts}
        response = client.post(BASE+"/calculate",json=payload)
        assert response.status_code==200,response.text
        estimated = response.json()
        assert estimated["status"]=="estimated"
        assert estimated["loss_db"]==pytest.approx(down_loss,abs=.001)
        assert estimated["rx_dbm"]==pytest.approx(4-down_loss,abs=.001)
        assert estimated["margin_db"]==pytest.approx(4-down_loss+26-3,abs=.001)
        assert estimated["overload_margin_db"]==pytest.approx(-6-(4-down_loss),abs=.001)
        assert estimated["distance_m"]==2001
        assert estimated["transmitter"]["port_id"]==p and estimated["receiver"]["port_id"]==onu
        assert next(x for x in estimated["components"] if x["edge_id"]==continuity)["loss_db"]==0
        assert client.post(BASE+"/calculate",json={**payload,"losses":[dict(edge_id=continuity,loss_db=1)]}).status_code==422
        changed = client.post(BASE+"/calculate",json={**payload,"losses":[dict(edge_id=splitter,loss_db=2)]}).json()
        assert changed["loss_db"]==pytest.approx(down_loss+1.2,abs=.001)
        upstream = {**payload,"direction":"upstream","wavelength_nm":up}
        reversed_ = client.post(BASE+"/calculate",json=upstream).json()
        assert reversed_["loss_db"]==pytest.approx(up_loss,abs=.001)
        assert reversed_["rx_dbm"]==pytest.approx(2-up_loss,abs=.001)
        assert reversed_["transmitter"]["port_id"]==onu and reversed_["receiver"]["port_id"]==p
        assert reversed_["components"][0]["start"]["port_id"]==onu
        assert reversed_["components"][0]["input_dbm"]==2
        assert reversed_["components"][-1]["output_dbm"]==reversed_["rx_dbm"]
        assert strict.json()["components"][-1]["output_dbm"] is None
        assert reversed_["components"][-1]["end"]["port_id"]==p
        assert reversed_["path_hash"]==estimated["path_hash"]
        record = dict(budget=upstream,budget_token=reversed_["budget_token"],request_key=str(uuid4()),
                      measured_at=datetime.now(timezone.utc).isoformat(), field_rx_dbm=-14,field_tx_dbm=1.5,method="pon_meter")
        saved = client.post(BASE+"/measurements",json=record)
        assert saved.status_code==201,saved.text
        m = saved.json()["measurements"][0]
        assert m["observed_loss_db"]==15.5
        assert m["estimated_rx_dbm"]==pytest.approx(1.5-up_loss,abs=.001)
        assert m["recorded_difference_db"]==pytest.approx(-14-(1.5-up_loss),abs=.001)
        assert m["current_difference_db"]==pytest.approx(-14-(2-up_loss),abs=.001)
        assert client.post(BASE+"/measurements",json=record).json()["id"]==saved.json()["id"]
        assert client.post(BASE+"/measurements",json={**record,"field_rx_dbm":-13}).status_code==409
        assert not client.post(BASE+"/calculate",json=payload).json()["measurements"]
        assert client.post(BASE+"/calculate",json=upstream).json()["measurements"][0]["id"]==saved.json()["id"]
        assert client.post(BASE+"/measurements",json={**record,"budget_token":"0"*64}).status_code==409
        monkeypatch.setenv("SOUL_DATABASE_URL",admin_url)
        with connect_database() as db:
            assert db.execute("""SELECT count(*) AS total FROM noc.audit_event WHERE action='optical-field-measurement'
                                 AND entity_id=%s""",(saved.json()["id"],)).fetchone()["total"]==1
            db.execute("UPDATE noc.fiber SET inventory_state='maintenance' WHERE id=%s",(fiber,))
        assert client.post(BASE+"/calculate",json=upstream).json()["status"]=="unknown"
        assert client.post(BASE+"/measurements",json=record).status_code==409
