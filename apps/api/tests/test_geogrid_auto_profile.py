import os
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from app.geogrid_kml import read_placemarks
from app.geogrid_plan import plan_rows
from app.main import app


def kmz(markup):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr("doc.kml", f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{markup}</Document></kml>')
    return stream.getvalue()


def fixture(tag):
    return kmz(f'''
    <Folder><name>Postes</name>
      <Placemark id="p1"><name>Poste {tag}</name><Point><coordinates>-38.10,-4.51</coordinates></Point></Placemark>
      <Placemark id="p2"><name>Poste {tag}</name><Point><coordinates>-38.11,-4.51</coordinates></Point></Placemark>
    </Folder>
    <Folder><name>Caixas terminais ópticas</name>
      <Placemark id="cto-1"><name>CTO-{tag}</name><ExtendedData>
        <Data name="idPoste"><value>#p1</value></Data><Data name="capacidadeCto"><value>16</value></Data></ExtendedData>
        <Point><coordinates>-38.10,-4.51</coordinates></Point></Placemark>
      <Placemark><name>CTO-PENDENTE-{tag}</name><Point><coordinates>-38.12,-4.51</coordinates></Point></Placemark>
    </Folder>
    <Folder><name>Cabos de fibra óptica</name>
      <Placemark><name>CABO 12FO {tag}</name><ExtendedData><Data name="Ponta A"><value>#p1</value></Data>
        <Data name="Ponta Z"><value>#cto-1</value></Data></ExtendedData>
        <LineString><coordinates>-38.10,-4.51 -38.10,-4.512</coordinates></LineString></Placemark>
      <Placemark><name>CABO-24-{tag}</name><ExtendedData><Data name="qtdFibras"><value>24 FO</value></Data></ExtendedData>
        <LineString><coordinates>-38.12,-4.51 -38.13,-4.52</coordinates></LineString></Placemark>
      <Placemark><name>CABO-48-{tag}</name><LineString><coordinates>-38.13,-4.51 -38.14,-4.52</coordinates></LineString></Placemark>
    </Folder>''')


def test_auto_profile_infers_known_capacity_and_generates_unique_poles_without_guessing():
    rows = read_placemarks(fixture("TESTE"), "rede.kmz")
    accepted, reports = plan_rows(rows, [], {"profile": "maps_noc", "auto_supports": False}, {"pole": "01", "cto": "02", "cable": "CAT-CABO"})
    assert reports[0]["code"] == "POSTE-KMZ-000001"
    assert reports[1]["code"] == "POSTE-KMZ-000002"
    assert [r["catalog_code"] for r in reports[:4]] == ["01", "01", "02", "02"]
    assert accepted[3]["references"]["pole"] == ("pole", "row", 1)
    assert accepted[3]["capacity"] == 16
    assert reports[3]["status"] == "pending"
    assert [reports[i]["strands"] for i in (4,5,6)] == [12,24,None]
    assert accepted[5]["references"]["origin"] == ("pole", "row", 1)
    assert accepted[5]["references"]["destination"] == ("cto", "row", 3)
    assert "Quantidade de fibras não informada" in reports[6]["warnings"][0]


def test_auto_reference_conflicting_existing_pole_rejected_and_unknown_shape_not_guessed():
    markup = '''<Placemark id="p"><name>POSTE-REAL</name><ExtendedData><Data name="Código"><value>POSTE-REAL</value></Data></ExtendedData>
        <Point><coordinates>-38.2,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-TESTE</name><ExtendedData><Data name="Poste"><value>POSTE-REAL</value></Data></ExtendedData>
        <Point><coordinates>-38.2,-4.5</coordinates></Point></Placemark>
      <Placemark><name>Rua 12</name><LineString><coordinates>-38.1,-4.5 -38.2,-4.5</coordinates></LineString></Placemark>'''
    rows = read_placemarks(kmz(markup), "rede.kmz")
    existing = [{"id": 1, "kind": "pole", "code": "POSTE-REAL", "name": "POSTE-REAL", "active": True,
                 "geometry": {"type": "Point", "coordinates": [-38.1,-4.5]}}]
    accepted, reports = plan_rows(rows, existing, {"profile": "maps_noc"})
    assert not accepted
    assert [r["status"] for r in reports] == ["duplicate", "rejected", "rejected"]
    assert "conflitante" in reports[1]["reason"]


def test_auto_existing_duplicate_shape_alias_allows_new_cto_without_recreating_pole():
    rows = read_placemarks(kmz('''<Placemark id="p"><name>Poste original</name><Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-NOVA</name><ExtendedData><Data name="idPoste"><value>#p</value></Data></ExtendedData>
      <Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>'''), "rede.kmz")
    existing = [{"id": 1, "kind": "pole", "code": "POSTE-KMZ-000001", "name": "Poste original", "active": True,
                 "geometry": {"type": "Point", "coordinates": [-38.1,-4.5]}}]
    accepted, reports = plan_rows(rows, existing, {"profile": "maps_noc"})
    assert [r["status"] for r in reports] == ["duplicate", "ready"]
    assert reports[0]["code"] == "POSTE-KMZ-000001"
    assert accepted[2]["references"]["pole"] == ("pole", "existing", 1)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável.")
def test_auto_profile_persists_catalog_colors_pending_and_is_idempotent():
    client = TestClient(app)
    base = "/api/v1/inventory"
    route = base + "/geogrid"
    tag = uuid4().hex[:8]
    payload = fixture(tag)
    params = {"filename": "rede.kmz", "profile": "maps_noc", "auto_supports": "false"}
    baseline = client.get(base).json()
    def preview():
        response = client.post(route + "/preview", params=params, content=payload)
        assert response.status_code == 200, response.text
        return response.json()
    plan = preview()
    assert plan["counts"] == dict(ready=6, imported=0, duplicate=0, rejected=0, pending=1)
    assert client.get(base).json() == baseline
    assert plan["rows"][0]["catalog_code"] == "01"
    assert plan["rows"][2]["catalog_code"] == "02"
    answer = client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload)
    assert answer.status_code == 201, answer.text
    batch = answer.json()
    snapshot = client.get(base).json()
    ids = {r["row"]: r.get("record_id") for r in batch["rows"]}
    pole = next(a for a in snapshot["assets"] if a["id"] == ids[1])
    assert pole["code"] == plan["rows"][0]["code"] and pole["catalog_code"] == "01"
    assert pole["name"] == f"Poste {tag}"
    cto = next(a for a in snapshot["assets"] if a["id"] == ids[3])
    assert cto["mount_id"] == pole["id"] and cto["cto_capacity"] == 16 and cto["catalog_code"] == "02"
    cable = next(c for c in snapshot["cables"] if c["id"] == ids[5])
    assert cable["origin_asset_id"] == pole["id"] and cable["destination_asset_id"] == cto["id"]
    assert cable["map_color"] is None  # frontend uses existing palette by actual count
    assert [sum(f["cable_id"] == ids[i] for f in snapshot["fibers"]) for i in (5,6,7)] == [12,24,0]
    assert snapshot["links"] == baseline["links"]
    assert preview()["counts"]["duplicate"] == 7
    assert client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload).status_code == 409
    assert client.post(f"{route}/imports/{batch['id']}/undo").status_code == 200
    assert client.get(base).json() == baseline


def test_catalog_value_in_display_name_is_never_a_physical_reference():
    rows = read_placemarks(kmz('''<Folder><name>Postes</name><Placemark id="p1"><name>01</name>
      <Point><coordinates>-38.1,-4.51</coordinates></Point></Placemark></Folder>
      <Placemark><name>CTO-SEM-SUPORTE</name><ExtendedData><Data name="Poste"><value>01</value></Data></ExtendedData>
      <Point><coordinates>-38.1,-4.51</coordinates></Point></Placemark>
      <Placemark><name>CTO-COM-SUPORTE</name><ExtendedData><Data name="Poste"><value>#p1</value></Data></ExtendedData>
      <Point><coordinates>-38.1,-4.51</coordinates></Point></Placemark>'''), "rede.kmz")
    accepted, reports = plan_rows(rows, [], {"profile": "maps_noc"}, {"pole": "01", "cto": "02"})
    assert [r["status"] for r in reports] == ["ready", "rejected", "ready"]
    assert accepted[3]["references"]["pole"] == ("pole", "row", 1)
