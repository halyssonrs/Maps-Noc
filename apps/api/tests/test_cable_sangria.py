import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.cable_sangria import orientation

base = "/api/v1/inventory"
requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 038.")


def test_reverse_direction_is_kept():
    cable = {"origin_asset_id":1,"destination_asset_id":2,"origin_site_id":None,"destination_site_id":None}
    a = {"asset_id":1,"mount_id":None,"mount_parent":None,"site_id":None}
    z = {**a,"asset_id":2}
    assert orientation(cable,a,z)
    assert not orientation(cable,z,a)


@requires_db
def test_sangria_preserves_active_path_fusion_and_opens_selected_fiber():
    client=TestClient(app)
    tag=uuid4().hex[:8]
    def add(path,**data):
        r=client.post(base+path,json=data)
        assert r.status_code==201,r.text
        return r.json()["id"]
    def asset(kind,code,point,**extra):
        return add("/assets",kind=kind,code=f"{code}-{tag}",name=code,point=point,**extra)
    def port(a,label,direction,kind="optical"):
        return add("/ports",asset_id=a,label=label,direction=direction,kind=kind)
    def snap(): return client.get(base).json()
    a,m,z=[-46.611,-23.55],[-46.612,-23.55],[-46.613,-23.55]
    pole=asset("pole","POSTE-M",m)
    pole_z=asset("pole","POSTE-Z",z)
    mid=asset("splice","CEO-M",m,mount_id=pole)
    end=asset("splice","CEO-Z",z,mount_id=pole_z)
    olt=asset("olt","OLT",a)
    onu=asset("ont","ONU",z)
    branch_onu=asset("ont","ONU-R",[m[0],m[1]+.001])
    pon=port(olt,"PON1","out","pon")
    pon2=port(olt,"PON2","out","pon")
    zi=port(end,"IN","in")
    zo=port(end,"OUT","out")
    receive=port(onu,"IN","in")
    branched=port(branch_onu,"IN","in")
    trunk=add("/cables",code=f"TRONCO-{tag}",name="Tronco fictício",line=[a,m,z],strand_count=6,
              origin_asset_id=olt,destination_asset_id=end,measured_m=210,reserve_m=20,pole_ids=[pole,pole_z])
    drop=add("/cables",code=f"DROP-{tag}",name="Drop",line=[z,[z[0],z[1]+.0001]],strand_count=1,
             origin_asset_id=end,destination_asset_id=onu)
    ramal=add("/cables",code=f"RAMAL-{tag}",name="Ramal",line=[m,[m[0],m[1]+.001]],strand_count=1,
              origin_asset_id=mid,destination_asset_id=branch_onu)
    fibers={(f["cable_id"],f["strand"]):f["id"] for f in snap()["fibers"]}
    fid=fibers[trunk,1]
    edge=add("/links",kind="fiber",fiber_id=fid,upstream_port_id=pon,downstream_port_id=zi)
    drop_edge=add("/links",kind="fiber",fiber_id=fibers[drop,1],upstream_port_id=zo,downstream_port_id=receive)
    fusion=add("/fiber-splices",upstream_fiber_id=fid,downstream_fiber_id=fibers[drop,1],notes="Fusão preservada")
    customer=add("/customers",code=f"CLI-{tag}",name="Cliente fictício",point=z,
                 service={"code":f"S-{tag}","pppoe_login":f"{tag}@example.test","ont_port_id":receive})
    client.patch(f"{base}/fibers/{fibers[trunk,3]}/state",json={"inventory_state":"reserved"})
    before=snap()
    service=next(s["id"] for s in before["services"] if s["customer_id"]==customer)
    scenario_url=f"/api/v1/optical-sandbox/customers/{customer}/scenario?service_id={service}"
    before_scenario=client.get(scenario_url)
    assert before_scenario.status_code==200,before_scenario.text
    req={"box_id":mid,"continuation_code":f"TRONCO-{tag}-Z","cut_strands":[2],"measured_a":100,"reserve_a":8}
    url=f"{base}/cables/{trunk}/sangria"
    r=client.post(url+"/preview",json={**req,"cut_strands":[1]}); assert r.status_code==409,r.text
    assert client.post(url+"/preview",json={**req,"cut_strands":[3]}).status_code==409
    assert client.post(url+"/preview",json={**req,"measured_a":None}).status_code==422
    r=client.post(url+"/preview",json=req)
    assert r.status_code==200,r.text
    preview=r.json()
    assert preview["continuous_count"]==5 and preview["connected_preserved"]==1
    assert snap()==before
    assert client.post(url,json={**req,"token":"0"*64}).status_code==409
    r=client.post(url,json={**req,"token":preview["token"]})
    assert r.status_code==201,r.text
    continuation=r.json()["continuation_id"]
    assert client.post(url,json={**req,"token":preview["token"]}).status_code in (409,422)
    now=snap()
    cables={c["id"]:c for c in now["cables"]}
    assert cables[trunk]["destination_asset_id"]==mid and cables[continuation]["origin_asset_id"]==mid
    assert cables[continuation]["destination_asset_id"]==end
    assert cables[trunk]["reserve_m"]+cables[continuation]["reserve_m"]==20
    assert cables[trunk]["measured_m"]+cables[continuation]["measured_m"]==210
    assert cables[trunk]["geometry"]["coordinates"][-1]==cables[continuation]["geometry"]["coordinates"][0]==m
    assert cables[trunk]["pole_ids"]==[pole] and cables[continuation]["pole_ids"]==[pole,pole_z]
    fs={(f["cable_id"],f["strand"]):f for f in now["fibers"]}
    assert fs[trunk,1]["id"]==fid and fs[continuation,3]["inventory_state"]=="reserved"
    links={e["id"]:e for e in now["links"]}
    assert links[edge]["fiber_id"]==fid and links[edge]["upstream_port_id"]==pon
    assert links[fusion]["splice_out_edge_id"]==drop_edge
    assert links[links[fusion]["splice_in_edge_id"]]["fiber_id"]==fs[continuation,1]["id"]
    ports={p["id"]:p for p in now["ports"]}
    intact=[e for e in links.values() if e["continuous"] and ports[e["upstream_port_id"]]["asset_id"]==mid]
    assert len(intact)==5
    assert all(ports[e["upstream_port_id"]]["editor_fiber_id"]!=fibers[trunk,2] for e in intact)
    trace=client.get(f"{base}/customers/{customer}/trace").json()
    assert trace["complete"] and sum(s["continuous"] for s in trace["steps"])==1
    assert {cables[trunk]["code"],cables[continuation]["code"]} <= {s["cable_code"] for s in trace["steps"]}
    after_scenario=client.get(scenario_url)
    assert after_scenario.status_code==200,after_scenario.text
    old_components=before_scenario.json()["components"]; new_components=after_scenario.json()["components"]
    assert sum(c["kind"]=="splice" for c in old_components)==sum(c["kind"]=="splice" for c in new_components)
    assert sum(c.get("length_m",0) or 0 for c in old_components)==pytest.approx(sum(c.get("length_m",0) or 0 for c in new_components),abs=.05)
    # The cut strand can be fused directly to an already registered branch.
    rev=client.get(f"{base}/splice-editor/{mid}").json()["revision"]
    r=client.post(f"{base}/splice-editor/{mid}",json={"revision":rev,"positions":{},"actions":[{"op":"connect",
        "source":{"kind":"fiber","fiber_id":fibers[trunk,2],"remote_port_id":pon2},
        "target":{"kind":"fiber","fiber_id":fibers[ramal,1],"remote_port_id":branched}}]})
    assert r.status_code==200,r.text
    assert client.get(f"{base}/customers/{customer}/trace").json()["complete"]


