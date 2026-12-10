import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 025.")


def test_reimport_stages_only_missing_cto_and_later_links_to_a_real_pole():
    client = TestClient(app)
    base = "/api/v1/inventory"
    geo = base + "/geogrid"
    tag = uuid4().hex[:8]
    cto, cable, bad = f"CTO-{tag}", f"CABO-{tag}", f"CTO-INCORRETA-{tag}"
    filename = "rede-ficticia.kml"
    raw = f'''<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>{cto}</name><description>Descrição da CTO</description><Point><coordinates>-46.6,-23.5</coordinates></Point></Placemark>
      <Placemark><name>{bad}</name><ExtendedData><Data name="Poste"><value>Não existe {tag}</value></Data></ExtendedData>
        <Point><coordinates>-46.65,-23.5</coordinates></Point></Placemark>
      <Placemark><name>{cable}</name><LineString><coordinates>-46.6,-23.5 -46.61,-23.5</coordinates></LineString></Placemark>
      </Document></kml>'''.encode()

    def preview(allow=False):
        params = {"filename": filename, "allow_pending_ctos": str(allow).lower()}
        result = client.post(geo + "/preview", params=params, content=raw)
        assert result.status_code == 200, result.text
        return params, result.json()

    def commit(params, plan):
        result = client.post(geo + "/imports", params={**params, "token": plan["token"]}, content=raw)
        assert result.status_code == 201, result.text
        return result.json()

    params, original = preview()
    assert original["counts"]["ready"] == 1 and original["counts"]["rejected"] == 2
    first = commit(params, original)
    original_id = next(row["record_id"] for row in first["rows"] if row["code"] == cable)

    params, plan = preview(True)
    assert plan["counts"] == dict(ready=0, imported=0, duplicate=1, rejected=1, pending=1)
    assert client.post(geo + "/imports", params={**params, "token": original["token"]}, content=raw).status_code == 409
    batch = commit(params, plan)
    assert batch["counts"]["pending"] == 1 and batch["counts"]["imported"] == 0
    pending_id = next(row["pending_id"] for row in batch["rows"] if row["status"] == "pending")
    snapshot = client.get(base).json()
    assert next(row["id"] for row in snapshot["cables"] if row["code"] == cable) == original_id
    assert all(row["code"] != cto for row in snapshot["assets"])
    assert next(row for row in snapshot["pending_ctos"] if row["id"] == pending_id)["geometry"]["coordinates"] == [-46.6, -23.5]
    assert preview(True)[1]["counts"]["duplicate"] == 2

    undo = f"{geo}/imports/{batch['id']}/undo"
    assert client.post(undo).status_code == 200
    assert all(row["id"] != pending_id for row in client.get(base).json()["pending_ctos"])
    batch = commit(*preview(True))
    pending_id = next(row["pending_id"] for row in batch["rows"] if row["status"] == "pending")
    resolve = f"{geo}/pending-ctos/{pending_id}/resolve"
    assert client.post(resolve, json={"pole_id": 9999999}).status_code == 422
    pole = client.post(base + "/assets", json={
        "kind": "pole", "code": f"POSTE-{tag}", "name": "Poste fictício", "point": [-46.6, -23.5],
    })
    assert pole.status_code == 201, pole.text
    result = client.post(resolve, json={"pole_id": pole.json()["id"]})
    assert result.status_code == 201, result.text
    snapshot = client.get(base).json()
    asset = next(row for row in snapshot["assets"] if row["code"] == cto)
    assert asset["mount_id"] == pole.json()["id"] and asset["notes"] == "Descrição da CTO"
    assert all(row["id"] != pending_id for row in snapshot["pending_ctos"])
    assert not any(row["asset_id"] == asset["id"] for row in snapshot["ports"])
    assert client.post(resolve, json={"pole_id": pole.json()["id"]}).status_code == 404
    assert client.post(f"{geo}/imports/{batch['id']}/undo").status_code == 409
