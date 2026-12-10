from concurrent.futures import ThreadPoolExecutor
import os
import re
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.db import connect_database
from app.main import app
from app.schemas import AssetCreate
from pydantic import ValidationError


def test_poste_can_omit_code_but_manual_kinds_cannot():
    fields = {"name": "Teste", "point": [-46.6, -23.5]}
    assert AssetCreate(kind="pole", **fields).code is None
    assert AssetCreate(kind="pole", code="01", **fields).code == "01"
    with pytest.raises(ValidationError, match="Informe o código"):
        AssetCreate(kind="server", capacity=1, **fields)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 024.")
def test_generated_poste_code_skips_existing_codes_and_preserves_explicit_ids():
    client = TestClient(app)
    endpoint = "/api/v1/inventory"
    template = {"kind": "pole", "name": "Poste de teste", "point": [-46.6, -23.5]}
    tag = uuid4().hex[:8]

    def insert(fields):
        response = client.post(endpoint + "/assets", json={**template, **fields})
        assert response.status_code == 201, response.text
        return response.json()

    with connect_database() as connection:
        sequence = connection.execute("SELECT nextval('noc.pole_code_seq') AS n").fetchone()
    reserved = f"POSTE-{sequence['n'] + 1:06d}"
    manual = insert({"code": reserved})
    other = insert({"code": f"LEGADO-{tag}"})
    assert manual["code"] == reserved
    assert other["code"] == f"LEGADO-{tag}"
    assert client.post(endpoint + "/assets", json={**template, "code": reserved}).status_code == 409

    # Distinct client calls exercise PostgreSQL sequence allocation under parallel saves.
    with ThreadPoolExecutor(max_workers=4) as pool:
        auto = list(pool.map(insert, [{"name": f"Poste de teste {tag}-{i}"} for i in range(4)]))
    codes = {item["code"] for item in auto}
    assert len(codes) == 4 and reserved not in codes
    assert all(re.fullmatch(r"POSTE-[0-9]{6,}", code) for code in codes)

    cto = insert({"kind": "cto", "code": f"CTO-{tag}", "mount_id": auto[0]["id"], "cto_capacity": 8})
    snapshot = client.get(endpoint)
    assert snapshot.status_code == 200, snapshot.text
    by_id = {row["id"]: row for row in snapshot.json()["assets"]}
    assert by_id[cto["id"]]["mount_id"] == auto[0]["id"]
    assert by_id[manual["id"]]["code"] == reserved
    assert {by_id[item["id"]]["code"] for item in auto} == codes