@requires_db
def test_sangria_reverse_preserves_edge_and_no_occupied_cut():
    c=TestClient(app)
    tag=uuid4().hex[:8]
    def add(path,**data):
        r=c.post(base+path,json=data); assert r.status_code==201,r.text;return r.json()["id"]
    points=[[-46.51,-23.5],[-46.511,-23.5],[-46.512,-23.5]]
    boxes=[]
    for i,point in enumerate(points):
        pole=add("/assets",kind="pole",code=f"P-{tag}-{i}",name="Poste fictício",point=point)
        boxes.append(add("/assets",kind="splice",code=f"CEO-{tag}-{i}",name="CEO fictícia",point=point,mount_id=pole))
    in_a=add("/ports",asset_id=boxes[0],kind="optical",label="IN",direction="in")
    out_z=add("/ports",asset_id=boxes[2],kind="optical",label="OUT",direction="out")
    cable=add("/cables",code=f"REV-{tag}",name="Cabo fictício",line=points,strand_count=2,origin_asset_id=boxes[0],destination_asset_id=boxes[2])
    f=next(x["id"] for x in c.get(base).json()["fibers"] if x["cable_id"]==cable and x["strand"]==1)
    e=add("/links",kind="fiber",fiber_id=f,upstream_port_id=out_z,downstream_port_id=in_a)
    payload={"box_id":boxes[1],"continuation_code":f"REV-{tag}-Z","cut_strands":[2]}
    route=f"{base}/cables/{cable}/sangria"
    preview=c.post(route+"/preview",json=payload)
    assert preview.status_code==200,preview.text
    result=c.post(route,json={**payload,"token":preview.json()["token"]})
    assert result.status_code==201,result.text
    snap=c.get(base).json(); ports={p["id"]:p for p in snap["ports"]};links={l["id"]:l for l in snap["links"]}
    assert links[e]["fiber_id"]==f and links[e]["downstream_port_id"]==in_a
    a_out=links[e]["upstream_port_id"]
    through=next(l for l in links.values() if l["continuous"] and l["downstream_port_id"]==a_out)
    assert ports[a_out]["direction"]=="out"
    assert any(l["kind"]=="fiber" and l["upstream_port_id"]==out_z and l["downstream_port_id"]==through["upstream_port_id"] for l in links.values())
