from copy import deepcopy
import os
from uuid import uuid4

import pytest
from psycopg import connect
from psycopg.rows import dict_row

from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_sync import apply_preview, load_local, preview_token, save_preview
from app.netbox_rack_plan import number_in_u


def example(seed=780001):
    site, rack = seed, seed + 10
    specs = [
        ("OLT-FRONT", "2.0", "front", 2, False),
        ("SWITCH-REAR", "2.0", "rear", 2, False),
        ("SERVER-DEEP", "5.5", "front", 1.5, True),
        ("SWITCH-CONFLICT", "6.5", "rear", 1, False),
        ("SWITCH-ZERO", None, None, 0, False),
        ("SWITCH-OUTSIDE", "12.0", "front", 2, False),
    ]
    return NetBoxDump(
        sites=[{"id": site, "name": f"POP NOC {seed}", "latitude": -23.5, "longitude": -46.6}],
        racks=[{"id": rack, "name": f"Rack NOC {seed}", "site": {"id": site},
                "u_height": 12, "starting_unit": 1, "desc_units": True}],
        device_types=[{"id": seed + 100 + i, "u_height": height, "is_full_depth": depth}
                      for i, (_, _, _, height, depth) in enumerate(specs)],
        devices=[{"id": seed + 200 + i, "name": f"{name}-{seed}", "site": {"id": site}, "rack": {"id": rack},
                  "position": unit, "face": {"value": face} if face else None,
                  "device_type": {"id": seed + 100 + i, "model": f"Modelo {i}"}}
                 for i, (name, unit, face, _, _) in enumerate(specs)],
    )


def mount_plan(plan):
    return [item for item in plan.items if item.object_type == "rack_placement"]


def test_preview_understands_two_faces_half_u_depth_and_no_u():
    dump = example()
    plan = build_plan(dump, LocalState(), SyncOptions())
    by_record = mount_plan(plan)
    assert [item.action for item in by_record] == ["create", "create", "create", "conflict", "create", "conflict"]
    assert by_record[1].payload["face"] == "rear"
    assert by_record[2].payload["unit"] == 5.5 and by_record[2].payload["height"] == 1.5
    assert by_record[3].conflicts == ["sobreposicao"]
    assert by_record[4].payload["unit"] is None and by_record[4].payload["height"] == 0
    assert by_record[5].conflicts == ["posicao_invalida"]
    assert not mount_plan(build_plan(dump, LocalState(), SyncOptions(include_racks=False)))
    assert number_in_u("0.5") == 0.5
    assert number_in_u("2.25") is None and number_in_u("NaN") is None


def test_preview_adopts_existing_rack_respects_manual_slots_and_pop_coordinates():
    dump = example()
    state = LocalState(
        sites=[{"id": 1, "name": dump.sites[0]["name"], "code": "LOCAL", "latitude": -23.5, "longitude": -46.6}],
        assets=[{"id": 2, "kind": "rack", "name": dump.racks[0]["name"], "code": "RACK-LOCAL", "site_id": 1,
                 "slot_count": 12}, {"id": 3, "kind": "switch", "code": "MANUAL", "site_id": 1, "mount_id": 2, "slot": 1, "rack_height_u": 3}],
    )
    plan = build_plan(dump, state, SyncOptions())
    rack = next(i for i in plan.items if i.object_type == "rack")
    assert rack.action == "update" and rack.local_id == 2
    assert [i.action for i in mount_plan(plan)[:2]] == ["conflict", "conflict"]
    dump.sites[0].update(latitude=None, longitude=None)
    restricted = build_plan(dump, state, SyncOptions())
    assert next(i for i in restricted.items if i.object_type == "site").conflicts == ["sem_coordenadas"]
    assert next(i for i in restricted.items if i.object_type == "rack").action == "conflict"


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável com migração 033.")
def test_apply_recovers_legacy_rack_links_and_rechecks_stale_previews():
    seed = 1_000_000 + int(uuid4().hex[:7], 16)
    dump = example(seed)
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        def save(d):
            plan = build_plan(d, load_local(db), SyncOptions())
            token = preview_token({}, plan)
            return save_preview(db, {}, plan, token), token, plan

        source = db.execute("SELECT id FROM noc.integration_source WHERE code = 'netbox'").fetchone()["id"]
        result = db.execute("""INSERT INTO noc.netbox_object (source_id, object_type, object_id, payload, fingerprint)
                               VALUES (%s, 'rack', %s, '{}', 'legacy') RETURNING id""",
                            (source, dump.racks[0]["id"])).fetchone()
        db.execute("UPDATE noc.netbox_object SET local_id = id WHERE id = %s", (result["id"],))
        pre, token, plan = save(dump)
        assert next(i for i in plan.items if i.object_type == "rack").action == "create"
        apply_preview(db, pre, token)
        state = load_local(db)
        kind, rid = state.objects["rack", dump.racks[0]["id"]]
        assert kind == "asset" and state.rack_layouts[rid]["descending"]
        slots = {p["title"]: p for p in state.rack_placements if p["rack_id"] == rid}
        assert len(slots) == 4
        assert next(p for p in slots.values() if p["face"] == "rear")["unit"] == 2
        unchanged = save(dump)[2]
        assert [p.action for p in mount_plan(unchanged)] == ["skip", "skip", "skip", "conflict", "skip", "conflict"]

        move = deepcopy(dump)
        move.devices[0]["position"] = 8
        pre, token, _ = save(move)
        later = deepcopy(dump)
        later.devices[0]["position"] = 9
        other, token2, _ = save(later)
        apply_preview(db, other, token2)
        with pytest.raises(RuntimeError, match="mudou depois da prévia"), db.transaction():
            apply_preview(db, pre, token)

        later.devices[0].update(rack=None, position=None)
        final, final_token, _ = save(later)
        apply_preview(db, final, final_token)
        assert len([p for p in load_local(db).rack_placements if p["rack_id"] == rid]) == 3


