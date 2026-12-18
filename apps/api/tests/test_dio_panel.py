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
    model = next(t for t in client.get(base).json()["equipment_templates"] if t["kind"] == "patch_cord" and t["code"] == "COR-OS2-SIMPLEX-SC-UPC-SC-UPC")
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


@pytest.mark.parametrize("kind", ["dio", "odf"])
@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
def test_panel_fuses_two_cables_without_reusing_or_removing_adapter_positions(kind):
    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]

    def post(path, **data):
        response = client.post(base + path, json=data)
        assert response.status_code in (200, 201), response.text
        return response.json()

    local, west, east = [-41, -8], [-41.02, -8.01], [-40.98, -8.01]
    site = post("/sites", code=f"POP-{tag}", name="POP teste", point=local)["id"]
    panel = post("/assets", code=f"DIO-{tag}", name="Painel teste", kind=kind, site_id=site, point=local, capacity=2)["id"]
    olt = post("/assets", code=f"OLT-{tag}", name="OLT teste", kind="olt", site_id=site, point=local)["id"]
    pon = post("/ports", asset_id=olt, label="PON-1", direction="out", kind="pon")["id"]
    def box(side, pt):
        pole = post("/assets", code=f"P-{side}-{tag}", name="Poste", kind="pole", point=pt)["id"]
        return post("/assets", code=f"CEO-{side}-{tag}", name="Caixa", kind="splice", mount_id=pole, point=pt)["id"]

    a, z = box("A", west), box("Z", east)
    post(f"/dio/{panel}/prepare", capacity=2)
    snapshot = client.get(base).json()
    front = next(p["id"] for p in snapshot["ports"] if p["asset_id"] == panel and p["label"] == "IN-01")
    through = next(e["id"] for e in snapshot["links"] if e["upstream_port_id"] == front)
    cord = next(t["id"] for t in snapshot["equipment_templates"] if t["code"] == "COR-OS2-SIMPLEX-SC-UPC-SC-UPC")
    jumper = post("/rack-links", kind="patch", upstream_port_id=pon, downstream_port_id=front, cord_template_id=cord)["id"]
    def cable(code, source, destination, line):
        return post("/cables", code=f"{code}-{tag}", name=code, origin_asset_id=source, destination_asset_id=destination,
                    line=line, strand_count=2, tube_count=1)["id"]

    inbound = cable("A", a, panel, [west, local])
    outbound = cable("B", panel, z, [local, east])
    pigtails = cable("PIGTAIL", panel, z, [local, east])
    post(f"/dio/{panel}/terminate", cable_id=pigtails)
    before = client.get(base).json()
    fibers = {(f["cable_id"], f["strand"]): f["id"] for f in before["fibers"]}
    end = lambda cid, strand: {"kind": "fiber", "fiber_id": fibers[(cid, strand)], "remote_pending": True}
    def connect(src, dst):
        return {"op": "connect", "source": src, "target": dst}

    url = f"{base}/splice-editor/{panel}"
    def save(action):
        revision = client.get(url).json()["revision"]
        return client.post(url, json={"revision": revision, "actions": [action], "positions": {"box": {"x": 350, "y": 20}}})

    assert save({"op": "remove", "edge_id": through}).status_code == 422
    assert save({"op": "remove", "edge_id": jumper}).status_code == 422
    blocked = save(connect(end(inbound, 1), end(pigtails, 2)))
    assert blocked.status_code == 422 and "pigtail" in blocked.json()["detail"], blocked.text
    prior = client.get(base).json()
    assert not any(e["fiber_id"] == fibers[(inbound, 1)] for e in prior["links"])

    action = connect(end(inbound, 1), end(outbound, 2))
    saved = save(action)
    assert saved.status_code == 200, saved.text
    after = client.get(base).json()
    edges = {e["id"]: e for e in after["links"]}
    assert all(edges[e["id"]] == e for e in before["links"])
    incoming_edge, outgoing_edge = [next(e for e in edges.values() if e["fiber_id"] == fibers[key])
                                    for key in ((inbound, 1), (outbound, 2))]
    joined = next(e for e in edges.values() if e["splice_in_edge_id"] == incoming_edge["id"])
    assert joined["splice_out_edge_id"] == outgoing_edge["id"]
    assert joined["upstream_port_id"] == incoming_edge["downstream_port_id"]
    assert joined["downstream_port_id"] == outgoing_edge["upstream_port_id"]
    assert save(action).status_code == 409
    assert save({"op": "remove", "edge_id": joined["id"]}).status_code == 200
    assert {jumper, through, incoming_edge["id"], outgoing_edge["id"]}.issubset(
        {e["id"] for e in client.get(base).json()["links"]}
    )


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
def test_prepare_imported_odf_reuses_numbered_faces_and_rejects_copper_or_ambiguity():
    from app.db import connect_database

    client = TestClient(app)
    base = "/api/v1/inventory"
    tag = uuid4().hex[:8]
    point = [-41, -8]
    def post(path, **data):
        response = client.post(base + path, json=data)
        assert response.status_code in (200, 201), response.text
        return response.json()

    site = post("/sites", code=f"POP-{tag}", name="POP fictício", point=point)["id"]
    def create(suffix, model):
        return post("/assets", code=f"DIO-{suffix}-{tag}", name="Painel fictício",
                    kind="odf", site_id=site, point=point, model=model)["id"]

    dio = create("OPT", "DIO 12 FO")
    ambiguous = create("DUVIDA", "DIO 12 FO")
    copper = create("POE", "Patch panel PoE 12")
    with connect_database() as db:
        def remote_port(asset, label):
            return db.execute("""INSERT INTO noc.port(asset_id,label,kind)
                VALUES (%s,%s,'optical') RETURNING id""", (asset, label)).fetchone()["id"]
        front = remote_port(dio, "Front 01")
        rear = remote_port(dio, "Rear 01")
        remote_port(ambiguous, "Front 01")
        remote_port(ambiguous, "2")
    assert post(f"/dio/{dio}/prepare", capacity=12) == {"positions": 12}
    assert post(f"/dio/{dio}/prepare", capacity=12) == {"positions": 12}

    assert client.post(f"{base}/dio/{ambiguous}/prepare", json={"capacity": 12}).status_code == 422
    assert client.post(f"{base}/dio/{copper}/prepare", json={"capacity": 12}).status_code == 422
    with connect_database() as db:
        assert db.execute("SELECT count(*) AS n FROM noc.port WHERE asset_id=%s", (dio,)).fetchone()["n"] == 24
        assert db.execute("SELECT id FROM noc.optical_edge WHERE upstream_port_id=%s AND downstream_port_id=%s",
                          (front, rear)).fetchone()
        assert db.execute("SELECT direction FROM noc.port WHERE asset_id=%s ORDER BY id",
                          (ambiguous,)).fetchall() == [{"direction": None}, {"direction": None}]
        assert db.execute("SELECT count(*) AS n FROM noc.port WHERE asset_id=%s", (copper,)).fetchone()["n"] == 0
