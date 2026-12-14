from datetime import UTC, datetime, timedelta
import os
import ssl
from unittest.mock import Mock
from urllib.error import URLError
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx
import pytest
from psycopg import connect
from psycopg.rows import dict_row

from app import integration_center as center
from app.main import app
from app.netbox_client import NetBoxAuthError, NetBoxClient, NetBoxError
from app.netbox_plan import LocalState, NetBoxDump, SyncOptions, build_plan
from app.netbox_sync import apply_preview, load_local, preview_token, save_preview
from app.security import can_access


@pytest.fixture(autouse=True)
def clear_probe_cooldown(monkeypatch):
    monkeypatch.setattr(center, "_last", {})
    monkeypatch.setattr(center, "_active", set())
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")


def test_routes_require_operator_and_do_not_expose_error(monkeypatch):
    probe = Mock(side_effect=NetBoxAuthError("token-and-url-are-private"))
    monkeypatch.setattr(center, "netbox_probe", probe)
    client = TestClient(app)
    response = client.post("/api/v1/integrations/netbox/test")
    assert response.status_code == 200
    assert response.json()["result"] == "permission"
    assert "token-and-url-are-private" not in response.text
    assert set(response.json()) == {"result", "source", "message", "checked_at"}
    assert client.post("/api/v1/integrations/netbox/test").status_code == 429
    assert probe.call_count == 1
    assert can_access("operator", "POST", "/api/v1/integrations/netbox/test")
    assert can_access("operator", "GET", "/api/v1/integrations/unconfirmed-equipment")
    assert not can_access("viewer", "POST", "/api/v1/integrations/netbox/test")
    assert not can_access("viewer", "GET", "/api/v1/integrations/unconfirmed-equipment")


def test_zabbix_requires_opt_in_and_scopes_reads(monkeypatch):
    client = TestClient(app)
    monkeypatch.delenv("SOUL_ZABBIX_MODE", raising=False)
    monkeypatch.delenv("SOUL_ZABBIX_UI_PROBE", raising=False)
    monkeypatch.setenv("ZABBIX_URL", "https://zabbix.example.test")
    monkeypatch.setenv("ZABBIX_GROUP_IDS", "7")
    mock = Mock()
    mock.call.side_effect = [[{"groupid": "7"}], [{"hostid": "5"}], []]
    build = Mock(return_value=mock)
    monkeypatch.setattr(center.ZabbixClient, "from_env", build)
    assert client.post("/api/v1/integrations/zabbix/test").json()["result"] == "disabled"
    build.assert_not_called()
    center._last.clear()
    monkeypatch.setenv("SOUL_ZABBIX_UI_PROBE", "true")
    assert client.post("/api/v1/integrations/zabbix/test").json()["result"] == "ok"
    assert [c.args for c in mock.call.call_args_list] == [
        ("hostgroup.get", {"groupids": ["7"], "output": ["groupid"]}),
        ("host.get", {"groupids": ["7"], "output": ["hostid"], "limit": 1}),
        ("item.get", {"hostids": ["5"], "output": ["itemid"], "limit": 1}),
    ]


def test_radius_sample_does_not_return_subscriber_or_nas(monkeypatch):
    now = datetime.now(UTC)
    record = {"started": now - timedelta(minutes=1), "updated": now, "stopped": None,
              "id": "SIM-123", "username": "nome-ficticio", "nas": "nas-ficticio", "seconds": 60}
    source = Mock(return_value=[record])
    monkeypatch.setenv("SOUL_RADIUS_SOURCE", "rest")
    monkeypatch.setitem(center.SOURCES, "rest", source)
    response = TestClient(app).post("/api/v1/integrations/radius/test")
    assert response.json()["result"] == "ok"
    assert source.call_args.args[1] == 1
    assert not source.call_args.args[0].active
    assert "ficticio" not in response.text and "SIM-123" not in response.text
    tls_failure = URLError(ssl.SSLCertVerificationError("detalhe-privado"))
    assert center.failure_category(tls_failure) == "tls"


def test_netbox_probe_keeps_read_only_permissions_typed(monkeypatch):
    calls = []
    native = httpx.Client

    def handle(request):
        calls.append(request)
        return httpx.Response(403, json={"private": "token-ficticio"})

    monkeypatch.setenv("NETBOX_URL", "https://netbox.example.test")
    monkeypatch.setenv("NETBOX_TOKEN", "ficticio")
    monkeypatch.delenv("NETBOX_TOKEN_FILE", raising=False)
    monkeypatch.setattr(httpx, "Client", lambda **kw: native(transport=httpx.MockTransport(handle), **kw))
    result = TestClient(app).post("/api/v1/integrations/netbox/test").json()
    assert result["result"] == "permission" and "token-ficticio" not in str(result)
    assert len(calls) == 1 and calls[0].method == "GET"
    assert calls[0].url.params["limit"] == "1"


def test_netbox_never_forwards_auth_to_external_pagination(monkeypatch):
    calls = []
    native = httpx.Client

    def handle(request):
        calls.append(request)
        return httpx.Response(200, json={"results": [], "next": "https://other.example.test/api/dcim/sites/"})

    monkeypatch.setattr(httpx, "Client", lambda **kw: native(transport=httpx.MockTransport(handle), **kw))
    with NetBoxClient("https://netbox.example.test", token="ficticio") as client:
        with pytest.raises(NetBoxError, match="paginação"):
            client.sites()
    assert len(calls) == 1


