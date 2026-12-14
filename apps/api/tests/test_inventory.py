import os
from uuid import uuid4

import pytest
from app.main import app
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(
    os.getenv("SOUL_INVENTORY_TEST_DB") != "1",
    reason="Use um banco de teste descartável com a demonstração carregada.",
)
client = TestClient(app)
base = "/api/v1/inventory"
point = [-46.602, -23.552]


def inventory():
    result = client.get(base)
    assert result.status_code == 200, result.text
    return result.json()


def post(path, **data):
    response = client.post(f"{base}/{path}", json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_trace_includes_every_splitter_splice_cto_and_client():
    data = inventory()
    customer = next(
        record for record in data["customers"] if record["code"] == "CLI-DEMO-01"
    )
    answer = client.get(f"{base}/customers/{customer['id']}/trace").json()
    assert answer["complete"]
    assert answer["customer"]["code"] == "CLI-DEMO-01"
    assert answer["service"] == "ACS-DEMO-01"
    assert list(dict.fromkeys(item["asset_code"] for item in answer["steps"])) == [
        "OLT-HW-01",
        "SPLIT-N1",
        "SPLIT-N2",
        "CEO-DEMO-01",
        "CTO-DEMO-01",
        "ONT-DEMO-01",
    ]
    assert [item["cable_code"] for item in answer["steps"] if item["cable_code"]] == [
        "FEEDER-DEMO",
        "DIST-DEMO",
        "CTO-FEED-01",
        "DROP-01",
    ]
    assert answer["steps"][0]["port_label"] == "0/1/0"


def test_registers_and_updates_geometry_relationships_and_occupancy():
    suffix = uuid4().hex[:8]
    pop = post("sites", code=f"POP-{suffix}", name="POP fictício", point=point)
    pole = post(
        "assets",
        code=f"POSTE-{suffix}",
        name="Poste fictício",
        kind="pole",
        point=point,
    )
    olt = post(
        "assets",
        code=f"OLT-{suffix}",
        name="OLT fictícia",
        kind="olt",
        site_id=pop,
        point=point,
    )
    cto = post(
        "assets",
        code=f"CTO-{suffix}",
        name="CTO fictícia",
        kind="cto",
        mount_id=pole,
        cto_capacity=4,
        point=point,
    )
    onu = post(
        "assets", code=f"ONU-{suffix}", name="ONU fictícia", kind="ont", point=point
    )
    pon = post("ports", asset_id=olt, label="0/1/0", kind="pon", direction="out")
    cto_in = post("ports", asset_id=cto, label="IN-1", kind="optical", direction="in")
    cto_out = post(
        "ports", asset_id=cto, label="OUT-1", kind="optical", direction="out"
    )
    post("ports", asset_id=cto, label="OUT-2", kind="optical", direction="out")
    onu_in = post("ports", asset_id=onu, label="GPON", kind="optical", direction="in")
    cable = post(
        "cables",
        code=f"CABO-{suffix}",
        name="Alimentador",
        line=[point, [-46.61, -23.55]],
        strand_count=2,
        pole_ids=[pole],
    )
    second_cable = post(
        "cables",
        code=f"DROP-{suffix}",
        name="Drop",
        line=[point, [-46.60, -23.55]],
        strand_count=1,
    )
    data = inventory()
    assert next(record for record in data["cables"] if record["id"] == cable)[
        "pole_ids"
    ] == [pole]
    feeder = next(
        fiber["id"]
        for fiber in data["fibers"]
        if fiber["cable_id"] == cable and fiber["strand"] == 1
    )
    drop = next(
        fiber["id"] for fiber in data["fibers"] if fiber["cable_id"] == second_cable
    )
    post(
        "links",
        upstream_port_id=pon,
        downstream_port_id=cto_in,
        kind="fiber",
        fiber_id=feeder,
    )
    post("links", upstream_port_id=cto_in, downstream_port_id=cto_out, kind="patch")
    last_link = post(
        "links",
        upstream_port_id=cto_out,
        downstream_port_id=onu_in,
        kind="fiber",
        fiber_id=drop,
    )
    customer = post(
        "customers",
        code=f"CLI-{suffix}",
        name="Cliente fictício",
        point=point,
        service={
            "code": f"ACS-{suffix}",
            "pppoe_login": f"{suffix}@example.test",
            "ont_port_id": onu_in,
        },
    )
    answer = client.get(f"{base}/customers/{customer}/trace").json()
    assert answer["complete"]
    assert [step["asset_kind"] for step in answer["steps"]] == [
        "olt",
        "cto",
        "cto",
        "ont",
    ]

    new_point = [-46.615, -23.556]
    edited = client.patch(
        f"{base}/assets/{cto}", json={"point": new_point, "notes": "Etiqueta revisada"}
    )
    assert edited.status_code == 200, edited.text
    assert (
        client.patch(f"{base}/assets/{cto}", json={"cto_capacity": 1}).status_code
        == 409
    )
    updated = inventory()
    cto_record = next(record for record in updated["assets"] if record["id"] == cto)
    assert cto_record["mount_id"] == pole
    assert cto_record["geometry"]["coordinates"] == new_point
    assert cto_record["notes"] == "Etiqueta revisada"
    assert next(record for record in updated["ctos"] if record["id"] == cto) == {
        "id": cto,
        "capacity": 4,
        "registered": 2,
        "occupied": 1,
        "available": 3,
    }

    assert client.delete(f"{base}/links/{last_link}").status_code == 204
    assert not client.get(f"{base}/customers/{customer}/trace").json()["complete"]
    assert (
        next(record for record in inventory()["ctos"] if record["id"] == cto)[
            "occupied"
        ]
        == 0
    )


def test_rejects_cycles_and_invalid_directions():
    suffix = uuid4().hex[:8]
    pole = post(
        "assets", code=f"POSTE-CYCLE-{suffix}", name="Poste", kind="pole", point=point
    )
    a = post(
        "assets",
        code=f"CEO-A-{suffix}",
        name="Caixa A",
        kind="splice",
        mount_id=pole,
        point=point,
    )
    b = post(
        "assets",
        code=f"CEO-B-{suffix}",
        name="Caixa B",
        kind="splice",
        mount_id=pole,
        point=point,
    )
    a_in = post("ports", asset_id=a, label="IN", kind="optical", direction="in")
    b_in = post("ports", asset_id=b, label="IN", kind="optical", direction="in")
    a_out = post("ports", asset_id=a, label="OUT", kind="optical", direction="out")
    b_out = post("ports", asset_id=b, label="OUT", kind="optical", direction="out")
    post("links", upstream_port_id=a_in, downstream_port_id=a_out, kind="patch")
    post("links", upstream_port_id=b_in, downstream_port_id=b_out, kind="patch")
    post("links", upstream_port_id=a_out, downstream_port_id=b_in, kind="patch")
    cycle = client.post(
        f"{base}/links",
        json={"upstream_port_id": b_out, "downstream_port_id": a_in, "kind": "patch"},
    )
    assert cycle.status_code == 409, cycle.text
    invalid = client.post(
        f"{base}/links",
        json={"upstream_port_id": a_in, "downstream_port_id": b_out, "kind": "patch"},
    )
    assert invalid.status_code == 422, invalid.text


def test_rolls_back_customer_when_onu_is_invalid():
    code = f"CLI-{uuid4().hex[:8]}"
    pon = next(port["id"] for port in inventory()["ports"] if port["kind"] == "pon")
    response = client.post(
        f"{base}/customers",
        json={
            "code": code,
            "name": "Fictício",
            "point": point,
            "service": {
                "code": code,
                "pppoe_login": f"{code}@example.test",
                "ont_port_id": pon,
            },
        },
    )
    assert response.status_code == 422
    assert all(record["code"] != code for record in inventory()["customers"])


def test_catalog_creates_ports_and_fibers_without_modifying_previous_records():
    suffix = uuid4().hex[:8]
    equipment = post(
        "equipment-templates",
        name=f"PLC {suffix}",
        kind="splitter",
        model="PLC-1X2",
        ports=[
            {"label": "IN", "kind": "optical", "direction": "in"},
            {"label": "OUT-1", "kind": "optical", "direction": "out"},
            {"label": "OUT-2", "kind": "optical", "direction": "out"},
        ],
    )
    asset = post(
        "assets",
        name="Splitter novo",
        code=f"PLC-{suffix}",
        kind="splitter",
        point=point,
        template_id=equipment,
        serial_number=f"SN-{suffix}",
    )
    profile = post(
        "cable-templates",
        name=f"ASU {suffix}",
        construction="asu",
        strand_count=12,
        fibers_per_tube=6,
    )
    cable = post(
        "cables",
        name="Cabo novo",
        code=f"ASU-{suffix}",
        line=[point, [-46.61, -23.55]],
        template_id=profile,
        reserve_m=15.5,
    )

    response = inventory()
    record = next(row for row in response["assets"] if row["id"] == asset)
    assert record["template_id"] == equipment and record["model"] == "PLC-1X2"
    assert record["serial_number"] == f"SN-{suffix}"
    ports = {
        row["label"]: row["id"] for row in response["ports"] if row["asset_id"] == asset
    }
    assert set(ports) == {"IN", "OUT-1", "OUT-2"}
    assert {
        row["downstream_port_id"]
        for row in response["links"]
        if row["upstream_port_id"] == ports["IN"]
    } == {
        ports["OUT-1"],
        ports["OUT-2"],
    }
    record = next(row for row in response["cables"] if row["id"] == cable)
    assert (
        record["template_id"] == profile
        and record["reserve_m"] == 15.5
        and record["route_m"] > 0
    )
    assert [
        row["strand"] for row in response["fibers"] if row["cable_id"] == cable
    ] == list(range(1, 13))
    assert (
        next(row for row in response["cables"] if row["code"] == "FEEDER-DEMO")[
            "template_id"
        ]
        is None
    )

    invalid = client.post(
        f"{base}/cables",
        json={
            "code": f"BAD-{suffix}",
            "name": "Contagem incompatível",
            "line": [point, [-46.61, -23.55]],
            "strand_count": 6,
            "template_id": profile,
        },
    )
    assert invalid.status_code == 422, invalid.text
    assert (
        client.patch(f"{base}/cables/{cable}", json={"reserve_m": 21.5}).status_code
        == 200
    )
    assert (
        next(row for row in inventory()["cables"] if row["id"] == cable)["reserve_m"]
        == 21.5
    )


def test_duplicate_equipment_code_remains_unique_and_model_can_be_edited():
    suffix = uuid4().hex[:8]
    code = f"SW-IDENTIDADE-{suffix}"
    original = {"code": code, "name": "Switch de teste", "kind": "switch", "point": point, "vendor": "Huawei"}
    asset_id = post("assets", **original)
    port_id = post("ports", asset_id=asset_id, label="SFP1", kind="optical", direction="out")
    conflict = client.post(f"{base}/assets", json=original)
    assert conflict.status_code == 409
    assert "código de equipamento" in conflict.json()["detail"]
    edited = client.patch(f"{base}/assets/{asset_id}", json={"vendor":"Huawei","model":"S6730-H48X6C"})
    assert edited.status_code == 200, edited.text
    snapshot = inventory()
    records = [a for a in snapshot["assets"] if a["code"] == code]
    assert len(records) == 1 and records[0]["model"] == "S6730-H48X6C"
    assert any(p["id"] == port_id and p["asset_id"] == asset_id for p in snapshot["ports"])
    second = client.post(f"{base}/assets", json={**original, "code": None, "model": "S6730-H48X6C"})
    assert second.status_code == 201, second.text
    assert second.json()["id"] != asset_id


def test_backbone_ports_are_exposed_for_capacity_review():
    from app.db import connect_database
    with connect_database() as db:
        expected = {row["id"] for row in db.execute("SELECT port_a_id AS id FROM noc.backbone_link UNION SELECT port_z_id AS id FROM noc.backbone_link").fetchall()}
    assert expected
    assert {row["id"] for row in inventory()["backbone_ports"]} == expected
