from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from psycopg.errors import UniqueViolation

from app import db

class Duplicate(UniqueViolation):
    def __init__(self, constraint):
        super().__init__("private database detail")
        self.constraint = constraint

    @property
    def diag(self):
        return SimpleNamespace(constraint_name=self.constraint)


@pytest.mark.parametrize("constraint,expected", [
    ("asset_code_key", "Este código de equipamento já está em uso"),
    ("asset_mount_slot_idx", "A posição (U) escolhida já está ocupada"),
    ("port_asset_id_label_key", "O código, modelo, porta, login ou fibra já está em uso"),
])
def test_unique_conflict_has_specific_message_without_database_details(monkeypatch, constraint, expected):
    class Connection:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

    monkeypatch.setattr(db, "connect_database", Connection)
    dependency = db.database(SimpleNamespace(method="GET"))
    next(dependency)
    with pytest.raises(HTTPException) as error:
        dependency.throw(Duplicate(constraint))
    assert error.value.status_code == 409
    assert expected in error.value.detail
    assert "private database detail" not in error.value.detail
