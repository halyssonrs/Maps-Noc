from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.main import create_rack_link, validate_port_type
from app.schemas import LinkCreate
from app.topology import rack_patch_media


def port(id, asset, kind, site=1, direction="in", internal=False):
    return {"id": id, "asset_id": id, "asset_kind": asset, "kind": kind, "site_id": site,
            "direction": direction, "editor_fiber_id": 1 if internal else None}


class DB:
    def __init__(self, ports, *, occupied=False, catalog=True):
        self.ports = {p["id"]: p for p in ports}
        self.occupied = occupied
        self.catalog = catalog
        self.writes = []

    def execute(self, sql, args=()):
        row = None
        if "JOIN noc.asset" in sql:
            row = self.ports.get(args[0])
        elif "SELECT 1 FROM noc.optical_edge" in sql:
            row = {"hit": 1} if self.occupied else None
        elif "FROM noc.equipment_template" in sql:
            row = {"id": 40} if self.catalog else None
        elif "WITH RECURSIVE" in sql:
            row = {"found": False}
        elif "INSERT INTO noc.optical_edge" in sql:
            self.writes.append(args)
            row = {"id": 80}
        return SimpleNamespace(fetchone=lambda: row)


@pytest.mark.parametrize(("peer", "medium"), [
    ("router", "optical"), ("olt", "optical"), ("dio", "optical"), ("odf", "optical"),
    ("router", "ethernet"), ("olt", "ethernet"),
])
def test_switch_patch_registers_only_compatible_endpoint_types(peer, medium):
    ports = [port(1, "switch", medium), port(2, peer, medium)]
    db = DB(ports)
    model = 40 if medium == "optical" else None
    assert rack_patch_media(*ports) == medium
    assert create_rack_link(LinkCreate(kind="patch", upstream_port_id=1, downstream_port_id=2,
                                     cord_template_id=model), db) == {"id": 80}
    assert db.writes == [(1, 2, "patch", None, "", model)]


@pytest.mark.parametrize(("end", "model", "expected", "flags"), [
    (port(2, "olt", "pon"), 40, 422, {}),
    (port(2, "router", "ethernet"), 40, 422, {}),
    (port(2, "dio", "optical", site=2), 40, 422, {}),
    (port(2, "dio", "optical", internal=True), 40, 422, {}),
    (port(2, "dio", "optical"), None, 422, {}),
    (port(2, "dio", "optical"), 40, 422, {"catalog": False}),
    (port(2, "dio", "optical"), 40, 409, {"occupied": True}),
])
def test_rack_patch_rejects_invalid_or_occupied_ports(end, model, expected, flags):
    db = DB([port(1, "switch", "optical"), end], **flags)
    with pytest.raises(HTTPException) as err:
        create_rack_link(LinkCreate(kind="patch", upstream_port_id=1, downstream_port_id=2,
                                    cord_template_id=model), db)
    assert err.value.status_code == expected
    assert not db.writes


def test_optical_uplinks_can_be_registered_on_switch_and_router_but_not_pon():
    for asset in ("switch", "router"):
        validate_port_type(asset, SimpleNamespace(kind="optical", direction="in"))
        with pytest.raises(HTTPException):
            validate_port_type(asset, SimpleNamespace(kind="pon", direction="out"))
