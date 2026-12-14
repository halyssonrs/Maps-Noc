"""Periodic NetBox synchronization with synthetic inventory only."""
from copy import deepcopy
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from psycopg import connect
from psycopg.rows import dict_row

from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_review import assess, project_local, remote_rows, dump_stamp
from app.netbox_sync import apply_preview, fingerprint, load_local, preview_token, save_preview
from app.netbox_periodic import analyze, synchronize, status, confirmed_scope

ORIGIN = fingerprint({"url": "https://netbox.invalid/api"})


def example(seed=101):
    dtype = {"id": seed+10, "manufacturer": {"name": f"Marca fictícia {seed}"},
             "model": "MODELO-A", "u_height": 1, "is_full_depth": True}
    pop = {"id": seed, "name": f"POP TESTE {seed}", "longitude": -38.0, "latitude": -3.0}
    rack = {"id": seed+1, "site": {"id": seed}, "name": "RK TESTE", "u_height": 10}
    device = {"id": seed+2, "site": {"id": seed}, "name": "SWITCH TESTE A", "role": {"name":"Switch"},
              "device_type": dtype, "rack": {"id":seed+1}, "position": 2, "face": {"value":"front"}}
    return NetBoxDump(sites=[pop], racks=[rack], devices=[device], device_types=[dtype])


def state(dump, seed=101):
    dtype = dump.device_types[0]
    local = LocalState(
        sites=[{"id":1,"code":"POP-A","name":dump.sites[0]["name"],"longitude":-38.0,"latitude":-3.0}],
        assets=[{"id":2,"code":"RK-A","name":"RK TESTE","kind":"rack","site_id":1,"slot_count":10},
                {"id":3,"code":"SW-A","name":"SWITCH TESTE A","kind":"switch","site_id":1,"vendor":dtype["manufacturer"]["name"],
                 "model":dtype["model"],"template_id":4}],
        templates=[{"id":4,"name":"MODELO-A","kind":"switch","vendor":dtype["manufacturer"]["name"],"model":dtype["model"]}],
        objects={("site",seed):("site",1),("rack",seed+1):("asset",2),("device",seed+2):("asset",3),
                 ("device_type",seed+10):("equipment_template",4)},
        rack_layouts={2:{"rack_id":2,"start_unit":1,"descending":False}},
        rack_placements=[{"rack_id":2,"asset_id":3,"unit":2.0,"height":1.0,"face":"front","full_depth":True}],
    )
    remote, physical = remote_rows(dump), project_local(local)
    local.review_snapshots = {k:{"version":1,"origin":ORIGIN,"remote":remote[k]["values"],
                                "local":v,"sites":remote[k]["sites"]} for k,v in physical.items()}
    return local


def test_rename_scope_unchanged_and_both_changed():
    dump = example()
    local = state(dump)
    assert analyze(dump,local,ORIGIN).renames == []
    modified = deepcopy(dump)
    modified.devices[0]["name"] = "SWITCH TESTE B"
    assert [i.netbox_id for i in analyze(modified,local,ORIGIN).renames] == [103]
    local.assets[1]["name"] = "Nome editado localmente"
    result = analyze(modified,local,ORIGIN)
    assert result.renames == [] and any(p["state"]=="both_changed" for p in result.pending)
    assert local.assets[1]["name"] == "Nome editado localmente"


@pytest.mark.parametrize("field,value",[("position",4),("serial","OUTRO"),("primary_ip",{"address":"192.0.2.1/24"})])
def test_rename_with_physical_change_is_review_only(field,value):
    dump = example()
    local = state(dump)
    dump.devices[0].update(name="SWITCH TESTE B", **{field:value})
    assert not analyze(dump,local,ORIGIN).renames
    assert any(p["type"]=="device" for p in analyze(dump,local,ORIGIN).pending)


def test_missing_location_missing_record_and_unreviewed_scope():
    dump = example()
    local = state(dump)
    dump.sites[0]["latitude"] = None
    dump.devices[0]["name"] = "SWITCH TESTE B"
    result = analyze(dump,local,ORIGIN)
    assert result.location_invalid and not result.renames and not result.additions
    dump = example()
    dump.devices.clear()
    result = analyze(dump,local,ORIGIN)
    assert any(p["state"] == "missing" for p in result.pending)
    assert not result.renames and not result.additions
    dump = example()
    dump.sites.append({"id":999,"name":"POP NOVO","longitude":-38,"latitude":-4})
    assert analyze(dump,local,ORIGIN).scope == {101}
    local.review_snapshots.clear()
    assert not confirmed_scope(local,ORIGIN)


def add_device(dump, seed=101):
    dump.devices.append({**deepcopy(dump.devices[0]),"id":seed+4,"name":"SWITCH TESTE NOVO","position":4})
    dump.interfaces.append({"id":seed+5,"device":{"id":seed+4},"name":"eth1","type":{"value":"1000base-t"}})


