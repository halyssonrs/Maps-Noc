"""Synthetic NetBox record with a missing geographic location."""
from copy import deepcopy
import os
from uuid import uuid4

import pytest
from psycopg import connect
from psycopg.rows import dict_row

from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_sync import apply_preview, fingerprint, load_local, preview_token, save_preview
from app.netbox_review import assess, dump_stamp


def sample(seed=540001):
    dtype = {"id": seed + 20, "manufacturer": {"name": f"Marca de teste {seed}"},
             "model": "Fonte 48V", "u_height": 1, "is_full_depth": True}
    return NetBoxDump(sites=[{"id": seed, "name": f"POP teste {seed}"}],
                      racks=[{"id": seed + 1, "site": {"id": seed},
                              "name": f"Rack teste {seed}", "u_height": 12}],
                      device_types=[dtype],
                      devices=[{"id": seed + 2, "site": {"id": seed}, "rack": {"id": seed + 1},
                                "name": f"Fonte teste {seed}", "device_type": {"id": dtype["id"], "model": dtype["model"]},
                                "position": 3, "face": {"value": "front"},
                                "primary_ip": {"address": "192.0.2.17/24"}}],
                      ip_addresses=[{"id": seed+30, "address": "192.0.2.17/24",
                                     "assigned_object": {"object_type": "dcim.interface", "interface": {"id": seed+3}}}],
                      interfaces=[{"id": seed + 3, "device": {"id": seed + 2},
                                   "name": "eth1", "type": {"value": "1000base-t"}}])


def test_missing_coordinates_blocks_pop_and_dependents():
    dump = sample()
    plan = build_plan(dump, LocalState(), SyncOptions())
    assert assess(plan, dump, LocalState(), SyncOptions())["location_blocked"]
    assert {i.object_type: i.action for i in plan.items if i.object_type in ("site", "rack", "device", "interface")} == {
        "site": "conflict", "rack": "conflict", "device": "conflict", "interface": "skip",
    }
    assert not any(i.object_type == "rack_placement" for i in plan.items)
    dump.sites[0].update(latitude=-4, longitude=-39)
    plan = build_plan(dump, LocalState(), SyncOptions())
    assert not assess(plan, dump, LocalState(), SyncOptions())["location_blocked"]
    assert plan.counts["conflict"] == 0
    assert next(i for i in plan.items if i.object_type == "device_type").payload["catalog_kind"] == "equipment"
    assert next(i for i in plan.items if i.object_type == "interface").action == "create"
    assert next(i for i in plan.items if i.object_type == "rack_placement").action == "create"


@pytest.mark.parametrize("bad", [{"latitude":0,"longitude":0}, {"latitude":91,"longitude":1},
                                  {"latitude":True,"longitude":1}, {"latitude":None,"longitude":-39}])
def test_netbox_location_required_even_if_local_pop_is_located(bad):
    dump = sample()
    dump.sites[0].update(bad)
    site = dump.sites[0]
    state = LocalState(sites=[{"id":1, "name":site["name"], "code":"LOCAL", "latitude":-4, "longitude":-39}],
                       objects={("site", site["id"]):("site",1)})
    plan = build_plan(dump, state, SyncOptions())
    assert next(i for i in plan.items if i.object_type == "site").conflicts == ["sem_coordenadas"]
    assert assess(plan, dump, state, SyncOptions())["blocked"]


