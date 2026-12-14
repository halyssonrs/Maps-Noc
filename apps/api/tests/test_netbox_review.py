"""Review rules and application tests, exclusively using synthetic inventory."""
import os
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from psycopg import connect
from psycopg.rows import dict_row

from app.main import app
from app.netbox_client import INVENTORY_ENDPOINTS, NetBoxClient, NetBoxError
from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_review import assess, cable_ends, scoped_dump
from app.netbox_service import get_netbox_client


def fabricated(seed=700000):
    pop, second, rack, a, z, pa, pz, cable = range(seed, seed+8)
    return NetBoxDump(
        sites=[{"id": pop, "name": f"POP TESTE {pop}", "longitude": -38.0, "latitude": -3.0},
               {"id": second, "name": f"POP TESTE {second}", "longitude": -38.1, "latitude": -3.1}],
        racks=[{"id": rack, "site": {"id": pop}, "name": f"RK TESTE {rack}", "u_height": 12}],
        devices=[
            {"id": a, "site": {"id": pop}, "name": f"SWITCH TESTE {a}", "rack": {"id": rack},
             "position": 2, "face": {"value": "front"}, "device_type": {"model": "MODELO-FICTÍCIO",
                 "u_height": 1, "is_full_depth": False, "manufacturer": {"name": "FABRICA TESTE"}}},
            {"id": z, "site": {"id": pop}, "name": f"ROUTER TESTE {z}", "rack": None},
        ],
        interfaces=[{"id": pa, "device": {"id": a}, "name": "ether1", "type": {"label": "1000BASE-T"}},
                    {"id": pz, "device": {"id": z}, "name": "ether1", "type": {"label": "1000BASE-T"}}],
        cables=[{"id": cable, "label": "CABO TESTE", "a_terminations": [{"object_type": "dcim.interface", "object_id": pa}],
                 "b_terminations": [{"object_type": "dcim.interface", "object_id": pz}], "type": {"label": "CAT6"}}],
    )


def by_key(plan):
    return {(row.object_type, row.netbox_id): row for row in plan.items}


def test_remote_presence_diff_and_scope_are_independent_of_old_payload():
    s = 700000
    dump = fabricated(s)
    current_device = dict(id=11, site_id=1, name=f"SWITCH TESTE {s+3}", kind="switch",
                          vendor="FABRICA TESTE", model="MODELO-FICTÍCIO")
    local = LocalState(sites=[dict(id=1, name=f"POP TESTE {s}", latitude=-3, longitude=-38)],
                       assets=[current_device],
                       objects={("site", s): ("site", 1), ("device", s+3): ("asset", 11)})
    opts = SyncOptions(selected_site_ids={s})
    plan = build_plan(scoped_dump(dump, {s}), local, opts)
    review = assess(plan, dump, local, opts)
    assert review["counts"]["legacy"] == 2
    assert by_key(plan)[("device", s+3)].review["previous_remote"] is None
    assert review["pending"] == 2
    dump.devices[0]["site"] = {"id": s+1}
    plan = build_plan(scoped_dump(dump, {s}), local, opts)
    assess(plan, dump, local, opts)
    assert by_key(plan)[("device", s+3)].review["state"] == "outside_scope"
    dump.devices.pop(0)
    plan = build_plan(scoped_dump(dump, {s}), local, opts)
    assess(plan, dump, local, opts)
    assert by_key(plan)[("device", s+3)].review["state"] == "missing"
    assert by_key(plan)[("device", s+3)].action == "skip"


def test_connection_requires_two_discrete_interfaces_and_never_creates_duplicate():
    dump = fabricated()
    c = dump.cables[0]
    assert cable_ends(c) == [700005, 700006]
    assert cable_ends({**c, "a_terminations": []}) is None
    assert cable_ends({**c, "a_terminations": [{"object_type": "dcim.frontport", "object_id": 700005}]}) is None
    dump.cables.append({**c, "id": 700008})
    plan = build_plan(dump, LocalState(), SyncOptions())
    assert [i.action for i in plan.items if i.object_type == "connection"] == ["conflict", "conflict"]


