"""Teste da aplicação controlada de uma prévia com conexão simulada.

Não há PostgreSQL disponível neste ambiente; a fake registra os comandos e
devolve os ids necessários para validar a orquestração, a resolução de vínculos
locais e o bloqueio por token/aplicação dupla.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, cast

from app.netbox_sync import apply_preview
from app.netbox_plan import LocalState, reconcile_stamp


class FakeCursor:
    def __init__(self, row: dict | None = None) -> None:
        self.row = row

    def fetchone(self) -> dict | None:
        return self.row

    def fetchall(self) -> list[dict]:
        return [self.row] if self.row else []


class ApplyDB:
    def __init__(self, preview: dict) -> None:
        self.preview = preview
        self.calls: list[tuple[str, tuple | None]] = []
        self.local_ids = {"site": 100, "device": 200, "interface": 300}

    def execute(self, sql: str, params: tuple | None = None):
        self.calls.append((sql, params))
        if "FOR UPDATE" in sql:
            return FakeCursor(self.preview)
        if "integration_source" in sql:
            return FakeCursor({"id": 1})
        if "INSERT INTO noc.site" in sql:
            return FakeCursor({"id": 100})
        if "INSERT INTO noc.asset" in sql:
            return FakeCursor({"id": 200})
        if "INSERT INTO noc.port" in sql:
            return FakeCursor({"id": 300})
        if "INSERT INTO noc.netbox_ip_address" in sql:
            return FakeCursor({"id": 400})
        if "INSERT INTO noc.netbox_connection" in sql:
            return FakeCursor({"id": 500})
        if "INSERT INTO noc.netbox_object" in sql:
            return FakeCursor({"id": 1})
        if "SELECT local_id FROM noc.netbox_object" in sql:
            object_type = params[1]
            return FakeCursor({"local_id": self.local_ids.get(object_type)})
        if "UPDATE noc.netbox_preview SET applied_at" in sql:
            return FakeCursor(None)
        return FakeCursor(None)

    def transaction(self):
        import contextlib

        @contextlib.contextmanager
        def session():
            yield self

        return session()


def make_preview() -> dict:
    items = [
        {"object_type": "site", "netbox_id": 1, "action": "create", "title": "POP",
         "payload": {"code": "pop-centro", "name": "POP Centro", "longitude": -38.0, "latitude": -3.0}},
        {"object_type": "device", "netbox_id": 10, "action": "create", "title": "OLT",
         "payload": {"code": "OLT-01", "name": "OLT-01", "kind": "olt", "site_netbox_id": 1,
                     "vendor": None, "model": None, "serial_number": None, "ip_address": None,
                     "template_id": None, "longitude": -38.0, "latitude": -3.0}},
        {"object_type": "interface", "netbox_id": 100, "action": "create", "title": "gi0/1",
         "payload": {"device_netbox_id": 10, "label": "gi0/1", "kind": "ethernet"}},
        {"object_type": "ip_address", "netbox_id": 1000, "action": "create", "title": "10.0.0.1/24",
         "payload": {"device_netbox_id": 10, "address": "10.0.0.1/24",
                     "interface_netbox_id": 100, "interface_label": "gi0/1"}},
        {"object_type": "connection", "netbox_id": 300, "action": "create", "title": "Cabo",
         "payload": {"a_interface_netbox_id": 100, "b_interface_netbox_id": 101, "kind": "Fiber"}},
    ]
    return {
        "id": 1,
        "token": "t" * 64,
        "plan": items,
        "parameters": {"reconcile_stamp": reconcile_stamp(LocalState())},
        "created_at": datetime.now(timezone.utc),
        "applied_at": None,
    }


def test_apply_resolves_site_asset_and_ports():
    db = ApplyDB(make_preview())
    result = apply_preview(cast(Any, db), 1, "t" * 64)
    assert result == {"preview_id": 1, "counts": {"create": 5, "update": 0, "skip": 0, "conflict": 0}}

    asset_call = next((sql, params) for sql, params in db.calls if "INSERT INTO noc.asset" in sql)
    assert asset_call[1] is not None and asset_call[1][3] == 100  # site_id resolvido a partir do POP

    ip_call = next((sql, params) for sql, params in db.calls if "INSERT INTO noc.netbox_ip_address" in sql)
    assert ip_call[1] is not None and ip_call[1][3] == 200  # asset_id do equipamento
    assert ip_call[1][4] == 300  # port_id da interface

    connection_call = next((sql, params) for sql, params in db.calls if "INSERT INTO noc.netbox_connection" in sql)
    assert connection_call[1] is not None and connection_call[1][2] == 300 and connection_call[1][3] == 300

    assert any("UPDATE noc.netbox_preview SET applied_at" in sql for sql, _ in db.calls)


def test_apply_rejects_wrong_token_without_changes():
    db = ApplyDB(make_preview())
    try:
        apply_preview(cast(Any, db), 1, "wrong" * 20)
        raise AssertionError("O token deveria ser rejeitado.")
    except PermissionError:
        pass
    assert not any("INSERT INTO noc.site" in sql for sql, _ in db.calls)


def test_apply_accepts_preview_with_json_string_plan():
    preview = make_preview()
    preview["plan"] = json.dumps(preview["plan"])
    db = ApplyDB(preview)
    result = apply_preview(cast(Any, db), 1, "t" * 64)
    assert result["counts"]["create"] == 5