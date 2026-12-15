import os
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.hardware_ports import PROFILES, lookup, planned_ports
from app.main import app
from app.schemas import AutomaticPortPlan, InstalledPonBoard

def test_complete_reference_catalog_is_distinct_and_matches_existing_models():
    assert len(PROFILES) == 83
    assert len({(p["vendor"],p["model"]) for p in PROFILES}) == 83
    for p in PROFILES:
        kind = "switch" if p["category"] == "network" else "olt"
        assert lookup(kind, p["vendor"], p["model"]) == p
        assert p["source"].startswith("https://")
        assert len({i[0].casefold() for i in p["ports"]}) == len(p["ports"])
    assert lookup("switch","Huawei","S6730") is None
    assert lookup("router","MikroTik","CCR2116-12G-4S-Plus")["model"] == "CCR2116-12G-4S+"

def test_physical_switch_olt_and_router_counts_and_combo():
    sw=planned_ports("switch","Huawei","S6730-H48X6C",AutomaticPortPlan())
    assert len(sw)==55 and sum(p["kind"]=="optical" for p in sw)==54
    assert all(p["technology"]=="ethernet" for p in sw)
    mik=planned_ports("router","MikroTik","CCR2116-12G-4S+",AutomaticPortPlan())
    assert len(mik)==17 and sum(p["kind"]=="optical" for p in mik)==4
    parks=planned_ports("olt","Parks","Fiberlink 30028",AutomaticPortPlan())
    assert sum(p["kind"]=="pon" for p in parks)==8
    assert sum(p["kind"]=="optical" for p in parks)==2
    assert sum(p["kind"]=="ethernet" for p in parks)==9
    itbs=planned_ports("olt","Intelbras","OLT 8820 G",AutomaticPortPlan(combo_copper=["COMBO-1"]))
    assert len(itbs)==19 and next(p for p in itbs if p["label"]=="COMBO-1")["kind"]=="ethernet"

def test_modular_chassis_creates_only_explicitly_installed_boards():
    p=planned_ports("olt","Huawei","MA5800-X2",AutomaticPortPlan(boards=[InstalledPonBoard(slot=1,ports=16)],uplinks={"SFP+":4}))
    assert len(p)==20
    assert {x["label"] for x in p if x["kind"]=="pon"}=={f"0/1/{i}" for i in range(16)}
    assert planned_ports("olt","Huawei","MA5800-X7",AutomaticPortPlan())==[]
    with pytest.raises(HTTPException):
        planned_ports("olt","Huawei","MA5800-X2",AutomaticPortPlan(boards=[InstalledPonBoard(slot=3,ports=16)]))
    with pytest.raises(HTTPException):
        planned_ports("olt","ZTE","C610",AutomaticPortPlan())

