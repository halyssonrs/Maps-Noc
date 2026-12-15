"""Local-only NetBox reimport workflow; all hardware and IDs are synthetic."""
from copy import deepcopy
from pathlib import Path
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from psycopg import connect
from psycopg.rows import dict_row

from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_review import assess, dump_stamp
from app.netbox_sync import apply_preview, fingerprint, load_local, preview_token, save_preview, source_id
from app.netbox_reset import plan_reset, apply_reset, reset_sites
from app.netbox_routes import require_reset_admin
from app.deletion import restore_record


def sample(seed):
    dtype={"id":seed+20,"manufacturer":{"name":f"Fabricante teste {seed}"},"model":"TESTE-SW",
           "u_height":1,"is_full_depth":True}
    a={"id":seed+2,"name":f"Switch teste A {seed}","site":{"id":seed},"role":{"name":"Switch"},
       "device_type":dtype,"rack":{"id":seed+1},"position":2,"face":{"value":"front"}}
    b={**deepcopy(a),"id":seed+3,"name":f"Switch teste B {seed}","position":4}
    return NetBoxDump(sites=[{"id":seed,"name":f"POP teste {seed}","latitude":-3,"longitude":-38}],
        racks=[{"id":seed+1,"name":f"Rack teste {seed}","site":{"id":seed},"u_height":10}],devices=[a,b],device_types=[dtype],
        interfaces=[{"id":seed+4,"device":{"id":seed+2},"name":"ether1","type":{"value":"1000base-t"}},
                    {"id":seed+5,"device":{"id":seed+3},"name":"ether1","type":{"value":"1000base-t"}}],
        ip_addresses=[{"id":seed+6,"address":"192.0.2.10/24","assigned_object":{"object_type":"dcim.interface","interface":{"id":seed+4}}}],
        cables=[{"id":seed+7,"name":"ligação teste","a_terminations":[{"object_type":"dcim.interface","object_id":seed+4}],
                 "b_terminations":[{"object_type":"dcim.interface","object_id":seed+5}]}])


def import_sample(db,dump,seed):
    local=load_local(db);opts=SyncOptions(selected_site_ids={seed})
    plan=build_plan(dump,local,opts)
    review=assess(plan,dump,local,opts)
    assert not review["blocked"],review
    assert plan.counts["conflict"]==0,plan.to_data()
    params={"origin":"reset-fixture","remote_stamp":dump_stamp(dump,fingerprint),"review":review}
    token=preview_token(params,plan);pid=save_preview(db,params,plan,token)
    return apply_preview(db,pid,token,remote_recheck=lambda _:None)


def test_codes_reserved_for_archived_assets():
    dump=sample(100)
    local=LocalState(reserved_codes=["pop-teste-100","rk-rack-teste-100","switch-teste-a-100"])
    plan=build_plan(dump,local,SyncOptions())
    codes=[i.payload["code"] for i in plan.items if i.object_type in {"site","rack","device"}]
    assert not set(codes)&set(local.reserved_codes)


