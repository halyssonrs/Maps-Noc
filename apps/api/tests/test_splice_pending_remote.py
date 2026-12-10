from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app import splice_editor as editor


class DB:
    def __init__(self, eligible=True):
        self.eligible = eligible
        self.calls = []

    def execute(self, sql, params):
        self.calls.append((sql, params))
        if 'SELECT 1 FROM noc.asset' in sql:
            row = {'eligible': True} if self.eligible else None
        elif 'INSERT INTO noc.port' in sql:
            row = {'id': 90}
        else:
            raise AssertionError(sql)
        return SimpleNamespace(fetchone=lambda: row)


@pytest.mark.parametrize(('incoming', 'direction'), [(True, 'out'), (False, 'in')])
def test_virtual_pending_end_uses_declared_passive_asset_and_fiber(incoming, direction):
    db = DB()
    end = editor.FiberEnd(kind='fiber', fiber_id=20, remote_pending=True)
    assert editor.pending_remote_port(db, 1, end, 2, incoming) == 90
    assert db.calls[0][1] == (2, 1, 1)
    assert "kind IN ('cto', 'splice', 'dio', 'odf')" in db.calls[0][0]
    assert db.calls[1][1] == (2, f'Fibra 20 · {direction}', direction, 20)


@pytest.mark.parametrize('asset_id', [None, 2])
def test_pending_end_cannot_invent_an_equipment_or_active_port(asset_id):
    db = DB(eligible=False)
    with pytest.raises(HTTPException) as error:
        editor.pending_remote_port(db, 1, editor.FiberEnd(kind='fiber', fiber_id=20, remote_pending=True), asset_id, True)
    assert error.value.status_code == 422
    assert not any('INSERT' in sql for sql, _ in db.calls)


def test_explicit_port_and_pending_are_mutually_exclusive():
    with pytest.raises(ValidationError):
        editor.FiberEnd(kind='fiber', fiber_id=20, remote_pending=True, remote_port_id=3)


def test_fiber_terminal_with_pending_remote_preserves_local_and_remote_ids(monkeypatch):
    db = DB()
    monkeypatch.setattr(editor, 'fiber_record', lambda db, end: {
        'edge_id': None, 'origin_asset_id': 2, 'destination_asset_id': 1, 'cable_id': 8})
    monkeypatch.setattr(editor, 'pending_remote_port', lambda db, box, end, asset, incoming: 91)
    monkeypatch.setattr(editor, 'read_port', lambda db, id: {'id': id, 'kind': 'optical',
        'asset_id': 2, 'mount_id': None, 'editor_fiber_id': 20})
    calls = []
    monkeypatch.setattr(editor, 'insert_link', lambda db, up, down, **kw: calls.append((up, down, kw)) or 10)
    assert editor.fiber_terminal(db, 1, editor.FiberEnd(kind='fiber', fiber_id=20, remote_pending=True), True) == (90, 10, 8, False)
    assert calls == [(91, 90, {'fiber': 20, 'box': 1})]