@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Banco descartável")
def test_port_plan_atomic_creation_and_existing_dio_and_switch():
    c=TestClient(app)
    base="/api/v1/inventory"
    suffix=uuid4().hex[:8]
    def create(kind,**extra):
        payload={"code":f"TEST-PORT-{kind}-{uuid4().hex[:8]}","name":"Equipamento fictício","kind":kind,"point":[-46.6,-23.5],**extra}
        r=c.post(base+"/assets",json=payload)
        assert r.status_code==201,r.text
        return r.json()["id"]
    sw=create("switch",vendor="Huawei",model="S6730-H48X6C",port_plan={})
    dio=create("dio",capacity=12,port_plan={})
    old=create("router",vendor="MikroTik",model="CCR2116-12G-4S+")
    def patch(asset,body):
        r=c.patch(f"{base}/assets/{asset}",json=body)
        assert r.status_code==200,r.text
    patch(old,{"port_plan":{}})
    patch(old,{"port_plan":{}})
    template=next(t for t in c.get(base).json()["equipment_templates"] if t["model"]=="MA5800-X2" and t["vendor"]=="Huawei")
    olt=create("olt",template_id=template["id"],port_plan={"boards":[{"slot":1,"ports":16}],"uplinks":{"SFP+":4}})
    snapshot=c.get(base).json()
    assert sum(p["asset_id"]==olt and p["kind"]=="pon" for p in snapshot["ports"])==16
    assert sum(p["asset_id"]==olt and p["kind"]=="optical" for p in snapshot["ports"])==4
    assert sum(p["asset_id"]==sw for p in snapshot["ports"])==55
    ps=[p for p in snapshot["ports"] if p["asset_id"]==dio]
    assert len(ps)==24 and len({p["label"] for p in ps})==24
    ids={p["id"] for p in ps}
    assert sum(l["upstream_port_id"] in ids and l["downstream_port_id"] in ids and l["kind"]=="patch" for l in snapshot["links"])==12
    assert sum(p["asset_id"]==old for p in snapshot["ports"])==17
    code="BAD-BOARD-"+suffix
    bad=c.post(base+"/assets",json={"code":code,"kind":"olt","name":"OLT fictícia","point":[-46.6,-23.5],"vendor":"Huawei","model":"MA5800-X2","port_plan":{"boards":[{"slot":3,"ports":16}]}})
    assert bad.status_code==422
    assert not any(a["code"]==code for a in c.get(base).json()["assets"])
    # Existing unrelated port protects the equipment; no duplicate or partially written change.
    partial=create("olt",vendor="Parks",model="30028")
    r=c.post(base+"/ports",json={"asset_id":partial,"label":"PON manual","kind":"pon","direction":"out"})
    assert r.status_code==201,r.text
    conflict=c.patch(f"{base}/assets/{partial}",json={"name":"Tentativa","port_plan":{}})
    assert conflict.status_code==409
    s=c.get(base).json()
    assert sum(p["asset_id"]==partial for p in s["ports"])==1
    assert next(a for a in s["assets"] if a["id"]==partial)["name"]!="Tentativa"


