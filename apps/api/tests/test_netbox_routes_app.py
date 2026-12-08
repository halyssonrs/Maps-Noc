"""Verifica que o router NetBox está realmente montado no app completo.

Os testes de rota usam o APIRouter isolado; este garante que o mount em
``main.py`` e as dependências da aplicação funcionam juntas.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.db import database
from app.main import app
from app.netbox_client import NetBoxClient
from app.netbox_service import get_netbox_client


class _FakeNetBox(NetBoxClient):
    def __init__(self) -> None:
        self.base_url = "https://netbox.test/api"

    def status(self) -> dict:
        return {"netbox_version": "4.3.4"}

    def sites(self) -> list[dict]:
        return [{"id": 1, "name": "POP fictício", "slug": "pop-ficticio"}]

    def devices(self) -> list[dict]:
        return [{"id": 10, "site": {"id": 1}, "name": "OLT fictício"}]

    def racks(self) -> list[dict]:
        return [{"id": 20, "site": {"id": 1}, "name": "Rack fictício"}]

    def prefixes(self) -> list[dict]:
        return [{"id": 30, "site": {"id": 1}, "cidr": "10.10.0.0/24", "vlan": {"id": 5}}]


class _FakeDB:
    def transaction(self):
        import contextlib

        @contextlib.contextmanager
        def session():
            yield self

        return session()

    def execute(self, sql, params=None):
        class Cursor:
            def fetchone(self):
                return None

            def fetchall(self):
                return []

        return Cursor()


def test_netbox_routes_are_mounted_in_full_app():
    netbox = _FakeNetBox()
    with TestClient(app) as client:
        app.dependency_overrides[get_netbox_client] = lambda: netbox
        app.dependency_overrides[database] = lambda: _FakeDB()
        try:
            status = client.get("/api/v1/netbox/status")
            assert status.status_code == 200
            body = status.json()
            assert body["reachable"] is True
            assert body["version"] == "4.3.4"
            assert body["read_only"] is True

            sites = client.get("/api/v1/netbox/sites")
            assert sites.status_code == 200
            assert sites.json()["items"][0]["name"] == "POP fictício"

            invalid_type = client.get("/api/v1/netbox/objects?object_type=nope")
            assert invalid_type.status_code == 422
        finally:
            app.dependency_overrides.clear()