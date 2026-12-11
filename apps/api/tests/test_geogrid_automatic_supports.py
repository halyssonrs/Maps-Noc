import os
from io import BytesIO
from uuid import uuid4
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from app.db import connect_database
from app.geogrid_kml import read_placemarks
from app.geogrid_plan import plan_rows
from app.main import app


def kmz(markup):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr("doc.kml", f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{markup}</Document></kml>')
    return stream.getvalue()


def pole(id, code, point, active=True, site_id=None):
    return {"id": id, "kind": "pole", "code": code, "name": code, "active": active, "site_id": site_id,
            "geometry": {"type": "Point", "coordinates": point}}


def test_auto_supports_share_exact_point_reuse_single_pole_and_reject_conflicts():
    rows = read_placemarks(kmz('''<Placemark><name>CTO-A</name><Point><coordinates>-38.100,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CEO-A</name><Point><coordinates>-38.100,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-B</name><Point><coordinates>-38.101,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-C</name><Point><coordinates>-38.102,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-D</name><ExtendedData><Data name="Poste"><value>ERRADO</value></Data></ExtendedData><Point><coordinates>-38.103,-4.5</coordinates></Point></Placemark>
      <Placemark><name>Caixa de emenda E</name><Point><coordinates>-38.104,-4.5</coordinates></Point></Placemark>'''), "rede.kmz")
    existing = [pole(1, "P-FICTICIO", [-38.101,-4.5]), pole(2, "P-C1", [-38.102,-4.5]), pole(3, "P-C2", [-38.102,-4.5]),
                pole(4, "P-ARQUIVADO", [-38.104,-4.5], False)]
    accepted, reports = plan_rows(rows, existing, {"profile": "maps_noc"}, {"pole": "01", "cto": "02", "splice": "CAT-EMENDA"})
    assert [r["status"] for r in reports] == ["ready", "ready", "ready", "pending", "rejected", "rejected", "ready"]
    assert accepted[1]["references"]["pole"] == accepted[2]["references"]["pole"] == ("pole", "row", 7)
    assert accepted[7]["derived_from_boxes"] == ["CTO-A", "CEO-A"]
    assert accepted[7]["geometry"] == accepted[1]["geometry"]
    assert accepted[3]["references"]["pole"] == ("pole", "existing", 1)
    assert reports[2]["support_assignment"]["mode"] == "coincident"
    assert reports[6]["generated_support"] and reports[6]["catalog_code"] == "01"
    assert "conferir em campo" in accepted[1]["notes"]


def test_explicit_pole_in_same_lot_is_reused_and_wrong_site_does_not_create_another():
    rows = read_placemarks(kmz('''<Placemark><name>Poste origem</name><Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-FICTICIA</name><Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>'''), "rede.kmz")
    accepted, reports = plan_rows(rows, [], {"profile": "maps_noc"})
    assert len(reports) == 2
    assert accepted[2]["references"]["pole"] == ("pole", "row", 1)
    assert reports[1]["support_assignment"]["mode"] == "coincident"


requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável com migração 037.")


@requires_db
def test_kmz_creates_supports_preserves_preexisting_pole_and_undo_reverses_splice():
    client = TestClient(app)
    base = "/api/v1/inventory"
    route = base + "/geogrid"
    tag = uuid4().hex[:8]
    y = -4.515 - int(tag[:6], 16) / 10**10
    existing = client.post(base + "/assets", json={"kind": "pole", "code": f"PRE-{tag}", "name": "Poste existente",
                                                   "point": [-38.111,y]}).json()["id"]
    baseline = client.get(base).json()
    payload = kmz(f'''<Placemark id="cto"><name>CTO-{tag}</name><Point><coordinates>-38.110,{y}</coordinates></Point></Placemark>
      <Placemark id="ceo"><name>CEO-{tag}</name><Point><coordinates>-38.111,{y}</coordinates></Point></Placemark>
      <Placemark><name>CEO-COINCIDENTE-{tag}</name><Point><coordinates>-38.110,{y}</coordinates></Point></Placemark>
      <Placemark><name>CABO 12FO {tag}</name><ExtendedData><Data name="Ponta A"><value>#cto</value></Data>
      <Data name="Ponta Z"><value>#ceo</value></Data></ExtendedData><LineString><coordinates>-38.110,{y} -38.111,{y}</coordinates></LineString></Placemark>''')
    params = {"filename": "rede.kmz", "profile": "maps_noc"}
    def preview():
        response = client.post(route + "/preview", params=params, content=payload)
        assert response.status_code == 200, response.text
        return response.json()
    plan = preview()
    assert plan["counts"]["ready"] == 5
    assert client.get(base).json() == baseline
    answer = client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload)
    assert answer.status_code == 201, answer.text
    batch = answer.json()
    snapshot = client.get(base).json()
    records = {r["row"]: r["record_id"] for r in batch["rows"]}
    assets = {a["id"]: a for a in snapshot["assets"]}
    generated = assets[records[5]]
    assert generated["kind"] == "pole" and generated["catalog_code"] == "01"
    assert assets[records[1]]["mount_id"] == assets[records[3]]["mount_id"] == generated["id"]
    assert assets[records[2]]["mount_id"] == existing and assets[records[2]]["kind"] == "splice"
    assert generated["geometry"] == assets[records[1]]["geometry"]
    with connect_database() as db:
        source = db.execute("SELECT source FROM noc.geogrid_import_record WHERE entity='asset' AND record_id=%s",
                            (generated["id"],)).fetchone()["source"]
        assert source["generated_support"] and len(source["derived_from_boxes"]) == 2
    assert snapshot["links"] == baseline["links"]
    assert preview()["counts"]["duplicate"] == 4
    undo = client.post(f"{route}/imports/{batch['id']}/undo")
    assert undo.status_code == 200, undo.text
    assert client.get(base).json() == baseline