def test_requires_administrator():
    with pytest.raises(HTTPException) as exc:
        require_reset_admin(SimpleNamespace(state=SimpleNamespace(account={"role":"operator"})))
    assert exc.value.status_code==403


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer banco PostgreSQL descartável.")
def test_archive_imported_only_and_reimport_without_code_collision():
    seed=16_000_000+int(uuid4().hex[:5],16)
    dump=sample(seed)
    with connect(os.environ["SOUL_DATABASE_URL"],row_factory=dict_row) as db:
      with db.transaction(force_rollback=True):
        import_sample(db,dump,seed)
        # A second successful import must not erase creation provenance.
        import_sample(db,dump,seed)
        # Exercise the migration's legacy provenance backfill on previously
        # applied records whose last_action has already become "skipped".
        db.execute("UPDATE noc.netbox_object SET import_owned=false WHERE object_id BETWEEN %s AND %s",(seed,seed+20))
        migration=(Path(__file__).resolve().parents[3]/"infra/db/migrations/049_netbox_reset.sql").read_text()
        backfill=migration[migration.index("UPDATE noc.netbox_object"):migration.index("INSERT INTO noc.schema_migration")]
        db.execute(backfill)
        local=load_local(db);sid=local.objects["site",seed][1]
        old_a=local.objects["device",seed+2][1];old_b=local.objects["device",seed+3][1];rack=local.objects["rack",seed+1][1]
        old_code=db.execute("SELECT code FROM noc.asset WHERE id=%s",(old_a,)).fetchone()["code"]
        assert db.execute("SELECT import_owned FROM noc.netbox_object WHERE object_type='device' AND object_id=%s",(seed+2,)).fetchone()["import_owned"]
        # Unlinked manual item in same POP is untouched.
        manual=db.execute("""INSERT INTO noc.asset(code,name,kind,site_id,geom)
            SELECT %s,'Equipamento manual','switch',id,geom FROM noc.site WHERE id=%s RETURNING id""",
            (f"MANUAL-{seed}",sid)).fetchone()["id"]
        # Historical orphan representing a definitively absent local port.
        source=source_id(db)
        db.execute("""INSERT INTO noc.netbox_object(source_id,object_type,object_id,payload,fingerprint,local_kind,local_id)
            VALUES (%s,'interface',%s,%s::jsonb,'test','port',9999999999)""",(source,seed+9,'{"device_netbox_id":'+str(seed+2)+'}'))
        plan=plan_reset(db,[seed])
        assert plan["counts"]["archive"]==3,plan
        assert plan["counts"]["reference"]==2
        assert any(i["netbox_id"]==seed+9 and i["action"]=="unlink" for i in plan["items"])
        with pytest.raises(RuntimeError,match="prévia"):
            apply_reset(db,[seed],"bad-token",None,uuid4())
        db.execute("SET LOCAL ROLE soul_api")
        applied=apply_reset(db,[seed],plan["token"],None,uuid4())
        assert applied["changes"]==plan["changes"]
        assert db.execute("SELECT count(*) AS n FROM noc.asset WHERE id=ANY(%s) AND deleted_at IS NOT NULL",([rack,old_a,old_b],)).fetchone()["n"]==3
        assert db.execute("SELECT deleted_at FROM noc.asset WHERE id=%s",(manual,)).fetchone()["deleted_at"] is None
        assert db.execute("SELECT deleted_at FROM noc.site WHERE id=%s",(sid,)).fetchone()["deleted_at"] is None
        assert db.execute("SELECT review_snapshot FROM noc.netbox_object WHERE object_type='site' AND object_id=%s",(seed,)).fetchone()["review_snapshot"] is None
        assert db.execute("SELECT count(*) AS n FROM noc.netbox_connection WHERE object_id=%s",(seed+7,)).fetchone()["n"]==0
        assert db.execute("SELECT count(*) AS n FROM noc.optical_edge WHERE upstream_port_id IN (SELECT id FROM noc.port WHERE asset_id=%s)",(old_a,)).fetchone()["n"]==0
        assert any(s["id"]==seed for s in reset_sites(db))
        imported=import_sample(db,dump,seed)
        assert imported["counts"]["create"]>=5
        now=load_local(db);new_a=now.objects["device",seed+2][1]
        assert new_a!=old_a and db.execute("SELECT code FROM noc.asset WHERE id=%s",(new_a,)).fetchone()["code"]!=old_code
        assert db.execute("SELECT count(*) AS n FROM noc.asset WHERE site_id=%s AND deleted_at IS NULL",(sid,)).fetchone()["n"]==4
        with pytest.raises(HTTPException) as exc:
            restore_record("assets",old_a,SimpleNamespace(state=SimpleNamespace(account={},request_id=uuid4())),db)
        assert exc.value.status_code==409
        assert "reimportado" in exc.value.detail


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer banco PostgreSQL descartável.")
def test_local_edits_port_and_rack_dependencies_prevent_archive_and_stale_preview():
    seed=18_000_000+int(uuid4().hex[:5],16);dump=sample(seed)
    with connect(os.environ["SOUL_DATABASE_URL"],row_factory=dict_row) as db:
      with db.transaction(force_rollback=True):
        import_sample(db,dump,seed);local=load_local(db)
        aid=local.objects["device",seed+2][1];rack=local.objects["rack",seed+1][1]
        original=plan_reset(db,[seed]); assert original["counts"]["archive"]==3
        db.execute("INSERT INTO noc.port(asset_id,label,kind) VALUES (%s,'MANUAL','ethernet')",(aid,))
        changed=plan_reset(db,[seed])
        assert any(i["local_id"]==aid and i["action"]=="preserve" for i in changed["items"])
        assert any(i["local_id"]==rack and i["action"]=="preserve" for i in changed["items"])
        assert changed["token"]!=original["token"]
        with pytest.raises(RuntimeError,match="prévia"):
            apply_reset(db,[seed],original["token"],None,uuid4())
        assert db.execute("SELECT deleted_at FROM noc.asset WHERE id=%s",(aid,)).fetchone()["deleted_at"] is None
        apply_reset(db,[seed],changed["token"],None,uuid4())
        assert db.execute("SELECT deleted_at FROM noc.asset WHERE id=%s",(aid,)).fetchone()["deleted_at"] is None
        assert db.execute("SELECT deleted_at FROM noc.asset WHERE id=%s",(rack,)).fetchone()["deleted_at"] is None
        assert db.execute("SELECT count(*) AS n FROM noc.port WHERE asset_id=%s AND label='MANUAL'",(aid,)).fetchone()["n"]==1


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer banco PostgreSQL descartável.")
def test_archived_links_are_freed_without_purge_and_cross_scope_is_protected():
    seed=19_000_000+int(uuid4().hex[:5],16);dump=sample(seed)
    with connect(os.environ["SOUL_DATABASE_URL"],row_factory=dict_row) as db:
      with db.transaction(force_rollback=True):
        import_sample(db,dump,seed);local=load_local(db)
        aid=local.objects["device",seed+2][1]
        db.execute("UPDATE noc.asset SET deleted_at=now() WHERE id=%s",(aid,))
        from psycopg.types.json import Jsonb
        link=db.execute("SELECT review_snapshot FROM noc.netbox_object WHERE object_type='connection' AND object_id=%s",(seed+7,)).fetchone()["review_snapshot"]
        db.execute("UPDATE noc.netbox_object SET review_snapshot=%s WHERE object_type='connection' AND object_id=%s",
                   (Jsonb({**link,"sites":[seed,seed+100]}),seed+7))
        blocked=plan_reset(db,[seed])
        assert any(i["local_id"]==aid and i["action"]=="preserve" for i in blocked["items"])
        db.execute("UPDATE noc.netbox_object SET review_snapshot=%s WHERE object_type='connection' AND object_id=%s",(Jsonb(link),seed+7))
        plan=plan_reset(db,[seed])
        assert any(i["local_id"]==aid and i["action"]=="unlink" for i in plan["items"])
        apply_reset(db,[seed],plan["token"],None,uuid4())
        assert db.execute("SELECT deleted_at FROM noc.asset WHERE id=%s",(aid,)).fetchone()["deleted_at"] is not None
        assert ("device",seed+2) not in load_local(db).objects
