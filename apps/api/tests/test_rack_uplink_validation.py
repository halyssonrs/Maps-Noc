import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app, create_rack_link, validate_port_type
from app.schemas import LinkCreate
from app.topology import rack_patch_media


def port(id, asset, kind, site=1, direction="in", internal=False):
    return {"id": id, "asset_id": id, "asset_kind": asset, "kind": kind, "site_id": site,
            "direction": direction, "editor_fiber_id": 1 if internal else None}


class DB:
    def __init__(self, ports, *, occupied=False, catalog=True):
        self.ports = {p["id"]: p for p in ports}
        self.occupied = occupied
        self.catalog = catalog
        self.writes = []

    def execute(self, sql, args=()):
        row = None
        if "SELECT 1 FROM noc.optical_edge" in sql:
            row = {"hit": 1} if self.occupied else None
        elif "JOIN noc.asset" in sql:
            row = self.ports.get(args[0])
        elif "FROM noc.equipment_template" in sql:
            row = {"id": 40} if self.catalog else None
        elif "WITH RECURSIVE" in sql:
            row = {"found": False}
        elif "INSERT INTO noc.optical_edge" in sql:
            self.writes.append(args)
            row = {"id": 80}
        return SimpleNamespace(fetchone=lambda: row)


@pytest.mark.parametrize(("peer", "medium"), [
    ("switch", "optical"), ("router", "optical"), ("olt", "optical"), ("dio", "optical"), ("odf", "optical"),
    ("switch", "ethernet"), ("router", "ethernet"), ("olt", "ethernet"),
])
def test_switch_patch_registers_only_compatible_endpoint_types(peer, medium):
    ports = [port(1, "switch", medium), port(2, peer, medium)]
    db = DB(ports)
    model = 40 if medium == "optical" else None
    assert rack_patch_media(*ports) == medium
    assert create_rack_link(LinkCreate(kind="patch", upstream_port_id=1, downstream_port_id=2,
                                     cord_template_id=model), db) == {"id": 80}
    assert db.writes == [(1, 2, "patch", None, "", model)]


@pytest.mark.parametrize(("end", "model", "expected", "flags"), [
    (port(2, "olt", "pon"), 40, 422, {}),
    ({**port(2, "switch", "optical"), "asset_id": 1}, 40, 422, {}),
    (port(2, "switch", "optical", site=2), 40, 422, {}),
    (port(2, "switch", "optical", internal=True), 40, 422, {}),
    (port(2, "switch", "ethernet"), 40, 422, {}),
    (port(2, "switch", "optical"), None, 422, {}),
    (port(2, "switch", "optical"), 40, 409, {"occupied": True}),
    (port(2, "router", "ethernet"), 40, 422, {}),
    (port(2, "dio", "optical", site=2), 40, 422, {}),
    (port(2, "dio", "optical", internal=True), 40, 422, {}),
    (port(2, "dio", "optical"), None, 422, {}),
    (port(2, "dio", "optical"), 40, 422, {"catalog": False}),
    (port(2, "dio", "optical"), 40, 409, {"occupied": True}),
])
def test_rack_patch_rejects_invalid_or_occupied_ports(end, model, expected, flags):
    db = DB([port(1, "switch", "optical"), end], **flags)
    with pytest.raises(HTTPException) as err:
        create_rack_link(LinkCreate(kind="patch", upstream_port_id=1, downstream_port_id=2,
                                    cord_template_id=model), db)
    assert err.value.status_code == expected
    assert not db.writes


def test_optical_uplinks_can_be_registered_on_switch_and_router_but_not_pon():
    for asset in ("switch", "router"):
        validate_port_type(asset, SimpleNamespace(kind="optical", direction="in"))
        with pytest.raises(HTTPException):
            validate_port_type(asset, SimpleNamespace(kind="pon", direction="out"))


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
def test_switch_to_switch_with_generated_bidirectional_ports_and_no_duplicate_cords():
    client=TestClient(app)
    base="/api/v1/inventory"
    tag=uuid4().hex[:8]
    point=[-46.6,-23.5]
    def post(path,**body):
        r=client.post(base+path,json=body)
        assert r.status_code==201,r.text
        return r.json()
    site=post("/sites",code=f"SW-POP-{tag}",name="POP fictício",point=point)["id"]
    second=post("/sites",code=f"SW-OTHER-{tag}",name="Outro POP fictício",point=point)["id"]
    def switch(suffix,pop):
        return post("/assets",code=f"SW-{tag}-{suffix}",name="Switch fictício",kind="switch",site_id=pop,point=point,
            vendor="Huawei",model="S6730-H24X6C",port_plan={})["id"]
    a,b,c=switch("A",site),switch("B",site),switch("C",second)
    snapshot=client.get(base).json()
    port_ids={(p["asset_id"],p["label"]):p["id"] for p in snapshot["ports"]}
    def p(asset,label): return port_ids[asset,label]
    a1,b1=p(a,"100GE0/0/1"),p(b,"100GE0/0/1")
    assert all(p["direction"]=="out" for p in snapshot["ports"] if p["id"] in (a1,b1))
    cord=next(t["id"] for t in snapshot["equipment_templates"] if t["kind"]=="patch_cord" and
        len(t["ports"])>=2 and all(p["kind"]=="optical" for p in t["ports"]))
    def wire(first,last,model=cord,expected=201):
        result=client.post(base+"/rack-links",json={"kind":"patch","upstream_port_id":first,
            "downstream_port_id":last,"cord_template_id":model})
        assert result.status_code==expected,result.text
        return result.json()
    # Reject same-device loopback and distinct POPs before recording anything.
    wire(a1,p(a,"100GE0/0/2"),expected=422)
    wire(a1,p(c,"100GE0/0/1"),expected=422)
    wire(a1,p(b,"MEth0/0/1"),expected=422)
    wire(a1,b1,model=None,expected=422)
    link=wire(a1,b1)
    # Reverse and alternate peers both must reject an occupied port.
    wire(b1,a1,expected=409)
    wire(p(a,"100GE0/0/2"),b1,expected=409)
    # RJ45 uplinks are bidirectional too; optical cord is forbidden.
    eth_a,eth_b=p(a,"MEth0/0/1"),p(b,"MEth0/0/1")
    wire(eth_a,eth_b,expected=422)
    ethernet=wire(eth_a,eth_b,model=None)
    updated=client.get(base).json()
    assert [l["id"] for l in updated["links"] if l["upstream_port_id"]==a1 or l["downstream_port_id"]==b1]==[link["id"]]
    edge=next(l for l in updated["links"] if l["id"]==ethernet["id"])
    assert edge["cord_template_id"] is None