def multi_rack_example(seed):
    site = {"id": seed, "name": f"POP com seis racks {seed}", "longitude": -46.63, "latitude": -23.53}
    rooms = [{"id": seed + 20 + i, "site": {"id": seed}, "name": f"Sala {i+1}"} for i in range(6)]
    return NetBoxDump(sites=[site], locations=rooms, racks=[
        {"id": seed + 10 + i, "name": "Rack 01", "site": {"id": seed},
         "location": {"id": room["id"]}, "u_height": 42}
        for i, room in enumerate(rooms)
    ])


def test_racks_with_the_same_name_and_distinct_ids_do_not_get_merged_or_blocked():
    dump = multi_rack_example(500)
    state = LocalState(
        sites=[{"id": 1, "name": dump.sites[0]["name"], "code": "POP-TESTE", "longitude": -46.63, "latitude": -23.53}],
        assets=[{"id": 2, "kind": "rack", "name": "Rack 01", "code": "RK-PRIMEIRO", "site_id": 1, "slot_count": 42}],
        objects={("site", 500): ("site", 1), ("rack", 510): ("asset", 2)},
        rack_layouts={2: {"start_unit": 1, "descending": False}},
    )
    plan = build_plan(dump, state, SyncOptions(selected_site_ids={500}))
    racks = [i for i in plan.items if i.object_type == "rack"]
    assert [i.netbox_id for i in racks] == list(range(510, 516))
    assert [i.action for i in racks] == ["skip"] + ["create"] * 5
    assert racks[0].local_id == 2
    assert len({i.payload["code"] for i in racks[1:]}) == 5
    assert racks[-1].title == "Rack 01 · Sala 6"
    # Without a prior link, no specific room can be inferred for a homonymous
    # manually maintained rack. Do not pick the first result or rename it.
    del state.objects[("rack", 510)]
    ambiguous = build_plan(dump, state, SyncOptions())
    assert all(i.conflicts == ["rack_ambiguo"] for i in ambiguous.items if i.object_type == "rack")


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável.")
def test_reimport_adds_five_homonymous_racks_preserving_the_first_and_mounts():
    seed = 4_000_000 + int(uuid4().hex[:7], 16)
    dump = multi_rack_example(seed)
    initial = deepcopy(dump)
    initial.racks = initial.racks[:1]
    dump.device_types = [{"id": seed + 100, "u_height": 1, "is_full_depth": True}]
    dump.devices = [
        {"id": seed + 200 + i, "name": f"SW-TESTE-{seed}-{i}", "site": {"id": seed},
         "rack": {"id": dump.racks[i]["id"]}, "position": 7, "face": {"value": "front"},
         "device_type": {"id": seed + 100, "model": "Modelo teste"}}
        for i in (1, 5)
    ]
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        def apply(snapshot):
            plan = build_plan(snapshot, load_local(db), SyncOptions(selected_site_ids={seed}))
            token = preview_token({}, plan)
            apply_preview(db, save_preview(db, {}, plan, token), token)
            return plan

        apply(initial)
        previous = load_local(db).objects["rack", seed + 10][1]
        assert previous is not None
        planned = apply(dump)
        assert [i.action for i in planned.items if i.object_type == "rack"] == ["skip"] + ["create"] * 5
        local = load_local(db)
        ids = [local.objects["rack", row["id"]][1] for row in dump.racks]
        assert len(set(ids)) == 6 and ids[0] == previous and all(rid in local.rack_layouts for rid in ids)
        placements = {p["asset_id"]: p for p in local.rack_placements}
        for i in (1, 5):
            mounted = placements[local.objects["device", seed + 200 + i][1]]
            assert mounted["rack_id"] == ids[i] and mounted["unit"] == 7
        assert all(i.action == "skip" for i in apply(dump).items if i.object_type in ("rack", "rack_placement"))


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável.")
def test_second_imported_pop_prepares_dio_from_catalog_preserving_ids_and_link():
    from fastapi.testclient import TestClient

    from app.main import app
    from app.splice_editor import insert_link

    seed = 5_000_000 + int(uuid4().hex[:7], 16)
    sites = [
        {"id": seed + i, "name": f"Estação fictícia {seed}-{i}", "latitude": -23.5, "longitude": -46.6}
        for i in range(2)
    ]
    vendor = {"id": seed + 30, "name": f"Fabricante fictício {seed}"}
    dtype = {"id": seed + 31, "manufacturer": vendor, "model": "DIO 12 FO", "u_height": 1}
    dump = NetBoxDump(sites=sites, manufacturers=[vendor], device_types=[dtype], racks=[
        {"id": seed + 20 + i, "name": f"Rack fictício {i}", "site": {"id": s["id"]}, "u_height": 12}
        for i,s in enumerate(sites)
    ], devices=[
        {"id": seed + 40 + i, "name": f"DIO fictício {seed}-{i}", "site": {"id": s["id"]},
         "rack": {"id": seed + 20 + i}, "position": 2, "face": {"value": "front"}, "device_type": dtype}
        for i,s in enumerate(sites)
    ], interfaces=[
        {"id": seed + 50 + i,"name":"Front 01","device":{"id":seed+40+i},
         "type":{"value":"1000base-lx","label":"1000BASE-LX"}}
        for i in range(2)
    ])

    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        template = db.execute("""INSERT INTO noc.equipment_template(kind,name,vendor,model,capacity,ports)
          VALUES ('odf',%s,%s,%s,12,'[]'::jsonb) RETURNING id""", (f"DIO de teste {seed}",vendor["name"],dtype["model"])).fetchone()["id"]
        plan = build_plan(dump,load_local(db),SyncOptions(selected_site_ids={s["id"] for s in sites}))
        token = preview_token({},plan)
        apply_preview(db,save_preview(db,{},plan,token),token)
        local = load_local(db)
        first, second = (local.objects["device",seed+40+i][1] for i in range(2))
        front = local.objects["interface",seed+51][1]
        assert [row["template_id"] for row in local.assets if row["id"] in {first,second}] == [template,template]
        receiver = db.execute("""INSERT INTO noc.asset(code,name,kind,site_id,geom)
           SELECT %s,'OLT fictícia','olt',site_id,geom FROM noc.asset WHERE id=%s RETURNING id""",
           (f"OLT-FICTICIA-{seed}",second)).fetchone()["id"]
        pon = db.execute("INSERT INTO noc.port(asset_id,label,kind,direction) VALUES (%s,'PON 1','pon','out') RETURNING id",
                         (receiver,)).fetchone()["id"]
        # A previously confirmed cord has a known front endpoint.
        db.execute("UPDATE noc.port SET direction='in' WHERE id=%s", (front,))
        insert_link(db,pon,front)
        original = db.execute("SELECT id FROM noc.optical_edge WHERE upstream_port_id=%s AND downstream_port_id=%s", (pon,front)).fetchone()["id"]

    api = TestClient(app)
    for _ in range(2):
        response = api.post(f"/api/v1/inventory/dio/{second}/prepare", json={"capacity":12})
        assert response.status_code == 200, response.text
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        assert db.execute("SELECT count(*) AS n FROM noc.port WHERE asset_id=%s", (first,)).fetchone()["n"] == 1
        assert db.execute("SELECT count(*) AS n FROM noc.port WHERE asset_id=%s", (second,)).fetchone()["n"] == 24
        assert db.execute("SELECT downstream_port_id FROM noc.optical_edge WHERE id=%s", (original,)).fetchone()["downstream_port_id"] == front
