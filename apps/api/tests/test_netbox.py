"""Testes da integração NetBox com dados fictícios e servidor HTTP local."""

from __future__ import annotations

import json
import ssl
import subprocess
import sys
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, "/home/halysson/Maps-Noc/apps/api")

from app.main import app  # noqa: E402
from app.netbox_client import (  # noqa: E402
    NetBoxAuthError,
    NetBoxClient,
    NetBoxError,
    NetBoxNotFoundError,
)
from app.db import database  # noqa: E402
from app.netbox_collector import fetch_dump  # noqa: E402
from app.netbox_plan import (  # noqa: E402
    LocalState,
    NetBoxDump,
    SyncOptions,
    build_plan,
)
from app.netbox_service import get_netbox_client  # noqa: E402


class FakeServer:
    def __init__(self) -> None:
        self.calls: list[tuple[str, str, dict[str, str]]] = []
        self._payloads: dict[str, list[dict[str, Any]]] = {}
        self._token = "test-netbox-token"
        self._authorize = True
        self._server: ThreadingHTTPServer | None = None
        self._thread: threading.Thread | None = None

    def set_payloads(self, payloads: dict[str, list[dict[str, Any]]]) -> None:
        self._payloads = payloads

    def set_token(self, token: str) -> None:
        self._token = token

    def set_authorize(self, enabled: bool) -> None:
        self._authorize = enabled

    def start(self) -> "FakeServer":
        payloads = self._payloads
        token = self._token
        authorize = self._authorize
        server = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                parsed = urlparse(self.path)
                server.calls.append((self.command, parsed.path, dict(self.headers)))
                if authorize and self.headers.get("Authorization") != f"Token {token}":
                    self._send(401, {"detail": "Invalid token"})
                    return
                pages = payloads.get(parsed.path)
                if pages is None:
                    self._send(404, {"detail": "Not found"})
                    return
                page = 2 if "page=2" in parsed.query else 1
                if page > len(pages):
                    self._send(404, {"detail": "Not found"})
                    return
                body = dict(pages[page - 1])
                if page < len(pages):
                    body["next"] = f"http://127.0.0.1:{server._port()}{parsed.path}?page={page + 1}"
                else:
                    body["next"] = None
                self._send(200, body)

            def _send(self, code: int, data: dict[str, Any]) -> None:
                raw = json.dumps(data).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *args: Any) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        return self

    def _port(self) -> int:
        assert self._server is not None
        return self._server.server_port

    def url(self) -> str:
        return f"http://127.0.0.1:{self._port()}"

    def stop(self) -> None:
        if self._server is not None:
            self._server.shutdown()
        if self._thread is not None:
            self._thread.join(timeout=2)


@contextmanager
def fake_netbox(payloads: dict[str, list[dict[str, Any]]], *, token: str = "test-netbox-token", authorize: bool = True):
    server = FakeServer()
    server.set_payloads(payloads)
    server.set_token(token)
    server.set_authorize(authorize)
    server.start()
    try:
        yield server
    finally:
        server.stop()


def page(*results: dict[str, Any]) -> dict[str, Any]:
    return {"results": list(results)}