def test_truncated_or_repeated_pagination_fails_closed():
    with NetBoxClient("https://netbox.invalid", token="synthetic-only") as client:
        client._client.close()
        client._client = httpx.Client(base_url=client.base_url, transport=httpx.MockTransport(lambda req:
            httpx.Response(200, json={"count": 2, "results": [{"id": 1}], "next": None})))
        with pytest.raises(NetBoxError, match="incompleta"):
            client.sites()
        client._client.close()
        client._client = httpx.Client(base_url=client.base_url, transport=httpx.MockTransport(lambda req:
            httpx.Response(200, json={"results": [{"id": 1}], "next": str(req.url)})))
        with pytest.raises(NetBoxError, match="repetida"):
            client.sites()


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer PostgreSQL descartável com migração 043.")
def test_preview_apply_revalidate_and_preserve_linked_inventory(monkeypatch):
    seed = 4_000_000 + int(uuid4().hex[:6], 16)
    dump = fabricated(seed)
    dsn = os.environ["SOUL_DATABASE_URL"]
    monkeypatch.setenv("SOUL_DATABASE_URL", dsn.replace("soul_admin@", "soul_api@"))
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    calls = []
    working = True
    address = "https://netbox.invalid"

    def handler(req):
        calls.append(req.method)
        if not working:
            return httpx.Response(503)
        key = next(k for k, path in INVENTORY_ENDPOINTS.items() if req.url.path == "/api/" + path)
        rows = getattr(dump, key)
        return httpx.Response(200, json={"count": len(rows), "results": rows, "next": None})

    def source():
        with NetBoxClient(address, token="synthetic-only") as nb:
            nb._client.close()
            nb._client = httpx.Client(base_url=nb.base_url, transport=httpx.MockTransport(handler))
            yield nb

    def preview(api, sites=None):
        response = api.post("/api/v1/netbox/preview", json={"site_ids": sites or [seed, seed+1]})
        assert response.status_code == 201, response.text
        return response.json()

    def apply(api, p):
        return api.post(f"/api/v1/netbox/previews/{p['preview_id']}/apply", json={"token": p["token"]})

    app.dependency_overrides[get_netbox_client] = source
    try:
        with TestClient(app) as api:
            first = preview(api)
            assert first["review"]["counts"]["new"] == 8
            assert first["review"]["pending"] == 0
            with connect(dsn) as db:
                assert db.execute("SELECT count(*) FROM noc.netbox_object WHERE object_id BETWEEN %s AND %s",
                                  (seed, seed+7)).fetchone()[0] == 0
            working = False
            assert apply(api, first).status_code == 502
            working = True
            dump.racks[0]["desc_units"] = True
            assert apply(api, first).status_code == 409
            now = preview(api)
            result = apply(api, now)
            assert result.status_code == 200, result.text
            assert apply(api, now).status_code == 409
            address = "https://another-netbox.invalid"
            assert api.post("/api/v1/netbox/preview", json={"site_ids":[seed]}).status_code == 502
            address = "https://netbox.invalid"
            with connect(dsn) as db:
                db.execute("UPDATE noc.netbox_object SET review_snapshot=NULL WHERE object_type='site' AND object_id=%s", (seed,))
            legacy = preview(api)
            assert legacy["review"]["counts"]["legacy"] == 1
            assert legacy["review"]["pending"] == 1
            assert legacy["counts"]["create"] == legacy["counts"]["update"] == 0
            assert apply(api, legacy).status_code == 200
            with connect(dsn, row_factory=dict_row) as db:
                refs = db.execute("""SELECT object_type,object_id,local_id,review_snapshot,last_seen_at
                           FROM noc.netbox_object WHERE object_id BETWEEN %s AND %s""",
                                  (seed, seed+7)).fetchall()
                assert len(refs) == 8 and all(r["review_snapshot"] for r in refs)
                assert db.execute("SELECT count(*) AS total FROM noc.netbox_rack_placement WHERE asset_id=%s",
                                  (next(r["local_id"] for r in refs if r["object_id"] == seed+3),)).fetchone()["total"] == 1
                port = next(r["local_id"] for r in refs if r["object_id"] == seed+5)
                db.execute("UPDATE noc.port SET label='Porta revisada localmente' WHERE id=%s", (port,))
            dump.devices[0]["position"] = 4
            dump.cables.clear()
            changed = preview(api)
            assert changed["review"]["blocked"]
            assert changed["review"]["counts"]["local_changed"] == 1
            assert changed["review"]["counts"]["remote_changed"] == 1
            assert changed["review"]["counts"]["missing"] == 1
            detail = api.get(f"/api/v1/netbox/previews/{changed['preview_id']}?review_state=local_changed").json()
            assert detail["total"] == 1 and detail["items"][0]["review"]["local"]["label"] == "Porta revisada localmente"
            assert detail["items"][0]["review"]["previous_local"]["label"] == "ether1"
            assert apply(api, changed).status_code == 409
            with connect(dsn, row_factory=dict_row) as db:
                after = db.execute("""SELECT object_type,object_id,local_id,review_snapshot,last_seen_at
                           FROM noc.netbox_object WHERE object_id BETWEEN %s AND %s""", (seed, seed+7)).fetchall()
                assert sorted(after, key=lambda row: row["object_id"]) == sorted(refs, key=lambda row: row["object_id"])
            assert calls and set(calls) == {"GET"}
    finally:
        app.dependency_overrides.pop(get_netbox_client, None)
        with connect(dsn, row_factory=dict_row) as db:
            rows = db.execute("""DELETE FROM noc.netbox_object WHERE object_id BETWEEN %s AND %s
                                 RETURNING local_kind, local_id""", (seed, seed+7)).fetchall()
            for kind, table in (("netbox_connection", "netbox_connection"), ("port", "port"),
                                ("asset", "asset"), ("site", "site")):
                ids = [row["local_id"] for row in rows if row["local_kind"] == kind]
                if kind == "asset":
                    db.execute("DELETE FROM noc.netbox_rack_placement WHERE asset_id=ANY(%s)", (ids,))
                if ids:
                    db.execute(f"DELETE FROM noc.{table} WHERE id=ANY(%s)", (ids,))