def test_confirmed_import_aliases_match_fixed_chassis_without_matching_variants():
    plan = AutomaticPortPlan()
    alias = "Switch Huawei CloudEngine S6730-H24X6C 100GB"
    expected = planned_ports("switch", "Huawei", "S6730-H24X6C", plan)
    imported = planned_ports("switch", "Huawei", alias, plan)
    assert imported == expected
    assert len(imported) == 31
    assert sum(row["kind"] == "optical" for row in imported) == 30
    assert sum(row["kind"] == "ethernet" for row in imported) == 1
    assert lookup("switch", "Huawei", alias + " V2") is None
    assert lookup("switch", "Huawei", alias.replace("H24", "H48")) is None
    assert len(planned_ports("router", "MikroTik", "Router board 750 GR3", plan)) == 5
    assert lookup("router", "MikroTik", "Router board 750") is None


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Banco descartável")
def test_complete_imported_alias_without_changing_identity_or_existing_ports():
    c = TestClient(app)
    base = "/api/v1/inventory"
    model = "Switch Huawei CloudEngine S6730-H24X6C 100GB"
    asset = c.post(base+"/assets",json={
        "kind":"switch","code":f"TEST-SW-{uuid4().hex[:8]}","name":"Switch fictício",
        "vendor":"Huawei","model":model,"point":[-46.6,-23.5]})
    assert asset.status_code == 201, asset.text
    asset_id = asset.json()["id"]
    def ports():
        return [p for p in c.get(base).json()["ports"] if p["asset_id"] == asset_id]
    assert ports() == []
    for _ in range(2):
        response=c.patch(f"{base}/assets/{asset_id}",json={"port_plan":{}})
        assert response.status_code == 200, response.text
        current=ports()
        if _ == 0:
            first_ids={p["id"] for p in current}
        assert len(current)==31 and {p["id"] for p in current}==first_ids
    snapshot=c.get(base).json()
    assert next(a for a in snapshot["assets"] if a["id"]==asset_id)["model"]==model
    assert not any(l["upstream_port_id"] in first_ids or l["downstream_port_id"] in first_ids for l in snapshot["links"])


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Banco descartável")
def test_existing_netbox_style_linked_empty_template_and_explicit_catalog():
    from app.db import connect_database
    c=TestClient(app)
    base="/api/v1/inventory"
    tag=uuid4().hex[:8]
    def create_template(vendor,model,ports,code):
        r=c.post(base+"/equipment-templates",json={"code":code,"name":model,"kind":"switch",
            "vendor":vendor,"model":model,"ports":ports})
        assert r.status_code==201,r.text
        return r.json()["id"]
    model="Switch Huawei CloudEngine S6730-H24X6C 100GB"
    # Import creates an asset and links a catalog model with no local ports.
    # Reuse the canonical seeded template if available, otherwise create it.
    canonical=next((t["id"] for t in c.get(base).json()["equipment_templates"]
                    if t["model"]=="S6730-H24X6C" and t["vendor"]=="Huawei" and not t["ports"]),None)
    if canonical is None:
        # A fresh imported descriptive model remains a valid exact identity.
        canonical=create_template("Huawei",model,[],f"REF-{tag}")
    r=c.post(base+"/assets",json={"kind":"switch","name":"Importado fictício","code":f"IM-{tag}","point":[-46.6,-23.5],
        "vendor":"Huawei","model":model,"template_id":canonical})
    assert r.status_code==201,r.text
    a=r.json()["id"]
    assert not any(p["asset_id"]==a for p in c.get(base).json()["ports"])
    r=c.patch(f"{base}/assets/{a}",json={"port_plan":{}})
    assert r.status_code==200,r.text
    assert sum(p["asset_id"]==a for p in c.get(base).json()["ports"])==31

    # An imported unit may have an explicit catalog but no instantiated ports.
    t=create_template("Fabricante fictício",f"SW-FICTICIO-{tag}",[
        {"label":"ETH1","kind":"ethernet","direction":"out"},
        {"label":"SFP1","kind":"optical","direction":"out"}],f"CAT-{tag}")
    with connect_database() as db:
        b=db.execute("""INSERT INTO noc.asset(code,name,kind,vendor,model,template_id,geom)
            VALUES (%s,%s,'switch',%s,%s,%s,ST_SetSRID(ST_MakePoint(-46.6,-23.5),4326)) RETURNING id""",
            (f"CAT-SW-{tag}", "Unidade fictícia", "Fabricante fictício", f"SW-FICTICIO-{tag}",t)).fetchone()["id"]
    for _ in range(2):
        r=c.patch(f"{base}/assets/{b}",json={"port_plan":{}})
        assert r.status_code==200,r.text
        ps=[p for p in c.get(base).json()["ports"] if p["asset_id"]==b]
        assert sorted(p["label"] for p in ps)==["ETH1","SFP1"]
        if _==0: first={p["id"] for p in ps}
        assert {p["id"] for p in ps}==first


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Banco descartável")
def test_explicit_copper_panel_capacity_does_not_generate_optical_pairs_and_generic_template_reused():
    from app.db import connect_database
    c=TestClient(app)
    base="/api/v1/inventory"
    tag=uuid4().hex[:8]
    for kind,capacity in [("odf",10),("server",1),("equipment",None)]:
        model=f"MODELO-FICTICIO-{kind}-{tag}"
        template=c.post(base+"/equipment-templates",json={"name":model,"kind":kind,
            "vendor":"Fabricante fictício","model":model,"code":f"PORT-{kind}-{tag}","capacity":capacity,
            "ports":[{"label":"RJ45-1","kind":"ethernet","direction":"out"}]})
        assert template.status_code==201,template.text
        with connect_database() as db:
            id=db.execute("""INSERT INTO noc.asset(code,name,kind,vendor,model,template_id,capacity,geom)
                VALUES (%s,%s,%s,%s,%s,%s,%s,ST_SetSRID(ST_MakePoint(-46.6,-23.5),4326)) RETURNING id""",
                (f"PORT-UNIT-{kind}-{tag}","Fictício",kind,"Fabricante fictício",model,template.json()["id"],capacity)).fetchone()["id"]
        assert c.patch(f"{base}/assets/{id}",json={"port_plan":{}}).status_code==200
        snap=c.get(base).json()
        ports=[p for p in snap["ports"] if p["asset_id"]==id]
        assert [(p["label"],p["kind"]) for p in ports]==[("RJ45-1","ethernet")]
        assert not any(l["upstream_port_id"]==ports[0]["id"] or l["downstream_port_id"]==ports[0]["id"] for l in snap["links"])