@requires_db
def test_pending_ctos_preview_confirm_and_share_support():
    client = TestClient(app)
    base = "/api/v1/inventory"
    route = base + "/geogrid"
    tag = uuid4().hex[:8]
    payload = kmz(f'''<Placemark><name>CTO-A-{tag}</name><Point><coordinates>-38.178,-4.515</coordinates></Point></Placemark>
      <Placemark><name>CTO-B-{tag}</name><Point><coordinates>-38.178,-4.515</coordinates></Point></Placemark>''')
    params = {"filename": "pendentes.kmz", "allow_pending_ctos": "true"}
    original = client.post(route + "/preview", params=params, content=payload).json()
    batch = client.post(route + "/imports", params={**params, "token": original["token"]}, content=payload).json()
    baseline = client.get(base).json()
    plan = client.post(route + "/pending-ctos/auto-support/preview").json()
    selected = [row for row in plan["rows"] if row["code"].endswith(tag)]
    assert len(selected) == 2 and selected[0]["pole_code"] == selected[1]["pole_code"]
    assert client.get(base).json() == baseline
    result = client.post(route + "/pending-ctos/auto-support/confirm", json={"token": plan["token"]})
    assert result.status_code == 200, result.text
    current = client.get(base).json()
    boxes = [a for a in current["assets"] if a["kind"] == "cto" and a["code"].endswith(tag)]
    assert len(boxes) == 2 and boxes[0]["mount_id"] == boxes[1]["mount_id"]
    assert not any(r["code"].endswith(tag) for r in current["pending_ctos"])
    assert client.post(route + "/pending-ctos/auto-support/confirm", json={"token": plan["token"]}).status_code == 409
    assert client.post(f"{route}/imports/{batch['id']}/undo").status_code == 409


def test_invalid_pole_in_lot_is_not_silently_replaced_and_pop_conflicts_stay_for_review():
    rows = read_placemarks(kmz(f'''<Placemark><name>Poste inválido</name><ExtendedData><Data name="Código"><value>{"x"*81}</value></Data></ExtendedData>
      <Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-A</name><Point><coordinates>-38.1,-4.5</coordinates></Point></Placemark>
      <Placemark><name>CTO-B</name><ExtendedData><Data name="POP"><value>POP-B</value></Data></ExtendedData>
      <Point><coordinates>-38.2,-4.5</coordinates></Point></Placemark>'''), "rede.kmz")
    existing = [pole(1, "P-A", [-38.2,-4.5], site_id=7),
                {"id": 8, "kind": "pop", "code": "POP-B", "name": "POP-B", "active": True,
                 "geometry": {"type": "Point", "coordinates": [-38.3,-4.5]}}]
    accepted, reports = plan_rows(rows, existing, {"profile": "maps_noc"})
    assert [r["status"] for r in reports] == ["rejected", "pending", "pending"]
    assert all(accepted[i]["pending_support"] for i in (2,3))
    assert not any(r.get("generated_support") for r in reports)


@requires_db
def test_conflicting_import_support_remains_for_manual_review_in_pending_bulk():
    client = TestClient(app)
    route = "/api/v1/inventory/geogrid"
    tag = uuid4().hex[:8]
    payload = kmz(f'''<Placemark><name>Poste inválido</name><ExtendedData><Data name="Código"><value>{"x"*81}</value></Data></ExtendedData>
      <Point><coordinates>-38.1,-4.547</coordinates></Point></Placemark>
      <Placemark><name>CTO-CONFLITO-{tag}</name><Point><coordinates>-38.1,-4.547</coordinates></Point></Placemark>''')
    params = {"filename": "conflito.kmz", "profile": "maps_noc"}
    plan = client.post(route + "/preview", params=params, content=payload).json()
    assert plan["counts"]["pending"] == 1
    batch = client.post(route + "/imports", params={**params, "token": plan["token"]}, content=payload).json()
    rows = client.post(route + "/pending-ctos/auto-support/preview").json()["rows"]
    captured = next(row for row in rows if row["code"].endswith(tag))
    assert captured["status"] == "review" and "conflitantes" in captured["reason"]
    assert client.post(f"{route}/imports/{batch['id']}/undo").status_code == 200
