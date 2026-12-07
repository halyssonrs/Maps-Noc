from io import BytesIO
import os
from uuid import uuid4
from zipfile import ZipFile

from fastapi.testclient import TestClient
import pytest

from app.geogrid_kml import read_placemarks
from app.main import app


def kml(contents):
    return f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{contents}</Document></kml>'.encode()


def test_kmz_schema_and_custom_attributes_and_no_external_access():
    content = kml('''<NetworkLink><Link><href>https://example.test/network.kml</href></Link></NetworkLink>
      <Placemark id="fixture"><ExtendedData><SchemaData schemaUrl="#fields">
      <SimpleData name="Suporte externo">P-001</SimpleData></SchemaData>
      <custom:serial xmlns:custom="urn:fixture">S1</custom:serial></ExtendedData>
      <Point><coordinates>-46.6,-23.5,23</coordinates></Point></Placemark>''')
    zipped = BytesIO()
    with ZipFile(zipped, "w") as archive:
        archive.writestr("doc.kml", content)
        archive.writestr("images/icon.png", b"fixture")
    [row] = read_placemarks(zipped.getvalue(), "fixture.kmz")
    assert row.attributes == {"Suporte externo": ["P-001"], "{urn:fixture}serial": ["S1"]}
    assert row.geometry["coordinates"] == (-46.6, -23.5)
    assert row.coordinates_text == "-46.6,-23.5,23"
    with pytest.raises(ValueError, match="DTD"):
        read_placemarks('<!DOCTYPE kml [<!ENTITY x "test">]><kml>&x;</kml>'.encode("utf-16"), "fixture.kml")


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 018.")
def test_preview_import_preserves_existing_and_undo_only_unmodified_batches():
    client = TestClient(app)
    inventory = "/api/v1/inventory"
    route = inventory + "/geogrid"
    tag = uuid4().hex[:8]
    pop, cto, pole, cable = [f"{name}-{tag}" for name in ("POP", "CTO", "POSTE", "CABO")]
    payload = kml(f'''<Folder><name>Cabos</name><Placemark><name>{cable}</name><ExtendedData>
      <Data name="Ponta A"><value>{pop}</value></Data><Data name="Ponta Z"><value>#cto-local</value></Data>
      <Data name="Quantidade de fibras"><value>2</value></Data></ExtendedData>
      <LineString><coordinates>-46.60,-23.5 -46.61,-23.5</coordinates></LineString></Placemark></Folder>
      <Placemark id="cto-local"><name>{cto}</name><ExtendedData><Data name="Poste"><value>{pole}</value></Data></ExtendedData>
      <Point><coordinates>-46.61,-23.5</coordinates></Point></Placemark>
      <Placemark><name>{pole}</name><ExtendedData><Data name="POP"><value>{pop}</value></Data></ExtendedData>
      <Point><coordinates>-46.61,-23.5</coordinates></Point></Placemark>
      <Placemark><name>{pop}</name><Point><coordinates>-46.60,-23.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-SEM-{tag}</name><Point><coordinates>-46.62,-23.5</coordinates></Point></Placemark>''')
    params = {"filename": "rede-ficticia.kml", "origin_field": "Ponta A", "destination_field": "Ponta Z"}
    baseline = client.get(inventory).json()

    def preview():
        response = client.post(route + "/preview", params=params, content=payload)
        assert response.status_code == 200, response.text
        return response.json()

    plan = preview()
    assert plan["counts"]["ready"] == 4 and plan["counts"]["rejected"] == 1
    assert client.get(inventory).json()["assets"] == baseline["assets"]
    response = client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload)
    assert response.status_code == 201, response.text
    result = response.json()
    batch_id = result["id"]
    assert result["counts"]["imported"] == 4
    assert preview()["counts"]["duplicate"] == 4
    assert client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload).status_code == 409
    snapshot = client.get(inventory).json()
    loaded = next(row for row in snapshot["cables"] if row["code"] == cable)
    assert loaded["origin_site_id"] == next(row["id"] for row in snapshot["sites"] if row["code"] == pop)
    loaded_cto = next(row for row in snapshot["assets"] if row["code"] == cto)
    assert loaded["destination_asset_id"] == loaded_cto["id"] and loaded_cto["cto_capacity"] is None
    assert len([row for row in snapshot["fibers"] if row["cable_id"] == loaded["id"]]) == 2
    assert snapshot["links"] == baseline["links"]
    undo = f"{route}/imports/{batch_id}/undo"
    assert client.post(undo).status_code == 200
    assert client.post(undo).json()["undone_at"] is not None
    assert client.get(inventory).json() == baseline

    batch_id = client.post(route + "/imports", params={**params, "token": preview()["token"]}, content=payload).json()["id"]
    imported_site = next(row for row in client.get(inventory).json()["sites"] if row["code"] == pop)
    assert client.post(inventory + "/assets", json={"code": f"EXTERNO-{tag}", "name": "Poste fora do lote",
        "site_id": imported_site["id"], "kind": "pole", "point": [-46.65, -23.5]}).status_code == 201
    assert client.post(f"{route}/imports/{batch_id}/undo").status_code == 409
    assert any(row["code"] == cable for row in client.get(inventory).json()["cables"])
    assert client.patch(f"{inventory}/sites/{imported_site['id']}", json={"notes": "Edição posterior"}).status_code == 200
    assert client.post(f"{route}/imports/{batch_id}/undo").status_code == 409