def test_additive_rack_device_ports_without_connections_only():
    dump = example()
    local = state(dump)
    add_device(dump)
    result = analyze(dump,local,ORIGIN)
    assert [(i.object_type,i.netbox_id) for i in result.additions] == [
        ("device",105),("rack_placement",105),("interface",106)]
    assert not result.pending
    dump.interfaces.append({"id":107,"device":{"id":103},"name":"eth2","type":{"value":"1000base-t"}})
    assert not analyze(dump,local,ORIGIN).additions
    dump.interfaces.pop()
    dump.interfaces[0]["cable"] = {"id":800}
    assert not analyze(dump,local,ORIGIN).additions
    dump.interfaces[0].pop("cable")
    dump.devices[1]["position"] = 2
    assert not analyze(dump,local,ORIGIN).additions
    dump.devices[1]["position"] = 4
    dump.devices[1]["device_type"] = {"id":900,"model":"OUTRO","manufacturer":{"name":"Outra marca"}}
    assert not analyze(dump,local,ORIGIN).additions


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável migrado.")
def test_periodic_applies_once_audits_and_preserves_manual_changes():
    seed = 8_000_000 + int(uuid4().hex[:5],16)
    dump = example(seed)
    dsn = os.environ["SOUL_DATABASE_URL"]
    with connect(dsn, row_factory=dict_row) as db:
        # Roll back the fixture together with its checkpoints, so other tests
        # do not inherit this synthetic source or any physical record.
        with db.transaction(force_rollback=True):
            local = load_local(db)
            opts = SyncOptions(selected_site_ids={seed})
            plan = build_plan(dump,local,opts)
            review = assess(plan,dump,local,opts)
            params = {"origin":ORIGIN,"remote_stamp":dump_stamp(dump,fingerprint),"review":review}
            token = preview_token(params,plan)
            pid = save_preview(db,params,plan,token)
            assert apply_preview(db,pid,token,remote_recheck=lambda _: None)["counts"]["conflict"] == 0
            local = load_local(db)
            aid = local.objects["device",seed+2][1]
            code = db.execute("SELECT code FROM noc.asset WHERE id=%s",(aid,)).fetchone()["code"]
            before = deepcopy(dump)
            dump.devices[0]["name"] = "SWITCH TESTE RENOMEADO"
            source = SimpleNamespace(base_url="https://netbox.invalid/api")
            db.execute("SET LOCAL ROLE soul_api")
            calls = iter([dump,before])
            with pytest.raises(RuntimeError,match="mudou durante"):
                synchronize(db,source,read_dump=lambda _:next(calls))
            assert db.execute("SELECT name FROM noc.asset WHERE id=%s",(aid,)).fetchone()["name"] == "SWITCH TESTE A"
            assert synchronize(db,source,read_dump=lambda _:dump) == 1
            assert db.execute("SELECT name,code FROM noc.asset WHERE id=%s",(aid,)).fetchone() == {
                "name":"SWITCH TESTE RENOMEADO","code":code}
            assert status(db)["updated_count"] == 1
            assert synchronize(db,source,read_dump=lambda _:dump) == 0
            add_device(dump,seed)
            assert synchronize(db,source,read_dump=lambda _:dump) == 3
            assert synchronize(db,source,read_dump=lambda _:dump) == 0
            local = load_local(db)
            new_id = local.objects["device",seed+4][1]
            assert any(p["asset_id"]==new_id for p in local.rack_placements)
            assert ("interface",seed+5) in local.objects
            assert db.execute("SELECT count(*) AS n FROM noc.audit_event WHERE action='netbox_periodic_rename' AND entity_id=%s",(aid,)).fetchone()["n"] == 1
            db.execute("UPDATE noc.asset SET name='LOCAL' WHERE id=%s",(aid,))
            dump.devices[0]["name"]="SWITCH TESTE REMOTO"
            assert synchronize(db,source,read_dump=lambda _:dump) == 0
            assert status(db)["pending_count"] >= 1
            assert db.execute("SELECT name FROM noc.asset WHERE id=%s",(aid,)).fetchone()["name"] == "LOCAL"
            assert db.execute("SELECT count(*) AS n FROM noc.netbox_connection WHERE object_id BETWEEN %s AND %s",(seed,seed+10)).fetchone()["n"] == 0


def test_review_when_automatic_limit_is_exceeded(monkeypatch):
    dump = example()
    local = state(dump)
    dump.devices[0]["name"] = "SWITCH TESTE B"
    monkeypatch.setattr("app.netbox_periodic.MAX_AUTO_MUTATIONS", 0)
    result = analyze(dump,local,ORIGIN)
    assert not result.renames
    assert len(result.pending) == 1
    assert "Limite" in result.pending[0]["reason"]


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável migrado.")
def test_worker_session_lock_and_failure_never_disclose_credentials():
    from app.netbox_periodic import SYNC_LOCK, run_once
    dsn = os.environ["SOUL_DATABASE_URL"]
    def connection():
        return connect(dsn,row_factory=dict_row)
    attempts = []
    def broken_client(**_):
        attempts.append(True)
        raise RuntimeError("token=ficticio-nao-deve-aparecer")
    with connection() as control:
        before = status(control)
        control.execute("SELECT pg_advisory_lock(%s)",(SYNC_LOCK,))
        control.commit()
        try:
            assert run_once(connection,broken_client) is None
            assert attempts == []
        finally:
            control.execute("SELECT pg_advisory_unlock(%s)",(SYNC_LOCK,))
            control.commit()
        try:
            assert run_once(connection,broken_client) is None
            after = status(control)
            assert attempts == [True]
            assert after["last_attempt"] is not None and after["state"]=="error"
            assert after["last_success"] == before["last_success"]
            assert after["pending"] == before["pending"]
            assert "ficticio" not in str(after)
        finally:
            control.execute("""UPDATE noc.netbox_periodic_sync SET state=%s,last_attempt=%s,message=%s
                               WHERE singleton""",(before["state"],before["last_attempt"],before["message"]))
