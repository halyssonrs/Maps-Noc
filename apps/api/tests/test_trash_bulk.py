"""Synthetic tests of the bulk trash preview and safe dependency order."""
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from psycopg import connect
from psycopg.rows import dict_row

from app.deletion import (bulk_order, dependency, bulk_trash_preview, empty_trash,
                          EmptyTrashRequest, require_bulk_admin)


def test_bulk_order_propagates_blockers_and_never_cycles():
    parent=("sites",1); rack=("assets",2); child=("assets",3); protected=("sites",4); cycle=("assets",5)
    nodes={k:{} for k in (parent,rack,child,protected,cycle)}
    deps={parent:[dependency("asset",2,None,None,"rack")],
          rack:[dependency("asset",3,None,None,"device")],
          protected:[dependency("asset",99,None,None,"ativo"),dependency("asset",3,None,None,"child")],
          cycle:[dependency("asset",5,None,None,"cycle")]}
    order,blocked=bulk_order(nodes,deps)
    assert order==[child,rack,parent]
    assert set(blocked)=={protected,cycle}


def test_only_admin_authorized():
    with pytest.raises(HTTPException) as e:
        require_bulk_admin(SimpleNamespace(state=SimpleNamespace(account={"role":"operator"})))
    assert e.value.status_code==403


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB")!="1",reason="Requer banco descartável.")
def test_bulk_trash_purges_archived_children_first_but_preserves_netbox_and_active_dependencies():
    marker=uuid4().hex[:10]
    with connect(os.environ["SOUL_DATABASE_URL"],row_factory=dict_row) as db:
      with db.transaction(force_rollback=True):
        def site(code):
            return db.execute("""INSERT INTO noc.site(code,name,geom) VALUES (%s,%s,ST_SetSRID(ST_MakePoint(-38,-3),4326))
                                 RETURNING id""",(code,code)).fetchone()["id"]
        def asset(code,parent,kind="switch",mount=None):
            return db.execute("""INSERT INTO noc.asset(code,name,kind,site_id,mount_id,slot,slot_count,capacity,geom)
              VALUES (%s,%s,%s,%s,%s,%s,%s,%s,ST_SetSRID(ST_MakePoint(-38,-3),4326)) RETURNING id""",
              (code,code,kind,parent,mount,1 if mount else None,10 if kind=="rack" else None,10 if kind=="rack" else None)).fetchone()["id"]
        s=site(marker+"-pop");rack=asset(marker+"-rack",s,"rack");child=asset(marker+"-child",s,mount=rack)
        db.execute("INSERT INTO noc.port(asset_id,label,kind) VALUES (%s,'eth1','ethernet')",(child,))
        db.execute("UPDATE noc.asset SET deleted_at=now() WHERE id IN (%s,%s)",(rack,child))
        db.execute("UPDATE noc.site SET deleted_at=now() WHERE id=%s",(s,))
        other=site(marker+"-other");active=asset(marker+"-active",other)
        db.execute("UPDATE noc.site SET deleted_at=now() WHERE id=%s",(other,))
        linked=asset(marker+"-netbox",other)
        db.execute("UPDATE noc.asset SET deleted_at=now() WHERE id=%s",(linked,))
        source=db.execute("SELECT id FROM noc.integration_source WHERE code='netbox'").fetchone()["id"]
        db.execute("""INSERT INTO noc.netbox_object(source_id,object_type,object_id,payload,fingerprint,local_kind,local_id)
            VALUES (%s,'device',%s,'{}','test','asset',%s)""",(source,int(marker[:8],16)+8_000_000,linked))
        plan=bulk_trash_preview(db)
        fixture=[(i["entity"],i["id"]) for i in plan["items"] if i["eligible"] and i["code"].startswith(marker)]
        assert fixture==[("assets",child),("assets",rack),("sites",s)]
        assert any(i["id"]==linked and not i["eligible"] and i["entity"]=="assets" for i in plan["items"])
        assert any(i["id"]==other and not i["eligible"] and i["entity"]=="sites" for i in plan["items"])
        req=SimpleNamespace(state=SimpleNamespace(account={"role":"admin","id":None},request_id=uuid4()))
        with pytest.raises(HTTPException):
            empty_trash(EmptyTrashRequest(token="a"*64,confirmation="ESVAZIAR"),req,db)
        assert db.execute("SELECT 1 FROM noc.asset WHERE id=%s",(child,)).fetchone()
        db.execute("SET LOCAL ROLE soul_api")
        result=empty_trash(EmptyTrashRequest(token=plan["token"],confirmation="ESVAZIAR"),req,db)
        assert result["removed"]>=3
        assert db.execute("SELECT 1 FROM noc.asset WHERE id=%s",(child,)).fetchone() is None
        assert db.execute("SELECT 1 FROM noc.asset WHERE id=%s",(rack,)).fetchone() is None
        assert db.execute("SELECT 1 FROM noc.site WHERE id=%s",(s,)).fetchone() is None
        assert db.execute("SELECT 1 FROM noc.asset WHERE id=%s",(active,)).fetchone()
        assert db.execute("SELECT 1 FROM noc.asset WHERE id=%s",(linked,)).fetchone()
        assert db.execute("SELECT 1 FROM noc.site WHERE id=%s",(other,)).fetchone()