def scenario(tag, *, existing_site=91, existing_asset=92, existing_port=93):
    site = {"id": 1, "name": f"POP-TEST-{tag}", "longitude": -38.1, "latitude": -3.4}
    device = {"id": 2, "name": f"OLT-FICTICIA-{tag}", "serial": f"SIM-{tag}", "site": {"id": 1},
              "device_type": {"manufacturer": {"name": "X"}, "model": "Y"}}
    interface = {"id": 3, "name": "GE 0/1", "device": {"id": 2}, "type": {"label": "10GBASE-T"}}
    dump = NetBoxDump(sites=[site], devices=[device], interfaces=[interface])
    local = LocalState(sites=[{**site, "id": existing_site, "code": site["name"]}],
                       assets=[{"id": existing_asset, "code": device["name"], "name": device["name"],
                                "site_id": existing_site, "kind": "olt", "vendor": "X", "model": "Y",
                                "serial_number": device["serial"].lower()}],
                       ports=[{"id": existing_port, "asset_id": existing_asset, "kind": "ethernet", "label": "ge 0/1"}])
    return dump, local


def test_ambiguous_device_and_port_are_never_created_as_duplicates():
    dump, local = scenario("DEMO")
    items = {i.object_type: i for i in build_plan(dump, local, SyncOptions()).items}
    assert (items["device"].action, items["device"].local_id) == ("skip", 92)
    assert (items["interface"].action, items["interface"].local_id) == ("skip", 93)
    dump.interfaces[0]["name"] = "GigabitEthernet0/1"
    items = {i.object_type: i for i in build_plan(dump, local, SyncOptions()).items}
    assert items["interface"].action == "conflict"
    local.assets[0]["serial_number"] = "OUTRA-UNIDADE"
    items = {i.object_type: i for i in build_plan(dump, local, SyncOptions()).items}
    assert items["device"].action == "conflict" and items["interface"].action == "skip"


def test_remote_candidates_for_same_local_asset_both_conflict():
    dump, local = scenario("DEMO")
    other = {**dump.devices[0], "id": 99, "name": "OUTRA-OLT"}
    dump.devices.append(other)
    plan = build_plan(dump, local, SyncOptions())
    assert [i.action for i in plan.items if i.object_type == "device"] == ["conflict", "conflict"]


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco de teste descartável necessário.")
def test_real_db_operator_role_preserves_ids_and_rejects_new_local_state():
    tag = uuid4().hex[:9]
    dump, _ = scenario(tag)
    remote = int(uuid4().hex[:7], 16)
    dump.sites[0]["id"] = remote
    dump.devices[0].update(id=remote, site={"id": remote})
    dump.interfaces[0].update(id=remote, device={"id": remote})
    with connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as db, db.transaction(force_rollback=True):
        db.execute("SET LOCAL ROLE soul_api")
        pop = db.execute("INSERT INTO noc.site (code, name, geom) VALUES (%s,%s,ST_SetSRID(ST_MakePoint(-38.1,-3.4),4326)) RETURNING id",
                         (dump.sites[0]["name"], dump.sites[0]["name"])).fetchone()["id"]
        name = dump.devices[0]["name"]
        asset = db.execute("""INSERT INTO noc.asset (code, name, kind, site_id, vendor, model, serial_number, geom)
                              VALUES (%s,%s,'olt',%s,'X','Y',%s,ST_SetSRID(ST_MakePoint(-38.1,-3.4),4326)) RETURNING id""",
                           (name, name, pop, dump.devices[0]["serial"])).fetchone()["id"]
        port = db.execute("INSERT INTO noc.port (asset_id,label,kind) VALUES (%s,'GE 0/1','ethernet') RETURNING id",
                          (asset,)).fetchone()["id"]

        def save():
            plan = build_plan(dump, load_local(db), SyncOptions())
            token = preview_token({}, plan)
            return save_preview(db, {}, plan, token), token

        preview, token = save()
        db.execute("UPDATE noc.asset SET name = %s WHERE id = %s", (f"{name}-EDITADA", asset))
        with pytest.raises(RuntimeError, match="mudou depois da prévia"), db.transaction():
            apply_preview(db, preview, token)

        preview, token = save()
        assert apply_preview(db, preview, token)["counts"] == {"create": 0, "skip": 3, "update": 0, "conflict": 0}
        state = load_local(db)
        assert state.objects["site", remote] == ("site", pop)
        assert state.objects["device", remote] == ("asset", asset)
        assert state.objects["interface", remote] == ("port", port)
        assert build_plan(dump, state, SyncOptions()).counts["create"] == 0

        other_pop = db.execute("""INSERT INTO noc.site (code,name,geom)
                                  VALUES (%s,%s,ST_SetSRID(ST_MakePoint(-38.1,-3.4),4326)) RETURNING id""",
                               (f"ALT-{tag}", f"ALT-{tag}")).fetchone()["id"]
        db.execute("UPDATE noc.asset SET site_id = %s WHERE id = %s", (other_pop, asset))
        preview, token = save()
        assert apply_preview(db, preview, token)["counts"]["conflict"] == 1
        preserved = load_local(db)
        assert preserved.objects["device", remote] == ("asset", asset)
        assert preserved.objects["interface", remote] == ("port", port)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco de teste descartável necessário.")
def test_mapping_api_returns_no_secrets_and_supports_cursor():
    response = TestClient(app).get("/api/v1/integrations/unconfirmed-equipment", params={"limit": 1})
    assert response.status_code == 200
    page = response.json()
    assert len(page["items"]) == 1 and page["next"] == page["items"][0]["id"]
    assert set(page["items"][0]) == {"id", "code", "name", "kind", "site_code",
                                      "zabbix_links", "netbox_links", "zabbix_visible"}
    other = TestClient(app).get("/api/v1/integrations/unconfirmed-equipment", params={"limit": 1, "after": page["next"]})
    assert other.json()["items"][0]["id"] > page["next"]
