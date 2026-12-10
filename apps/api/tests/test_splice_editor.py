import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 019.")
base = "/api/v1/inventory"
point = [-46.61, -23.55]


def test_editor_persists_real_graph_layout_splitter_losses_and_rejects_conflicts():
    client = TestClient(app)
    tag = uuid4().hex[:8]

    def create(path, **data):
        response = client.post(base + path, json=data)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    def asset(kind, **extra):
        return create("/assets", code=f"{kind}-{tag}", name=kind, kind=kind, point=point, **extra)

    def port(asset_id, label, direction, kind="optical"):
        return create("/ports", asset_id=asset_id, label=label, direction=direction, kind=kind)

    pole = asset("pole")
    cto = asset("cto", cto_capacity=4, mount_id=pole)
    olt, onu = asset("olt"), asset("ont")
    pon, receiver = port(olt, "PON-1", "out", "pon"), port(onu, "GPON", "in")
    output = port(cto, "CTO-1", "out")
    line = [point, [-46.62, -23.55]]
    feeder = create("/cables", code=f"FEED-{tag}", name="Alimentador", line=line, origin_asset_id=olt, destination_asset_id=cto, strand_count=1)
    drop = create("/cables", code=f"DROP-{tag}", name="Drop", line=line, origin_asset_id=cto, destination_asset_id=onu, strand_count=1)
    customer = create("/customers", code=f"CLI-{tag}", name="Cliente fictício", point=point,
                      service={"code": f"ACC-{tag}", "pppoe_login": f"{tag}@example.test", "ont_port_id": receiver})
    inventory = client.get(base).json()
    fibers = {row["cable_id"]: row["id"] for row in inventory["fibers"] if row["cable_id"] in (feeder, drop)}
    url = f"{base}/splice-editor/{cto}"
    initial = client.get(url).json()
    splitter_a = {"mode": "unbalanced", "outputs": 2, "shares": [20, 80], "excess_db": 0.5}
    splitter_b = {"mode": "custom", "outputs": 3, "shares": [20, 30, 50]}
    draft = lambda name, index: {"kind": "draft", "client_id": name, "index": index}
    end = lambda id: {"kind": "port", "port_id": id}
    actions = [
        {"op": "add", "client_id": "a", "code": f"SPL-A-{tag}", "name": "Splitter A", "profile": splitter_a},
        {"op": "add", "client_id": "b", "code": f"SPL-B-{tag}", "name": "Splitter B", "profile": splitter_b},
        {"op": "connect", "source": {"kind": "fiber", "fiber_id": fibers[feeder], "remote_port_id": pon}, "target": draft("a", 0)},
        {"op": "connect", "source": draft("a", 2), "target": draft("b", 0)},
        {"op": "connect", "source": draft("b", 3), "target": end(output)},
        {"op": "connect", "source": end(output), "target": {"kind": "fiber", "fiber_id": fibers[drop], "remote_port_id": receiver}},
    ]
    positions = {"new:a": {"x": 140, "y": 250}, "new:b": {"x": 480, "y": 250}}
    saved = client.post(url, json={"revision": initial["revision"], "actions": actions, "positions": positions})
    assert saved.status_code == 200, saved.text
    assert client.post(url, json={"revision": initial["revision"], "actions": [], "positions": {}}).status_code == 409
    inventory = client.get(base).json()
    a, b = [next(row for row in inventory["assets"] if row["code"] == f"SPL-{key}-{tag}") for key in ("A", "B")]
    assert client.get(url).json()["positions"][f"a:{a['id']}"] == positions["new:a"]
    assert a["mount_id"] == cto and b["splitter_profile"]["shares"] == [20, 30, 50]
    trace = client.get(f"{base}/customers/{customer}/trace").json()
    assert trace["complete"] and {a["id"], b["id"], cto}.issubset({step["asset_id"] for step in trace["steps"]})
    path = client.get(f"{url}/path/{output}").json()
    assert path["complete"] and path["estimate"]["splitter_db"] == pytest.approx(4.9794, abs=0.001)
    a_input = next(row["id"] for row in inventory["ports"] if row["asset_id"] == a["id"] and row["label"] == "IN")
    b_output = next(row["id"] for row in inventory["ports"] if row["asset_id"] == b["id"] and row["label"] == "OUT-1")
    cycle = {"op": "connect", "source": end(b_output), "target": end(a_input)}
    conflicted = client.post(url, json={"revision": saved.json()["revision"], "actions": [cycle], "positions": {}})
    assert conflicted.status_code == 409 and "ciclo" in conflicted.json()["detail"]
    duplicate = {"op": "connect", "source": end(b_output), "target": end(output)}
    assert client.post(url, json={"revision": saved.json()["revision"], "actions": [duplicate], "positions": {}}).status_code == 409
    assert client.post(url, json={"revision": saved.json()["revision"], "actions": [{"op": "archive", "asset_id": a["id"]}], "positions": {}}).status_code == 409
    assert client.get(url).json() == saved.json()