def test_new_port_requires_all_existing_local_ports_to_match():
    dump = sample()
    s, d = dump.sites[0], dump.devices[0]
    s.update(latitude=-4, longitude=-39)
    state = LocalState(sites=[{"id": 1, "name": s["name"], "code": s["name"], "longitude": None, "latitude": None}],
                       assets=[{"id": 2, "name": d["name"], "code": d["name"], "kind": "equipment", "site_id": 1}],
                       ports=[{"id": 3, "asset_id": 2, "label": "eth1", "kind": "ethernet"}],
                       objects={("site", s["id"]): ("site", 1), ("device", d["id"]): ("asset", 2)})
    dump.racks = []
    dump.interfaces.append({"id": dump.interfaces[0]["id"] + 1, "device": {"id": d["id"]},
                            "name": "eth2", "type": {"value": "1000base-t"}})
    def ports():
        return [i.action for i in build_plan(dump, state, SyncOptions(include_racks=False)).items if i.object_type == "interface"]
    assert ports() == ["skip", "create"]
    state.ports.append({"id": 4, "asset_id": 2, "label": "unresolved", "kind": "ethernet"})
    assert ports() == ["skip", "conflict"]


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável com migrações 046/047.")
def test_apply_requires_location_and_preserves_catalog_and_coordinates():
    seed = 7_000_000 + int(uuid4().hex[:6], 16)
    dump = sample(seed)
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db:
        def apply(d):
            local = load_local(db)
            options = SyncOptions(selected_site_ids={seed})
            plan = build_plan(d, local, options)
            review = assess(plan, d, local, options)
            origin = "fictitious-test-origin"
            params = {"origin": origin, "remote_stamp": dump_stamp(d, fingerprint), "review": review}
            token = preview_token(params, plan)
            pid = save_preview(db, params, plan, token)
            return apply_preview(db, pid, token, remote_recheck=lambda _: None)
        with pytest.raises(RuntimeError, match="latitude e longitude"):
            apply(dump)
        assert ("site", seed) not in load_local(db).objects
        located = deepcopy(dump)
        located.sites[0].update(latitude=-4, longitude=-39)
        first = apply(located)
        assert first["counts"]["conflict"] == 0
        local = load_local(db)
        sid = local.objects["site", seed][1]
        rid = local.objects["rack", seed+1][1]
        aid = local.objects["device", seed+2][1]
        template = local.objects["device_type", seed+20]
        assert template[0] == "equipment_template"
        assert db.execute("SELECT host(ip_address) AS ip, masklen(ip_address) AS mask FROM noc.asset WHERE id=%s", (aid,)).fetchone() == {"ip": "192.0.2.17", "mask": 32}
        assert db.execute("SELECT address::text AS ip FROM noc.netbox_ip_address WHERE asset_id=%s", (aid,)).fetchone()["ip"] == "192.0.2.17/24"
        assert db.execute("SELECT rack_height_u FROM noc.equipment_template WHERE id=%s", (template[1],)).fetchone()["rack_height_u"] == 1
        assert db.execute("SELECT template_id FROM noc.asset WHERE id=%s", (aid,)).fetchone()["template_id"] == template[1]
        assert db.execute("SELECT count(*) AS n FROM noc.asset WHERE site_id=%s AND geom IS NULL", (sid,)).fetchone()["n"] == 0
        assert local.rack_placements and any(p["rack_id"] == rid and p["asset_id"] == aid for p in local.rack_placements)
        assert apply(located)["counts"]["create"] == 0
        # Losing source coordinates blocks even an already imported POP.
        with pytest.raises(RuntimeError, match="latitude e longitude"):
            apply(dump)
        # Preserve surveyed coordinates on legacy pending records.
        db.execute("UPDATE noc.asset SET geom=ST_SetSRID(ST_MakePoint(-38,-2),4326) WHERE id=%s", (aid,))
        db.execute("UPDATE noc.asset SET geom=NULL WHERE id=%s", (rid,))
        db.execute("UPDATE noc.site SET geom=NULL WHERE id=%s", (sid,))
        assert apply(located)["counts"]["update"] >= 1
        assert db.execute("SELECT ST_X(geom) AS x FROM noc.site WHERE id=%s", (sid,)).fetchone()["x"] == -39
        assert db.execute("SELECT ST_X(geom) AS x FROM noc.asset WHERE id=%s", (rid,)).fetchone()["x"] == -39
        assert db.execute("SELECT ST_X(geom) AS x FROM noc.asset WHERE id=%s", (aid,)).fetchone()["x"] == -38
        assert apply(located)["counts"]["create"] == 0
        moved = deepcopy(located)
        moved.sites[0].update(latitude=-5, longitude=-40)
        with pytest.raises(RuntimeError, match="divergência"):
            apply(moved)
        assert db.execute("SELECT ST_X(geom) AS x FROM noc.site WHERE id=%s", (sid,)).fetchone()["x"] == -39
        db.rollback()


def test_recheck_rejects_old_preview_and_invalid_selected_sites(monkeypatch):
    from types import SimpleNamespace
    from app import netbox_service
    dump = sample()
    dump.sites.append({"id": 999, "name": "Outro POP", "latitude": -5, "longitude": -39})
    client = SimpleNamespace(base_url="https://netbox.invalid")
    monkeypatch.setattr(netbox_service, "complete_dump", lambda _: dump)
    params = {"origin": fingerprint({"url": client.base_url}),
              "remote_stamp": dump_stamp(dump, fingerprint), "site_ids": [999]}
    with pytest.raises(RuntimeError, match="anterior à exigência"):
        netbox_service.check_remote_preview(client, params)
    params["location_policy"] = "source_required_v1"
    # Unselected missing locations do not block a valid selection.
    netbox_service.check_remote_preview(client, params)
    for selection in ([dump.sites[0]["id"], 999], [123456], None):
        with pytest.raises(RuntimeError, match="latitude e longitude"):
            netbox_service.check_remote_preview(client, {**params, "site_ids": selection})