def netbox_payloads_data() -> dict[str, list[dict[str, Any]]]:
    return {
        "/api/status/": [page({"netbox_version": "4.3.4"})],
        "/api/dcim/sites/": [
            page({"id": 1, "name": "POP Centro", "slug": "pop-centro", "latitude": -3.7319, "longitude": -38.5267}),
            page({"id": 2, "name": "POP Sem Coordenadas", "slug": "pop-sem-coords"}),
        ],
        "/api/dcim/locations/": [page({"id": 11, "name": "Razão 1", "site": {"id": 1}})],
        "/api/dcim/racks/": [
            page({"id": 20, "name": "Rack OLT", "site": {"id": 1}, "u_height": 42}),
            page({"id": 21, "name": "Rack Sem Altura", "site": {"id": 1}, "u_height": 0}),
        ],
        "/api/dcim/manufacturers/": [page({"id": 1, "name": "Huawei"})],
        "/api/dcim/device-types/": [
            page({"id": 100, "model": "S5720", "manufacturer": {"id": 1, "name": "Huawei"}}),
            page({"id": 101, "model": "Desconhecido", "manufacturer": {"id": 1, "name": "Huawei"}}),
        ],
        "/api/dcim/devices/": [
            page(
                {"id": 10, "name": "OLT-POP-01", "serial": "FLTST01", "site": {"id": 1},
                 "device_type": {"id": 100, "model": "S5720", "manufacturer": {"id": 1, "name": "Huawei"}},
                 "device_role": {"name": "olt"},
                 "primary_ip": {"address": "10.10.0.1/24"}},
                {"id": 11, "name": "DIO-01", "serial": "", "site": {"id": 1},
                 "device_type": {"id": 100, "model": "S5720"}, "device_role": {"name": "dio"}},
                {"id": 12, "name": "ONU-01", "serial": "", "site": {"id": 1},
                 "device_type": {"id": 100, "model": "S5720"}, "device_role": {"name": "ont"}},
                {"id": 13, "name": "Switch-01", "serial": "", "site": {"id": 1},
                 "device_type": {"id": 100, "model": "S5720"}, "device_role": {"name": "switch"}},
                {"id": 14, "name": "Desconhecido", "serial": "", "site": {"id": 1},
                 "device_type": {"id": 101, "model": "Desconhecido"}, "device_role": {"name": "unknown"}},
            )
        ],
        "/api/dcim/interfaces/": [
            page(
                {"id": 100, "name": "agi0/1/1", "device": {"id": 10, "name": "OLT-POP-01", "site": {"id": 1}},
                 "type": {"label": "1000BASE-LX"}},
                {"id": 101, "name": "eth0/1", "device": {"id": 10, "name": "OLT-POP-01", "site": {"id": 1}},
                 "type": {"label": "1000BASE-T"}},
                {"id": 102, "name": "port-1", "device": {"id": 11, "name": "DIO-01", "site": {"id": 1}},
                 "type": {"label": "1000BASE-LX"}},
            )
        ],
        "/api/ipam/ip-addresses/": [
            page({"id": 1000, "address": "10.10.0.10/24",
                  "assigned_object": {"object_type": "dcim.interface", "interface": {"id": 100}}})
        ],
        "/api/ipam/prefixes/": [
            page({"id": 200, "prefix": "10.10.0.0/24", "site": {"id": 1}, "version": 4,
                  "scope": "global", "vlan": {"id": 10}})
        ],
        "/api/ipam/vlans/": [page({"id": 10, "vid": 10, "name": "FTTH", "scope": "global"})],
        "/api/dcim/cables/": [
            page({"id": 300, "name": "Cabo FIBRA 01", "type": {"label": "Fiber"},
                  "a_interface": {"id": 100}, "b_interface": {"id": 102}})
        ],
    }


@pytest.fixture()
def netbox_payloads() -> dict[str, list[dict[str, Any]]]:
    return netbox_payloads_data()


@pytest.mark.parametrize("api_suffix", ["", "/api/"])
def test_fetcher_read_only_and_paginates(netbox_payloads, api_suffix):
    with fake_netbox(netbox_payloads) as fake:
        client = NetBoxClient(fake.url() + api_suffix, token="test-netbox-token")
        try:
            dump = fetch_dump(client, {1})
        finally:
            client.close()

    assert all(method == "GET" for method, _, _ in fake.calls)
    assert {"GET"} == {method for method, _, _ in fake.calls}
    assert [site["id"] for site in dump.sites] == [1]
    assert [device["id"] for device in dump.devices] == [10, 11, 12, 13, 14]
    paths = [path for _, path, _ in fake.calls]
    assert paths.count("/api/dcim/sites/") == 2
    assert "/api/dcim/locations/" in paths
    assert "/api/ipam/ip-addresses/" in paths
    assert "/api/dcim/devices/" in paths
    # O token é enviado apenas no cabeçalho de autorização.
    assert all(headers.get("Authorization") == "Token test-netbox-token" for _, _, headers in fake.calls)


def test_fetcher_rejects_write_methods_and_requires_token(monkeypatch):
    monkeypatch.delenv("NETBOX_TOKEN_FILE", raising=False)
    monkeypatch.delenv("NETBOX_TOKEN", raising=False)
    with pytest.raises(ValueError, match="token"):
        NetBoxClient("http://127.0.0.1:1")
    for name in ("post", "put", "patch", "delete"):
        assert not hasattr(NetBoxClient, name)


def test_fetcher_maps_auth_and_not_found(netbox_payloads):
    with fake_netbox(netbox_payloads) as fake:
        client = NetBoxClient(fake.url(), token="wrong-token")
        with pytest.raises(NetBoxAuthError):
            client.sites()

    with fake_netbox(netbox_payloads) as fake:
        client = NetBoxClient(fake.url(), token="test-netbox-token")
        with pytest.raises(NetBoxNotFoundError):
            client.paginate("/api/dcim/inexistente/")


