import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 016.")
client = TestClient(app)
base = "/api/v1/inventory"
point = [-46.6, -23.55]


def post(path, data):
    response = client.post(base + path, json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_cable_length_colors_and_endpoint_compatibility():
    tag = uuid4().hex[:8]
    terminal = lambda code, kind: post("/assets", {
        "code": code + tag, "name": code, "kind": kind, "point": point, "capacity": 24,
    })
    olt = terminal("OLT-", "olt")
    dio = terminal("DIO-", "dio")
    other = terminal("DIO-B-", "dio")
    upstream = post("/ports", {"asset_id": olt, "kind": "pon", "label": "PON", "direction": "out"})
    downstream = post("/ports", {"asset_id": dio, "kind": "optical", "label": "IN", "direction": "in"})
    wrong = post("/ports", {"asset_id": other, "kind": "optical", "label": "IN", "direction": "in"})
    model = post("/cable-templates", {"code": f"CB-{tag}", "name": f"Cabo {tag}", "construction": "duct",
                                      "vendor": "Fabricante fictício", "model": f"T24-{tag}", "strand_count": 24,
                                      "tube_count": 2, "tube_colors": ["#112233", "#AABBCC"], "fiber_colors": ["#112244"]})
    updated = client.patch(f"{base}/cable-templates/{model}/colors",
                           json={"fiber_colors": ["#DDCC88"], "tube_colors": ["#112233", "#AABBCC"]})
    assert updated.status_code == 200, updated.text
    cable = post("/cables", {"code": f"CB-FIS-{tag}", "name": "Cabo fictício", "line": [point, [-46.601, -23.55]],
                              "measured_m": 150, "reserve_m": 12, "template_id": model,
                              "origin_asset_id": olt, "destination_asset_id": dio})
    snapshot = client.get(base).json()
    record = next(row for row in snapshot["cables"] if row["id"] == cable)
    assert record["measured_m"] == 150 and record["route_m"] != 150 and record["tube_count"] == 2
    assert record["construction"] == "duct" and record["vendor"] == "Fabricante fictício"
    data = next(row for row in snapshot["cable_templates"] if row["id"] == model)
    assert data["fibers_per_tube"] == 12 and data["tube_colors"] == ["#112233", "#AABBCC"]
    assert data["fiber_colors"] == ["#DDCC88"]
    fiber = next(row["id"] for row in snapshot["fibers"] if row["cable_id"] == cable)
    connection = {"upstream_port_id": upstream, "kind": "fiber", "fiber_id": fiber}
    assert client.post(base + "/links", json={**connection, "downstream_port_id": wrong}).status_code == 422
    post("/links", {**connection, "downstream_port_id": downstream})
    assert client.patch(f"{base}/cables/{cable}", json={"destination_asset_id": other}).status_code == 409
    assert client.patch(f"{base}/cables/{cable}", json={"measured_m": None}).status_code == 200


def test_manual_cable_configuration_rejects_nonuniform_tubes():
    line = [point, [-46.601, -23.55]]
    cable = {"code": f"CB-{uuid4().hex[:8]}", "name": "Cabo fictício", "line": line,
             "strand_count": 12, "construction": "asu", "vendor": "Fabricante fictício",
             "model": "M-12", "tube_count": 5}
    assert client.post(base + "/cables", json=cable).status_code == 422
    id = post("/cables", {**cable, "tube_count": 2})
    snapshot = client.get(base).json()
    record = next(row for row in snapshot["cables"] if row["id"] == id)
    assert record["tube_count"] == 2 and record["construction"] == "asu" and record["model"] == "M-12"


def test_catalog_layout_states_and_trace_across_color_standards():
    tag = uuid4().hex[:8]
    model = {"name": f"Alimentador {tag}", "code": f"F-{tag}", "construction": "as",
             "vendor": "Fábrica fictícia", "model": f"144FO-{tag}", "strand_count": 144, "tube_count": 12,
             "fibers_per_tube": 12, "color_standard": "abnt", "fiber_type": "G.652D",
             "attenuation_db_km": {"1310": 0.35, "1550": 0.22}, "tube_marks": ["Anel azul"]}
    assert client.post(base + "/cable-templates", json={**model, "strand_count": 145}).status_code == 422
    assert client.post(base + "/cable-templates", json={**model, "attenuation_db_km": {"1550": -1}}).status_code == 422
    model_id = post("/cable-templates", model)
    drop_model = post("/cable-templates", {"name": f"Drop {tag}", "construction": "drop", "strand_count": 1,
                                           "color_standard": "tia598", "fiber_type": "G.657A2"})
    pole = post("/assets", {"code": f"POSTE-{tag}", "kind": "pole", "name": "Poste fictício", "point": point})

    def asset(kind, **extra):
        return post("/assets", {"code": f"{kind}-{tag}", "kind": kind, "name": kind, "point": point, **extra})

    def port(asset_id, label, direction, kind="optical"):
        return post("/ports", {"asset_id": asset_id, "label": label, "kind": kind, "direction": direction})

    olt, enclosure, onu = asset("olt"), asset("splice", mount_id=pole), asset("ont")
    pon = port(olt, "PON", "out", "pon")
    box_in, box_out, onu_in = port(enclosure, "IN", "in"), port(enclosure, "OUT", "out"), port(onu, "GPON", "in")
    line = [point, [-46.601, -23.55]]
    feeder = post("/cables", {"code": f"A-{tag}", "name": "Alimentador", "line": line, "template_id": model_id,
                              "origin_asset_id": olt, "destination_asset_id": enclosure})
    drop = post("/cables", {"code": f"B-{tag}", "name": "Drop", "line": line, "template_id": drop_model,
                            "origin_asset_id": enclosure, "destination_asset_id": onu})
    data = client.get(base).json()
    template = next(row for row in data["cable_templates"] if row["id"] == model_id)
    assert template["tube_count"] == 12 and template["fiber_type"] == "G.652D"
    assert template["attenuation_db_km"] == model["attenuation_db_km"] and template["tube_marks"] == model["tube_marks"]
    strands = [row for row in data["fibers"] if row["cable_id"] == feeder]
    assert [row["strand"] for row in strands] == list(range(1, 145))
    assert [(row["tube_number"], row["position_in_tube"]) for row in strands] == [(n // 12 + 1, n % 12 + 1) for n in range(144)]
    first, last = strands[13]["id"], next(row["id"] for row in data["fibers"] if row["cable_id"] == drop)

    def change_state(fiber, state):
        return client.patch(f"{base}/fibers/{fiber}/state", json={"inventory_state": state})

    def status(fiber):
        return next(row["status"] for row in client.get(base).json()["fibers"] if row["id"] == fiber)

    assert change_state(first, "reserved").status_code == 200 and status(first) == "reserved"
    termination = {"kind": "fiber", "upstream_port_id": pon, "downstream_port_id": box_in, "fiber_id": first}
    assert client.post(base + "/links", json=termination).status_code == 409
    assert change_state(first, "free").status_code == 200
    first_edge = post("/links", termination)
    second_edge = post("/links", {"kind": "fiber", "upstream_port_id": box_out, "downstream_port_id": onu_in, "fiber_id": last})
    assert status(first) == "occupied" and change_state(first, "reserved").status_code == 409
    assert change_state(first, "maintenance").status_code == 200 and status(first) == "maintenance"
    fuse = {"upstream_fiber_id": first, "downstream_fiber_id": last}
    assert client.post(base + "/fiber-splices", json=fuse).status_code == 409
    assert change_state(first, "free").status_code == 200
    assert client.post(base + "/fiber-splices", json={"upstream_fiber_id": last, "downstream_fiber_id": first}).status_code == 422
    splice_id = post("/fiber-splices", fuse)
    assert client.post(base + "/fiber-splices", json=fuse).status_code == 409
    link = next(row for row in client.get(base).json()["links"] if row["id"] == splice_id)
    assert (link["splice_in_edge_id"], link["splice_out_edge_id"]) == (first_edge, second_edge)
    customer = post("/customers", {"code": f"CLI-{tag}", "name": "Cliente fictício", "point": point,
                                 "service": {"code": f"ACC-{tag}", "pppoe_login": f"{tag}@example.test", "ont_port_id": onu_in}})
    trace = client.get(f"{base}/customers/{customer}/trace").json()
    assert trace["complete"] and [step["strand"] for step in trace["steps"] if step["strand"]] == [14, 1]
    assert client.delete(f"{base}/links/{first_edge}").status_code == 204
    assert status(first) == "free"
    assert splice_id not in {row["id"] for row in client.get(base).json()["links"]}


def test_rebinding_cable_to_the_cto_with_a_mounted_splitter_preserves_connected_fiber():
    tag = uuid4().hex[:8]

    def asset(kind, **extra):
        return post("/assets", {"code": f"{kind}-{tag}", "kind": kind, "name": kind, "point": point, **extra})

    pole = asset("pole")
    cto = asset("cto", mount_id=pole, cto_capacity=4)
    other_box = asset("splice", mount_id=pole)
    splitter = asset("splitter", mount_id=cto, capacity=2)
    olt = asset("olt")
    up = post("/ports", {"asset_id": olt, "label": "PON", "kind": "pon", "direction": "out"})
    down = post("/ports", {"asset_id": splitter, "label": "IN", "kind": "optical", "direction": "in"})
    line = [point, [-46.602, -23.55]]
    cable = post("/cables", {"code": f"LINK-{tag}", "name": "Cabo teste", "line": line, "strand_count": 2,
                             "origin_asset_id": olt, "destination_asset_id": splitter})
    snapshot = client.get(base).json()
    fibers = [row["id"] for row in snapshot["fibers"] if row["cable_id"] == cable]
    link = post("/links", {"upstream_port_id": up, "downstream_port_id": down, "kind": "fiber", "fiber_id": fibers[0]})
    assert client.patch(f"{base}/cables/{cable}", json={"destination_asset_id": cto}).status_code == 200
    changed_line = [point, [-46.601, -23.551], line[-1]]
    assert client.patch(f"{base}/cables/{cable}", json={"line": changed_line, "name": "Traçado revisto", "measured_m": 125}).status_code == 200
    rejected = client.patch(f"{base}/cables/{cable}", json={"destination_asset_id": other_box, "line": line})
    assert rejected.status_code == 409 and "fibras já conectadas" in rejected.text
    snapshot = client.get(base).json()
    record = next(row for row in snapshot["cables"] if row["id"] == cable)
    assert record["destination_asset_id"] == cto and record["name"] == "Traçado revisto"
    assert record["geometry"]["coordinates"] == changed_line
    assert [row["id"] for row in snapshot["fibers"] if row["cable_id"] == cable] == fibers
    assert next(row for row in snapshot["links"] if row["id"] == link)["fiber_id"] == fibers[0]
