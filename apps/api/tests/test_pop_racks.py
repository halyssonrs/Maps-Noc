import os
from uuid import uuid4

import psycopg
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
    response = client.get(base)
    assert response.status_code == 200, response.text
    return response.json()


def post(path, **data):
    response = client.post(f"{base}/{path}", json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def record(data, code):
    return next(item for item in data["assets"] if item["code"] == code)


def test_rack_olt_dio_and_ethernet_layout():
    suffix = uuid4().hex[:8]
    pop = post("sites", code=f"POP-RACK-{suffix}", name="POP rack", point=point)
    pole = post(
        "assets", code=f"POSTE-RACK-{suffix}", name="Poste", kind="pole", point=point
    )
    rack = post(
        "assets",
        code=f"RACK-{suffix}",
        name="Rack",
        kind="rack",
        capacity=24,
        slot_count=24,
        point=point,
    )
    olt = post(
        "assets",
        code=f"OLT-{suffix}",
        name="OLT",
        kind="olt",
        mount_id=rack,
        slot=1,
        capacity=32,
        point=point,
    )
    dio = post(
        "assets",
        code=f"DIO-{suffix}",
        name="DIO",
        kind="dio",
        mount_id=pole,
        capacity=24,
        point=point,
    )
    cto = post(
        "assets",
        code=f"CTO-{suffix}",
        name="CTO",
        kind="cto",
        mount_id=pole,
        cto_capacity=8,
        point=point,
    )
    splitter = post(
        "assets",
        code=f"SPLIT-{suffix}",
        name="Splitter",
        kind="splitter",
        mount_id=cto,
        point=point,
    )
    ont = post(
        "assets",
        code=f"ONU-{suffix}",
        name="ONU",
        kind="ont",
        capacity=1,
        point=[-46.59, -23.54],
    )
    switch = post(
        "assets",
        code=f"SW-{suffix}",
        name="Switch",
        kind="switch",
        mount_id=rack,
        slot=2,
        capacity=24,
        point=point,
    )
    patch = post(
        "assets",
        code=f"PATCH-{suffix}",
        name="Patch",
        kind="patch_cord",
        mount_id=pole,
        capacity=2,
        point=point,
    )

    pon = post("ports", asset_id=olt, label="PON 1", kind="pon", direction="out")
    dio_in = post("ports", asset_id=dio, label="IN 1", kind="optical", direction="in")
    dio_out = post(
        "ports", asset_id=dio, label="OUT 2", kind="optical", direction="out"
    )
    split_in = post(
        "ports", asset_id=splitter, label="IN", kind="optical", direction="in"
    )
    split_out = post(
        "ports", asset_id=splitter, label="OUT-1", kind="optical", direction="out"
    )
    ont_in = post("ports", asset_id=ont, label="GPON", kind="optical", direction="in")
    switch_eth = post(
        "ports", asset_id=switch, label="ETH 1", kind="ethernet", direction="in"
    )
    patch_a = post("ports", asset_id=patch, label="A", kind="ethernet", direction="in")
    patch_b = post("ports", asset_id=patch, label="B", kind="ethernet", direction="out")
    olt_eth = post(
        "ports", asset_id=olt, label="ETH 1", kind="ethernet", direction="out"
    )

    feeder = post(
        "cables",
        code=f"CABO-FED-{suffix}",
        name="Alimentador",
        line=[point, [-46.61, -23.55]],
        strand_count=2,
        pole_ids=[pole],
    )
    drop = post(
        "cables",
        code=f"CABO-DROP-{suffix}",
        name="Drop",
        line=[[-46.61, -23.55], [-46.59, -23.54]],
        strand_count=1,
        pole_ids=[pole],
    )
    data = inventory()
    fiber1 = next(
        fiber["id"]
        for fiber in data["fibers"]
        if fiber["cable_id"] == feeder and fiber["strand"] == 1
    )
    fiber2 = next(
        fiber["id"]
        for fiber in data["fibers"]
        if fiber["cable_id"] == feeder and fiber["strand"] == 2
    )
    drop_fiber = next(
        fiber["id"] for fiber in data["fibers"] if fiber["cable_id"] == drop
    )

    post("links", upstream_port_id=split_in, downstream_port_id=split_out, kind="split")
    post("links", upstream_port_id=dio_in, downstream_port_id=dio_out, kind="split")
    post(
        "links",
        upstream_port_id=pon,
        downstream_port_id=dio_in,
        kind="fiber",
        fiber_id=fiber1,
    )
    post(
        "links",
        upstream_port_id=dio_out,
        downstream_port_id=split_in,
        kind="fiber",
        fiber_id=fiber2,
    )
    post(
        "links",
        upstream_port_id=split_out,
        downstream_port_id=ont_in,
        kind="fiber",
        fiber_id=drop_fiber,
    )
    post("links", upstream_port_id=olt_eth, downstream_port_id=patch_a, kind="patch")
    post("links", upstream_port_id=patch_b, downstream_port_id=switch_eth, kind="patch")

    customer = post(
        "customers",
        code=f"CLI-{suffix}",
        name="Cliente",
        point=[-46.59, -23.54],
        service={
            "code": f"ACS-{suffix}",
            "pppoe_login": f"cliente.{suffix}@example.test",
            "ont_port_id": ont_in,
        },
    )
    trace = client.get(f"{base}/customers/{customer}/trace").json()
    assert trace["complete"]
    trace_codes = {step["asset_code"] for step in trace["steps"]}
    assert {
        "OLT-" + suffix,
        "DIO-" + suffix,
        "SPLIT-" + suffix,
        "ONU-" + suffix,
    } <= trace_codes

    updated = inventory()
    rack_record = record(updated, f"RACK-{suffix}")
    olt_record = record(updated, f"OLT-{suffix}")
    dio_record = record(updated, f"DIO-{suffix}")
    splitter_record = record(updated, f"SPLIT-{suffix}")
    switch_record = record(updated, f"SW-{suffix}")
    assert (
        rack_record["capacity"] == 24
        and rack_record["slot_count"] == 24
        and rack_record["slot"] is None
    )
    assert (
        olt_record["mount_id"] == rack
        and olt_record["slot"] == 1
        and olt_record["capacity"] == 32
    )
    assert dio_record["mount_id"] == pole and dio_record["capacity"] == 24
    assert splitter_record["mount_id"] == cto
    assert switch_record["mount_id"] == rack and switch_record["slot"] == 2
    assert pop


def test_rejects_invalid_rack_layouts():
    suffix = uuid4().hex[:8]
    rack = post(
        "assets",
        code=f"RACK-{suffix}",
        name="Rack",
        kind="rack",
        capacity=24,
        slot_count=24,
        point=point,
    )
    small = post(
        "assets",
        code=f"RACK-SMALL-{suffix}",
        name="Rack pequeno",
        kind="rack",
        capacity=2,
        slot_count=2,
        point=point,
    )
    pole = post(
        "assets", code=f"POSTE-{suffix}", name="Poste", kind="pole", point=point
    )

    no_slot = client.post(
        f"{base}/assets",
        json={
            "code": f"OLT-NOSLOT-{suffix}",
            "kind": "olt",
            "name": "Sem slot",
            "capacity": 32,
            "mount_id": rack,
            "point": point,
        },
    )
    assert no_slot.status_code == 422

    on_pole = client.post(
        f"{base}/assets",
        json={
            "code": f"OLT-POLE-{suffix}",
            "kind": "olt",
            "name": "No poste",
            "capacity": 32,
            "mount_id": pole,
            "slot": 1,
            "point": point,
        },
    )
    assert on_pole.status_code == 422

    no_mount = client.post(
        f"{base}/assets",
        json={
            "code": f"OLT-NOMOUNT-{suffix}",
            "kind": "olt",
            "name": "Sem suporte",
            "capacity": 32,
            "slot": 3,
            "point": point,
        },
    )
    assert no_mount.status_code == 422

    outside = client.post(
        f"{base}/assets",
        json={
            "code": f"OLT-FAR-{suffix}",
            "kind": "olt",
            "name": "Fora do rack",
            "capacity": 32,
            "mount_id": rack,
            "slot": 25,
            "point": point,
        },
    )
    assert outside.status_code == 422

    small_outside = client.post(
        f"{base}/assets",
        json={
            "code": f"OLT-SMALL-{suffix}",
            "kind": "olt",
            "name": "Fora do rack pequeno",
            "capacity": 32,
            "mount_id": small,
            "slot": 3,
            "point": point,
        },
    )
    assert small_outside.status_code == 422

    rack_on_pole = client.post(
        f"{base}/assets",
        json={
            "code": f"RACK-POLE-{suffix}",
            "kind": "rack",
            "name": "Rack no poste",
            "capacity": 24,
            "slot_count": 24,
            "mount_id": pole,
            "point": point,
        },
    )
    assert rack_on_pole.status_code == 422

    bad_capacity = client.post(
        f"{base}/assets",
        json={
            "code": f"RACK-BAD-{suffix}",
            "kind": "rack",
            "name": "Rack com capacidade errada",
            "capacity": 23,
            "slot_count": 24,
            "point": point,
        },
    )
    assert bad_capacity.status_code == 422

    valid = post(
        "assets",
        code=f"OLT-VALID-{suffix}",
        kind="olt",
        name="OLT válido",
        capacity=32,
        mount_id=rack,
        slot=2,
        point=point,
    )
    shrink = client.patch(
        f"{base}/assets/{rack}", json={"capacity": 1, "slot_count": 1}
    )
    assert shrink.status_code == 422
    assert valid > 0


def test_rack_capacity_derived_and_wide_slot():
    suffix = uuid4().hex[:8]
    pole = post(
        "assets", code=f"POSTE-WIDE-{suffix}", name="Poste", kind="pole", point=point
    )
    rack = post(
        "assets",
        code=f"RACK-WIDE-{suffix}",
        name="Rack",
        kind="rack",
        slot_count=24,
        point=point,
    )
    post(
        "assets",
        code=f"SRV-WIDE-{suffix}",
        name="Servidor",
        kind="server",
        mount_id=rack,
        slot=4,
        capacity=1,
        point=point,
    )
    dio = post(
        "assets",
        code=f"DIO-WIDE-{suffix}",
        name="DIO",
        kind="dio",
        mount_id=rack,
        slot=2,
        capacity=24,
        point=point,
    )

    records = {item["code"]: item for item in inventory()["assets"]}
    rack_record = records[f"RACK-WIDE-{suffix}"]
    server_record = records[f"SRV-WIDE-{suffix}"]
    assert rack_record["capacity"] == 24 and rack_record["slot_count"] == 24
    assert server_record["slot"] == 4 and server_record["capacity"] == 1

    unmounted = client.patch(f"{base}/assets/{dio}", json={"mount_id": pole})
    assert unmounted.status_code == 200, unmounted.text
    unmounted_record = next(item for item in inventory()["assets"] if item["id"] == dio)
    assert unmounted_record["mount_id"] == pole and unmounted_record["slot"] is None


def test_equipment_template_ethernet_and_mount_edits():
    suffix = uuid4().hex[:8]
    rack1 = post(
        "assets",
        code=f"RACK-A-{suffix}",
        name="Rack A",
        kind="rack",
        capacity=24,
        slot_count=24,
        point=point,
    )
    rack_slot = client.patch(f"{base}/assets/{rack1}", json={"slot": 1})
    assert rack_slot.status_code == 422
    rack2 = post(
        "assets",
        code=f"RACK-B-{suffix}",
        name="Rack B",
        kind="rack",
        capacity=24,
        slot_count=24,
        point=point,
    )
    template = post(
        "equipment-templates",
        name=f"Switch {suffix}",
        kind="switch",
        vendor="Huawei",
        model="S5720",
        capacity=24,
        ports=[
            {"label": "ETH 1", "kind": "ethernet", "direction": "out"},
            {"label": "ETH 2", "kind": "ethernet", "direction": "out"},
        ],
    )
    switch_id = post(
        "assets",
        code=f"SW-TEMPLATE-{suffix}",
        name="Switch do template",
        kind="switch",
        template_id=template,
        mount_id=rack1,
        slot=3,
        point=point,
    )

    data = inventory()
    switch = next(item for item in data["assets"] if item["id"] == switch_id)
    assert switch["capacity"] == 24
    assert switch["mount_id"] == rack1 and switch["slot"] == 3
    assert {
        port["label"] for port in data["ports"] if port["asset_id"] == switch_id
    } == {"ETH 1", "ETH 2"}

    moved = client.patch(
        f"{base}/assets/{switch_id}", json={"mount_id": rack2, "slot": 4}
    )
    assert moved.status_code == 200, moved.text
    moved_record = next(
        item for item in inventory()["assets"] if item["id"] == switch_id
    )
    assert moved_record["mount_id"] == rack2 and moved_record["slot"] == 4

    unmounted = client.patch(
        f"{base}/assets/{switch_id}", json={"mount_id": None, "slot": None}
    )
    assert unmounted.status_code == 200, unmounted.text
    unmounted_record = next(
        item for item in inventory()["assets"] if item["id"] == switch_id
    )
    assert unmounted_record["mount_id"] is None and unmounted_record["slot"] is None

    remounted = client.patch(
        f"{base}/assets/{switch_id}", json={"mount_id": rack1, "slot": 5}
    )
    assert remounted.status_code == 200, remounted.text


def test_pop_demo_rack_and_optical_path():
    data = inventory()
    pop = next(site for site in data["sites"] if site["code"] == "POP-FTTH")
    rack = next(asset for asset in data["assets"] if asset["code"] == "RACK-FTTH-01")
    olt = next(asset for asset in data["assets"] if asset["code"] == "OLT-FTTH-01")
    dio = next(asset for asset in data["assets"] if asset["code"] == "DIO-FTTH-01")
    cto = next(asset for asset in data["assets"] if asset["code"] == "CTO-FTTH-01")
    splitter = next(
        asset for asset in data["assets"] if asset["code"] == "SPLIT-FTTH-01"
    )
    pole = next(asset for asset in data["assets"] if asset["code"] == "POSTE-FTTH-01")

    assert pop["code"] == "POP-FTTH"
    assert rack["capacity"] == 24 and rack["slot_count"] == 24
    assert olt["mount_id"] == rack["id"] and olt["slot"] == 1 and olt["capacity"] == 32
    assert dio["mount_id"] == pole["id"] and dio["capacity"] == 24
    assert splitter["mount_id"] == cto["id"]

    customer = next(item for item in data["customers"] if item["code"] == "CLI-FTTH-01")
    trace = client.get(f"{base}/customers/{customer['id']}/trace").json()
    assert trace["complete"]
    trace_codes = {step["asset_code"] for step in trace["steps"]}
    assert {"OLT-FTTH-01", "DIO-FTTH-01", "SPLIT-FTTH-01", "ONU-FTTH-01"} <= trace_codes


def test_aerial_support_and_pole_deletion_rules():
    suffix = uuid4().hex[:8]
    supported_pole = post(
        "assets",
        code=f"POSTE-AERIAL-{suffix}",
        name="Poste aéreo",
        kind="pole",
        point=point,
    )
    empty_pole = post(
        "assets",
        code=f"POSTE-LIVRE-{suffix}",
        name="Poste livre",
        kind="pole",
        point=point,
    )
    post(
        "assets",
        code=f"CTO-AERIAL-{suffix}",
        name="CTO",
        kind="cto",
        mount_id=supported_pole,
        cto_capacity=8,
        point=point,
    )
    post(
        "assets",
        code=f"SPLICE-AERIAL-{suffix}",
        name="Caixa de emenda",
        kind="splice",
        mount_id=supported_pole,
        point=point,
    )

    no_cto = client.post(
        f"{base}/assets",
        json={
            "code": f"CTO-SEM-{suffix}",
            "name": "CTO sem suporte",
            "kind": "cto",
            "cto_capacity": 8,
            "point": point,
        },
    )
    assert no_cto.status_code == 422
    no_splice = client.post(
        f"{base}/assets",
        json={
            "code": f"SPLICE-SEM-{suffix}",
            "name": "Caixa sem suporte",
            "kind": "splice",
            "point": point,
        },
    )
    assert no_splice.status_code == 422

    rack = post(
        "assets",
        code=f"RACK-AERIAL-{suffix}",
        name="Rack",
        kind="rack",
        capacity=24,
        slot_count=24,
        point=point,
    )
    bad_cto = client.post(
        f"{base}/assets",
        json={
            "code": f"CTO-RACK-{suffix}",
            "name": "CTO no rack",
            "kind": "cto",
            "cto_capacity": 8,
            "mount_id": rack,
            "point": point,
        },
    )
    assert bad_cto.status_code == 422

    cto = next(
        asset
        for asset in inventory()["assets"]
        if asset["code"] == f"CTO-AERIAL-{suffix}"
    )
    unmount = client.patch(f"{base}/assets/{cto['id']}", json={"mount_id": None})
    assert unmount.status_code == 422

    pole_with_equipment = post(
        "assets",
        code=f"POSTE-EQ-{suffix}",
        name="Poste com equipamento",
        kind="pole",
        point=point,
    )
    post(
        "assets",
        code=f"OLT-POLE-{suffix}",
        name="OLT",
        kind="olt",
        mount_id=pole_with_equipment,
        capacity=32,
        point=point,
    )
    with_equipment = client.delete(f"{base}/assets/{pole_with_equipment}")
    assert with_equipment.status_code == 409
    assert "equipamentos" in with_equipment.text

    pole_with_cable = post(
        "assets",
        code=f"POSTE-CABO-{suffix}",
        name="Poste com cabo",
        kind="pole",
        point=point,
    )
    post(
        "cables",
        code=f"CABO-POLE-{suffix}",
        name="Cabo de suporte",
        line=[point, [-46.62, -23.55]],
        strand_count=1,
        pole_ids=[pole_with_cable],
    )
    with_cable = client.delete(f"{base}/assets/{pole_with_cable}")
    assert with_cable.status_code == 409
    assert "cabos" in with_cable.text

    deleted = client.delete(f"{base}/assets/{empty_pole}")
    assert deleted.status_code == 204
    assert all(asset["id"] != empty_pole for asset in inventory()["assets"])


def test_aerial_support_migration_trigger():
    if os.getenv("SOUL_INVENTORY_TEST_DB") != "1":
        pytest.skip("Use o banco de teste descartável.")
    data = inventory()
    pop = next(site for site in data["sites"] if site["code"] == "POP-FTTH")
    code = f"CTO-DB-{uuid4().hex[:8]}"
    with (
        psycopg.connect(os.environ["SOUL_DATABASE_URL"]) as connection,
        pytest.raises(psycopg.errors.RaiseException),
        connection.transaction(),
    ):
        connection.execute(
            """INSERT INTO noc.asset (code, name, kind, site_id, geom)
                       VALUES (%s, %s, 'cto', %s,
                               ST_SetSRID(ST_MakePoint(-46.63, -23.55), 4326))""",
            (code, "CTO sem suporte no banco", pop["id"]),
        )