def test_fetcher_reports_server_errors():
    # Resposta 500 é traduzida para NetBoxError sem expor o token.
    class ErrorHandler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            body = b"boom"
            self.send_response(500)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args: Any) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), ErrorHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        client = NetBoxClient(f"http://127.0.0.1:{server.server_port}", token="test-netbox-token")
        with pytest.raises(NetBoxError) as captured:
            client.racks()
        assert "500" in str(captured.value)
        assert "test-netbox-token" not in str(captured.value)
    finally:
        server.shutdown()
        thread.join(timeout=2)


def test_client_normalizes_api_suffix():
    client = NetBoxClient("https://netbox.test/api/", token="test-netbox-token")
    try:
        assert client.base_url == "https://netbox.test/api"
        assert client.host == "https://netbox.test"
    finally:
        client.close()


def test_tls_enforces_certificate_and_accepts_ca_bundle(tmp_path: Path):
    cert = tmp_path / "cert.pem"
    key = tmp_path / "key.pem"
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
         "-keyout", str(key), "-out", str(cert), "-subj", "/CN=localhost",
         "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost"],
        check=True, capture_output=True,
    )
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            body = json.dumps({"netbox_version": "4.3.4"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args: Any) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = f"https://127.0.0.1:{server.server_port}"
        with pytest.raises(NetBoxError, match="Certificado HTTPS"):
            NetBoxClient(base, token="test-netbox-token").status()
        client = NetBoxClient(base, token="test-netbox-token",
                             verify=ssl.create_default_context(cafile=str(cert)))
        assert client.status()["netbox_version"] == "4.3.4"
    finally:
        server.shutdown()
        thread.join(timeout=2)


def test_plan_classifies_ftth_objects_without_duplicates(netbox_payloads):
    with fake_netbox(netbox_payloads) as fake:
        dump = fetch_dump(NetBoxClient(fake.url(), token="test-netbox-token"), {1, 2})
    plan = build_plan(dump, LocalState(), SyncOptions(selected_site_ids={1, 2}))
    by_key = {(item.object_type, item.netbox_id): item for item in plan.items}

    assert by_key[("site", 1)].action == "create"
    assert by_key[("site", 2)].action == "conflict"
    assert by_key[("site", 2)].conflicts == ["sem_coordenadas"]
    assert by_key[("rack", 20)].action == "create"
    assert by_key[("rack", 21)].action == "conflict"
    assert "sem_altura" in by_key[("rack", 21)].conflicts
    assert by_key[("device", 10)].action == "create"
    assert by_key[("device", 11)].payload["kind"] == "odf"
    assert by_key[("device", 12)].payload["kind"] == "ont"
    assert by_key[("device", 13)].payload["kind"] == "switch"
    assert by_key[("device", 14)].action == "create"
    assert by_key[("device", 14)].payload["kind"] == "equipment"
    assert by_key[("interface", 100)].action == "create"
    assert by_key[("interface", 100)].payload["kind"] == "optical"
    assert by_key[("interface", 101)].payload["kind"] == "ethernet"
    assert by_key[("ip_address", 1000)].action == "create"
    assert by_key[("ip_address", 1000)].payload["interface_netbox_id"] == 100
    assert by_key[("prefix", 200)].action == "create"
    assert by_key[("vlan", 10)].action == "create"
    assert by_key[("connection", 300)].action == "create"
    assert plan.counts["create"] == 18
    assert plan.counts["conflict"] == 2


def test_plan_second_pass_has_no_creates(netbox_payloads):
    with fake_netbox(netbox_payloads) as fake:
        dump = fetch_dump(NetBoxClient(fake.url(), token="test-netbox-token"), {1, 2})
    first = build_plan(dump, LocalState(), SyncOptions(selected_site_ids={1, 2}))
    local = LocalState()
    # Simula o estado depois de aplicar a prévia: cada objeto criado passa a estar mapeado.
    local.objects = {
        (item.object_type, item.netbox_id): (item.object_type, 900000 + index)
        for index, item in enumerate(first.items) if item.action == "create"
    }
    for item in first.items:
        if item.action != "create":
            continue
        payload = item.payload
        local_id = local.objects[(item.object_type, item.netbox_id)][1]
        if item.object_type == "site":
            local.sites.append({**payload, "id": local_id})
        elif item.object_type == "device":
            template_id = payload.get("template_id") or (
                local.objects["device_type", payload["template_netbox_id"]][1]
                if payload.get("template_netbox_id") else None)
            local.assets.append({**payload, "template_id": template_id, "id": local_id,
                                 "site_id": local.objects["site", payload["site_netbox_id"]][1]})
        elif item.object_type == "device_type" and payload.get("catalog_kind"):
            local.objects["device_type", item.netbox_id] = ("equipment_template", local_id)
            local.templates.append({"id": local_id, "kind": payload["catalog_kind"], "vendor": payload["manufacturer"],
                                    "model": payload["model"], "name": payload["catalog_name"]})
        elif item.object_type == "interface":
            local.ports.append({**payload, "id": local_id,
                                "asset_id": local.objects["device", payload["device_netbox_id"]][1]})
    rack_id = local.objects["rack", 20][1]
    local.objects["rack", 20] = ("asset", rack_id)
    local.assets.append({"id": rack_id, "code": "rk-pop", "kind": "rack",
                         "site_id": local.objects["site", 1][1], "slot_count": next(r["u_height"] for r in dump.racks if r["id"] == 20)})
    local.rack_layouts[rack_id] = {"start_unit": 1, "descending": False}
    second = build_plan(dump, local, SyncOptions(selected_site_ids={1, 2}))
    assert second.counts["create"] == 0
    assert second.counts["skip"] == 18
    assert second.counts["conflict"] == 2


def test_plan_reuses_existing_site_device_and_port(netbox_payloads):
    with fake_netbox(netbox_payloads) as fake:
        dump = fetch_dump(NetBoxClient(fake.url(), token="test-netbox-token"), {1})
    local = LocalState(
        sites=[{"id": 777, "code": "pop-centro", "name": "POP Centro"}],
        assets=[
            {"id": 555, "code": "OLT-POP-01", "kind": "olt", "site_id": 777,
             "vendor": "Huawei", "model": "S5720", "serial_number": "FLTST01",
             "ip_address": None, "template_id": None},
        ],
        ports=[{"id": 888, "asset_id": 555, "label": "agi0/1/1"}],
        templates=[{"id": 42, "kind": "olt", "vendor": "Huawei", "model": "S5720"}],
    )
    plan = build_plan(dump, local, SyncOptions(selected_site_ids={1}))
    by_key = {(item.object_type, item.netbox_id): item for item in plan.items}

    site = by_key[("site", 1)]
    assert site.action == "skip" and site.local_id == 777
    device = by_key[("device", 10)]
    assert device.action in ("update", "skip") and device.local_id == 555
    assert "ip_address" in device.fields and "template_id" in device.fields
    interface = by_key[("interface", 100)]
    assert interface.action == "skip" and interface.local_id == 888
    # Os demais equipamentos ainda são criados; nada é duplicado.
    assert by_key[("device", 11)].action == "create"
    assert by_key[("device", 12)].action == "create"
    assert by_key[("device", 13)].action == "create"


def test_route_status_surfaces_source_failure_without_leaking_token(monkeypatch):
    class FailingClient:
        host = "https://netbox.example"

        def status(self):
            raise NetBoxError("Certificado HTTPS inválido ou não confiável.")

        def close(self):
            pass

    app.dependency_overrides[get_netbox_client] = lambda: FailingClient()
    try:
        with TestClient(app) as client:
            response = client.get("/api/v1/netbox/status")
    finally:
        app.dependency_overrides.clear()
    assert response.status_code == 200
    body = response.json()
    assert body["reachable"] is False
    assert "Certificado HTTPS" in body["error"]
    assert "test-netbox-token" not in response.text


class FakeResult:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows

    def fetchone(self) -> dict[str, Any] | None:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[dict[str, Any]]:
        return list(self._rows)


class FakeDB:
    """Banco mínimo para testar o roteamento sem Postgres em execução."""

    def __init__(self, preview_row: dict[str, Any] | None = None) -> None:
        self.preview_row = preview_row

    def execute(self, sql: str, params: Any = None) -> FakeResult:
        if "integration_source" in sql:
            return FakeResult([{"id": 1}])
        if "INSERT INTO noc.netbox_preview" in sql:
            return FakeResult([{"id": 1}])
        if "FROM noc.netbox_preview" in sql:
            return FakeResult([self.preview_row] if self.preview_row else [])
        if "FROM noc.netbox_object" in sql:
            return FakeResult([])
        if "SELECT count(*)" in sql:
            return FakeResult([{"total": 0}])
        if "FROM noc.site" in sql:
            return FakeResult([])
        if "FROM noc.asset" in sql:
            return FakeResult([])
        if "FROM noc.port" in sql:
            return FakeResult([])
        if "FROM noc.equipment_template" in sql:
            return FakeResult([])
        if "zabbix_host" in sql:
            return FakeResult([])
        return FakeResult([])

    def transaction(self):
        import contextlib

        @contextlib.contextmanager
        def session():
            yield self

        return session()


class EmptyClient:
    host = "https://netbox.example"
    base_url = host + "/api"

    def __getattr__(self, name: str):
        if name in ("sites", "locations", "racks", "manufacturers", "device_types", "devices",
                    "interfaces", "ip_addresses", "prefixes", "vlans", "cables"):
            return lambda: []
        raise AssertionError(f"Método inesperado: {name}")

    def close(self):
        pass


def test_route_preview_and_validation(monkeypatch):
    app.dependency_overrides[get_netbox_client] = lambda: EmptyClient()
    app.dependency_overrides[database] = lambda: FakeDB()
    try:
        with TestClient(app) as client:
            created = client.post("/api/v1/netbox/preview", json={"site_ids": [1, 1, 0]})
            assert created.status_code == 201, created.text
            body = created.json()
            assert body["preview_id"] == 1
            assert body["total"] == 0
            assert body["counts"]["create"] == 0
            assert len(body["token"]) == 64
            assert client.get("/api/v1/netbox/previews/999").status_code == 404
            assert client.get("/api/v1/netbox/objects?object_type=nao_existe").status_code == 422
            assert client.post("/api/v1/netbox/preview", json={"site_ids": ["abc"]}).status_code == 422
    finally:
        app.dependency_overrides.clear()


def test_route_apply_requires_matching_token():
    import app.netbox_routes as routes

    original = routes.apply_preview

    def apply_error(db, preview_id, token, **kwargs):
        raise PermissionError("Token de confirmação diferente da prévia.")

    routes.apply_preview = apply_error
    app.dependency_overrides[get_netbox_client] = lambda: EmptyClient()
    app.dependency_overrides[database] = lambda: FakeDB()
    try:
        with TestClient(app) as client:
            response = client.post("/api/v1/netbox/previews/1/apply", json={"token": "x" * 64})
            assert response.status_code == 400
    finally:
        routes.apply_preview = original
        app.dependency_overrides.clear()

def test_netbox_registers_generic_equipment_and_unambiguous_catalog():
    dtype = {"id": 4, "model": "Modular 48V", "manufacturer": {"name": "Fictício"}}
    dump = NetBoxDump(
        sites=[{"id": 1, "name": "POP Teste", "latitude": -4, "longitude": -37}],
        device_types=[dtype],
        devices=[{"id": 2, "site": {"id": 1}, "name": "Fonte da OLT", "device_type": dtype}],
        interfaces=[{"id": 3, "device": {"id": 2}, "name": "eth1", "type": {"value": "1000base-t"}}],
    )
    items = {(i.object_type, i.netbox_id): i for i in build_plan(dump, LocalState(), SyncOptions()).items}
    assert items["device", 2].payload["kind"] == "equipment"
    assert items["device", 2].payload["template_netbox_id"] == 4
    assert items["device_type", 4].payload["ports"] == [
        {"label": "eth1", "kind": "ethernet", "direction": "out"},
    ]
    existing = LocalState(templates=[{"id": 20, "kind": "equipment", "vendor": "Fictício", "model": "Modular 48V"}])
    items = {(i.object_type, i.netbox_id): i for i in build_plan(dump, existing, SyncOptions()).items}
    assert items["device_type", 4].payload["local_template_id"] == 20
    assert items["device_type", 4].payload["ports"] == []
    assert items["device", 2].payload["template_id"] == 20


def test_netbox_accepts_documented_server_optical_lan_and_copper_panel_interfaces():
    site={"id":1,"name":"POP fictício","latitude":-4,"longitude":-37}
    models=[
        (10, "Servidor fictício", "Servidor", "10gbase-x-sfpp", "optical", "SFP1"),
        (20, "ONU fictícia", "ONU", "1000base-t", "ethernet", "LAN1"),
        (30, "Patch Panel fictício", "Patch Panel", "1000base-t", "ethernet", "RJ45-1"),
    ]
    devices=[];types=[];interfaces=[]
    for id,model,role,typ,kind,label in models:
        dtype={"id":id+1,"model":model,"manufacturer":{"name":"Fabricante fictício"}}
        types.append(dtype)
        devices.append({"id":id,"name":model,"site":{"id":1},"role":{"name":role},"device_type":dtype})
        interfaces.append({"id":id+2,"device":{"id":id},"name":label,"type":{"value":typ}})
    dump=NetBoxDump(sites=[site],device_types=types,devices=devices,interfaces=interfaces)
    items={(i.object_type,i.netbox_id):i for i in build_plan(dump,LocalState(),SyncOptions()).items}
    for id,model,role,typ,kind,label in models:
        item=items["interface",id+2]
        assert item.action=="create",item.detail
        assert item.payload["kind"]==kind
        assert items["device_type",id+1].payload["ports"]==[{"label":label,"kind":kind,"direction":"out"}]