def test_editor_joins_two_free_fibers_in_a_splice_with_existing_topology():
    client = TestClient(app)
    tag = uuid4().hex[:8]

    def post(path, **data):
        response = client.post(base + path, json=data)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    def asset(kind, **data):
        return post("/assets", code=f"{kind}-{tag}", name=kind, kind=kind, point=point, **data)

    pole = asset("pole")
    box = asset("splice", mount_id=pole)
    olt, onu = asset("olt"), asset("ont")
    pon = post("/ports", asset_id=olt, label="PON", kind="pon", direction="out")
    ont = post("/ports", asset_id=onu, label="GPON", kind="optical", direction="in")
    line = [point, [-46.62, -23.55]]
    src = post("/cables", code=f"A-{tag}", name="Cabo A", line=line, strand_count=1, origin_asset_id=olt, destination_asset_id=box)
    dst = post("/cables", code=f"B-{tag}", name="Cabo B", line=line, strand_count=1, origin_asset_id=box, destination_asset_id=onu)
    fibers = {row["cable_id"]: row["id"] for row in client.get(base).json()["fibers"] if row["cable_id"] in (src, dst)}
    connection = {"op": "connect", "source": {"kind": "fiber", "fiber_id": fibers[src], "remote_port_id": pon},
                  "target": {"kind": "fiber", "fiber_id": fibers[dst], "remote_port_id": ont}}
    url = f"{base}/splice-editor/{box}"
    result = client.post(url, json={"revision": client.get(url).json()["revision"], "actions": [connection], "positions": {}})
    assert result.status_code == 200, result.text
    inventory = client.get(base).json()
    ends = {port["editor_fiber_id"]: port["id"] for port in inventory["ports"] if port["asset_id"] == box}
    junction = next(link for link in inventory["links"] if link["upstream_port_id"] == ends[fibers[src]] and link["downstream_port_id"] == ends[fibers[dst]])
    assert junction["splice_in_edge_id"] and junction["splice_out_edge_id"]
    assert client.get(f"{url}/path/{ends[fibers[dst]]}").json()["complete"]
    removed = client.post(url, json={"revision": result.json()["revision"], "actions": [{"op": "remove", "edge_id": junction["id"]}], "positions": {}})
    assert removed.status_code == 200, removed.text
    assert not client.get(f"{url}/path/{ends[fibers[dst]]}").json()["complete"]


def test_fusion_between_passive_boxes_without_physical_remote_ports():
    client = TestClient(app)
    tag = uuid4().hex[:8]
    def post(path, **data):
        response = client.post(base + path, json=data)
        assert response.status_code == 201, response.text
        return response.json()["id"]
    pole = post("/assets", code=f"POLE-{tag}", name="Poste", kind="pole", point=point)
    boxes = [post("/assets", code=f"CEO-{index}-{tag}", name="Caixa", kind="splice", mount_id=pole, point=point)
             for index in range(3)]
    cables = [post("/cables", code=f"FO-{i}-{tag}", name="Cabo", line=[point, [-46.62, -23.55]],
                   strand_count=1, origin_asset_id=boxes[i], destination_asset_id=boxes[i+1])
              for i in range(2)]
    fibers = {f["cable_id"]: f["id"] for f in client.get(base).json()["fibers"] if f["cable_id"] in cables}
    url = f"{base}/splice-editor/{boxes[1]}"
    fusion = {"op": "connect", "source": {"kind": "fiber", "fiber_id": fibers[cables[0]], "remote_pending": True},
              "target": {"kind": "fiber", "fiber_id": fibers[cables[1]], "remote_pending": True}}
    initial = client.get(url).json()
    saved = client.post(url, json={"revision": initial["revision"], "actions": [fusion], "positions": {}})
    assert saved.status_code == 200, saved.text
    data = client.get(base).json()
    edges = [e for e in data["links"] if e["fiber_id"] in fibers.values()]
    assert len(edges) == 2
    junction = next(e for e in data["links"] if e["splice_in_edge_id"] == edges[0]["id"] and e["splice_out_edge_id"] == edges[1]["id"]) if edges[0]["fiber_id"] == fibers[cables[0]] else next(e for e in data["links"] if e["splice_in_edge_id"] == edges[1]["id"] and e["splice_out_edge_id"] == edges[0]["id"])
    ports = {p["id"]: p for p in data["ports"]}
    assert ports[junction["upstream_port_id"]]["asset_id"] == boxes[1]
    assert ports[junction["downstream_port_id"]]["asset_id"] == boxes[1]
    assert not client.get(f'{url}/path/{junction["downstream_port_id"]}').json()["complete"]
    duplicate = client.post(url, json={"revision": saved.json()["revision"], "actions": [fusion], "positions": {}})
    assert duplicate.status_code == 409
