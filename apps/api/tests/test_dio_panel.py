import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.dio_panel import position_number
from app.main import app


@pytest.mark.parametrize("label,direction,position", [("1","in",1),("IN-01","in",1),("Frente 12","in",12),
    ("OUT-12","out",12),("TRASEIRA 3","out",3),("OUT-12","in",None),("A/B","in",None)])
def test_numbered_adapter_positions(label,direction,position):
    assert position_number(label,direction) == position


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1",reason="Banco descartável.")
def test_dio_preserves_front_links_pairs_and_terminates_real_route_to_ceo():
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    def post(path, **data):
        r = client.post(base + path,json=data)
        assert r.status_code in (200,201),r.text
        return r.json()
    point = [-41,-8]
    far = [-41.02,-8.02]
    site = post("/sites",code=f"POP-{tag}",name="POP",point=point)["id"]
    dio = post("/assets",code=f"DIO-{tag}",name="DIO",kind="dio",point=point,site_id=site,capacity=12)["id"]
    olt = post("/assets",code=f"OLT-{tag}",name="OLT",kind="olt",point=point,site_id=site)["id"]
    pole1 = post("/assets",code=f"P1-{tag}",name="Poste",kind="pole",point=far)["id"]
    pole2 = post("/assets",code=f"P2-{tag}",name="Poste",kind="pole",point=point)["id"]
    box = post("/assets",code=f"CEO-{tag}",name="CEO",kind="splice",point=far,mount_id=pole1)["id"]
    def port(asset,label,kind,direction):
        return post("/ports",asset_id=asset,label=label,kind=kind,direction=direction)["id"]
    pons = [port(olt,f"PON {n}","pon","out") for n in (1,2)]
    ins = [port(dio,str(n),"optical","in") for n in (1,2)]
    model = next(t for t in client.get(base).json()["equipment_templates"] if t["kind"] == "patch_cord" and t["code"].startswith("COR-") and not t["code"].startswith("COR-ETH-"))
    def jumper(index):
        return post("/rack-links",kind="patch",upstream_port_id=pons[index],downstream_port_id=ins[index],cord_template_id=model["id"])["id"]
    existing = jumper(0)
    assert post(f"/dio/{dio}/prepare",capacity=12)["positions"] == 12
    # Internal pass-through must not occupy the externally available front.
    other = jumper(1)
    before = client.get(base).json()
    assert len([p for p in before["ports"] if p["asset_id"] == dio]) == 24
    assert post(f"/dio/{dio}/prepare",capacity=12)["positions"] == 12
    again = client.get(base).json()
    assert [p["id"] for p in again["ports"] if p["asset_id"] == dio] == [p["id"] for p in before["ports"] if p["asset_id"] == dio]
    route = post("/cables",code=f"CABO-{tag}",name="Cabo",line=[far,[-41.01,-8.01],point],strand_count=12,tube_count=1,
                 origin_asset_id=box,destination_site_id=site,pole_ids=[pole1,pole2])["id"]
    assert post(f"/dio/{dio}/terminate",cable_id=route,reverse=True) == {"created":12,"fibers":12}
    finished = client.get(base).json()
    cable = next(c for c in finished["cables"] if c["id"] == route)
    assert cable["origin_asset_id"] == dio and cable["destination_asset_id"] == box
    assert cable["geometry"]["coordinates"][0] == point and cable["pole_ids"] == [pole2,pole1]
    ids = {f["id"] for f in finished["fibers"] if f["cable_id"] == route}
    spans = [link for link in finished["links"] if link["fiber_id"] in ids]
    assert len(spans)==12 and {existing,other}.issubset({e["id"] for e in finished["links"]})
    rear1 = next(p["id"] for p in finished["ports"] if p["asset_id"] == dio and p["label"] == "OUT-01")
    end = next(e["downstream_port_id"] for e in spans if e["upstream_port_id"] == rear1)
    trace = client.get(f"{base}/splice-editor/{box}/path/{end}").json()
    assert trace["complete"] and [s["port_id"] for s in trace["steps"]] == [pons[0],ins[0],rear1,end]
    assert post(f"/dio/{dio}/terminate",cable_id=route,reverse=False)["created"] == 0
    another = post("/cables",code=f"OUTRO-{tag}",name="Cabo",line=[point,far],strand_count=12,tube_count=1,
                   origin_asset_id=dio,destination_asset_id=box)["id"]
    rejected = client.post(f"{base}/dio/{dio}/terminate",json={"cable_id":another})
    assert rejected.status_code == 409, rejected.text
    after = client.get(base).json()
    assert not any(e["fiber_id"] in {f["id"] for f in after["fibers"] if f["cable_id"] == another} for e in after["links"])
