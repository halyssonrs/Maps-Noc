import io
import itertools
import os
import zipfile
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
import pytest
from fastapi.testclient import TestClient

from app.main import app

pytestmark = pytest.mark.skipif(
    os.getenv("SOUL_INVENTORY_TEST_DB") != "1",
    reason="Use um banco de teste descartável com as migrações aplicadas.",
)

client = TestClient(app)
_counter = itertools.count()
_RUN_OFFSET = (uuid4().int % 10000) / 100000


def _counts():
    with psycopg.connect(os.environ["SOUL_DATABASE_URL"], row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT (SELECT count(*) FROM noc.site) AS sites,
                          (SELECT count(*) FROM noc.asset) AS assets,
                          (SELECT count(*) FROM noc.cable) AS cables,
                          (SELECT count(*) FROM noc.fiber) AS fibers,
                          (SELECT count(*) FROM noc.optical_edge) AS edges"""
            )
            return dict(cur.fetchone())


def _kml(tag, *, pop_point=None, cable_geometry="line", full=True):
    index = next(_counter)
    pop = f"POP-TEST-{tag}"
    pole = f"POSTE-TEST-{tag}"
    cto = f"CTO-TEST-{tag}"
    cable = f"CABO-TEST-{tag}"

    if pop_point is None:
        pop_point = [-47.0 - _RUN_OFFSET - 0.01 * index, -23.9 - _RUN_OFFSET - 0.01 * index]
    pole_point = [pop_point[0] - 0.001, pop_point[1] - 0.001]
    cto_point = [pole_point[0] - 0.001, pole_point[1] - 0.001]

    if cable_geometry == "line":
        cable_geometry_xml = (
            f"<LineString><coordinates>"
            f"{pole_point[0]},{pole_point[1]} {cto_point[0]},{cto_point[1]}"
            f"</coordinates></LineString>"
        )
    else:
        cable_geometry_xml = (
            f"<Point><coordinates>{pole_point[0]},{pole_point[1]}</coordinates></Point>"
        )

    pop_placemark = f"""<Placemark><name>{pop}</name><description>POP de teste</description>
<ExtendedData>
<Data name="tipo"><value>POP</value></Data>
<Data name="codigo"><value>{pop}</value></Data>
<Data name="cidade"><value>Testes</value></Data>
</ExtendedData>
<Point><coordinates>{pop_point[0]},{pop_point[1]}</coordinates></Point>
</Placemark>"""

    if not full:
        return f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{pop_placemark}
</Document></kml>"""

    pole_placemark = f"""<Placemark><name>{pole}</name><ExtendedData>
<Data name="tipo"><value>Poste</value></Data>
<Data name="codigo"><value>{pole}</value></Data>
</ExtendedData>
<Point><coordinates>{pole_point[0]},{pole_point[1]}</coordinates></Point>
</Placemark>"""

    cto_placemark = f"""<Placemark><name>{cto}</name><ExtendedData>
<Data name="tipo"><value>CTO</value></Data>
<Data name="codigo"><value>{cto}</value></Data>
<Data name="capacidade"><value>8</value></Data>
<Data name="poste"><value>{pole}</value></Data>
<Data name="site"><value>{pop}</value></Data>
</ExtendedData>
<Point><coordinates>{cto_point[0]},{cto_point[1]}</coordinates></Point>
</Placemark>"""

    cable_placemark = f"""<Placemark><name>{cable}</name><ExtendedData>
<Data name="tipo"><value>Cabo</value></Data>
<Data name="codigo"><value>{cable}</value></Data>
<Data name="fibra"><value>12</value></Data>
<Data name="origem"><value>{pole}</value></Data>
<Data name="destino"><value>{cto}</value></Data>
</ExtendedData>
{cable_geometry_xml}
</Placemark>"""

    return f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
{pop_placemark}
{pole_placemark}
{cto_placemark}
{cable_placemark}
</Document></kml>"""


def _upload(name, content):
    return {"file": (name, content, "application/vnd.google-earth.kml+xml")}


@pytest.fixture(scope="session", autouse=True)
def _require_migration():
    if "SOUL_DATABASE_URL" not in os.environ:
        pytest.skip("SOUL_DATABASE_URL não definida.")
    with psycopg.connect(os.environ["SOUL_DATABASE_URL"]) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT to_regclass('noc.import_batch') IS NOT NULL")
            if not cur.fetchone()[0]:
                pytest.skip("Migração 018 não aplicada no banco de teste.")


def test_preview_nao_grava_nada():
    before = _counts()
    batches_before = len(client.get("/api/v1/imports").json())
    content = _kml(f"PREV-{uuid4().hex[:8]}").encode()
    response = client.post(
        "/api/v1/imports/preview", files=_upload("teste.kml", content)
    )
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["summary"]["total"] == 4
    assert report["summary"]["imported"] == 4
    assert report["summary"]["rejected"] == 0
    assert _counts() == before
    assert len(client.get("/api/v1/imports").json()) == batches_before


def test_commit_undo_e_sem_topologia_gerada():
    before = _counts()
    content = _kml(f"FULL-{uuid4().hex[:8]}").encode()

    response = client.post("/api/v1/imports", files=_upload("teste.kml", content))
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["summary"]["imported"] == 4
    assert created["summary"]["rejected"] == 0
    assert len(created["summary"]["created"]) == 4

    after = _counts()
    assert after["sites"] == before["sites"] + 1
    assert after["assets"] == before["assets"] + 2
    assert after["cables"] == before["cables"] + 1
    assert after["fibers"] == before["fibers"]
    assert after["edges"] == before["edges"]

    batch_id = created["batchId"]
    detail = client.get(f"/api/v1/imports/{batch_id}")
    assert detail.status_code == 200, detail.text
    assert detail.json()["summary"]["imported"] == 4

    undo = client.delete(f"/api/v1/imports/{batch_id}")
    assert undo.status_code == 200, undo.text
    assert undo.json()["status"] == "undone"
    assert _counts() == before


def test_reimport_aparece_duplicado_sem_duplicar():
    content = _kml(f"DUPLIC-{uuid4().hex[:8]}").encode()
    first = client.post("/api/v1/imports", files=_upload("primeiro.kml", content))
    assert first.status_code == 201, first.text
    batch_id = first.json()["batchId"]

    before = _counts()
    again = client.post(
        "/api/v1/imports/preview", files=_upload("segundo.kml", content)
    )
    assert again.status_code == 200, again.text
    assert again.json()["summary"]["imported"] == 0
    assert again.json()["summary"]["duplicates"] == 4
    assert _counts() == before

    undo = client.delete(f"/api/v1/imports/{batch_id}")
    assert undo.status_code == 200, undo.text


def test_duplicidade_por_geometria_respeita_o_tipo():
    tag = f"GEO-{uuid4().hex[:8]}"
    point = [-47.25 - _RUN_OFFSET, -23.85 - _RUN_OFFSET]
    first = client.post(
        "/api/v1/imports",
        files=_upload("primeiro.kml", _kml(f"{tag}-A", pop_point=point).encode()),
    )
    assert first.status_code == 201, first.text

    # Novo código, mesma coordenada do POP: duplicidade por geometria.
    same_place = _kml(f"{tag}-B", pop_point=point, full=False).encode()
    preview = client.post(
        "/api/v1/imports/preview", files=_upload("segundo.kml", same_place)
    )
    assert preview.status_code == 200, preview.text
    report = preview.json()
    assert report["summary"]["imported"] == 0
    assert report["summary"]["duplicates"] == 1
    pop = next(feature for feature in report["features"] if feature["kind"] == "pop")
    assert pop["status"] == "duplicate"
    assert "Mesma localização" in pop["reasons"][0]

    client.delete(f"/api/v1/imports/{first.json()['batchId']}")


def test_referencia_faltante_e_rejeitada_sem_inventar_poste():
    tag = f"REF-{uuid4().hex[:8]}"
    content = f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Placemark><name>POP-{tag}</name><ExtendedData>
<Data name="tipo"><value>POP</value></Data>
<Data name="codigo"><value>POP-{tag}</value></Data>
</ExtendedData><Point><coordinates>{-47.35 - _RUN_OFFSET},{-23.95 - _RUN_OFFSET}</coordinates></Point></Placemark>
<Placemark><name>CTO-{tag}</name><ExtendedData>
<Data name="tipo"><value>CTO</value></Data>
<Data name="codigo"><value>CTO-{tag}</value></Data>
<Data name="capacidade"><value>8</value></Data>
<Data name="poste"><value>POSTE-INEXISTENTE-{tag}</value></Data>
<Data name="site"><value>POP-{tag}</value></Data>
</ExtendedData><Point><coordinates>{-47.351 - _RUN_OFFSET},{-23.951 - _RUN_OFFSET}</coordinates></Point></Placemark>
</Document></kml>"""
    response = client.post("/api/v1/imports", files=_upload("teste.kml", content.encode()))
    assert response.status_code == 201, response.text
    report = response.json()
    assert report["summary"]["imported"] == 1
    assert report["summary"]["rejected"] == 1
    detail = client.get(f"/api/v1/imports/{report['batchId']}")
    assert detail.status_code == 200, detail.text
    cto = next(feature for feature in detail.json()["report"]["features"] if feature["kind"] == "cto")
    assert cto["status"] == "rejected"
    assert any("Poste de suporte não encontrado" in reason for reason in cto["reasons"])
    client.delete(f"/api/v1/imports/{report['batchId']}")


def test_geometria_invalida_do_cabo_e_rejeitada():
    tag = f"GEOM-{uuid4().hex[:8]}"
    content = _kml(f"{tag}", cable_geometry="point").encode()
    response = client.post("/api/v1/imports/preview", files=_upload("teste.kml", content))
    assert response.status_code == 200, response.text
    report = response.json()
    cable = next(feature for feature in report["features"] if feature["kind"] == "cable")
    assert cable["status"] == "rejected"
    assert any("LineString" in reason for reason in cable["reasons"])
    assert report["summary"]["imported"] == 3


def test_kmz_e_lido():
    tag = f"KMZ-{uuid4().hex[:8]}"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("doc.kml", _kml(tag))
    response = client.post(
        "/api/v1/imports/preview",
        files={"file": ("teste.kmz", buffer.getvalue(), "application/vnd.google-earth.kmz")},
    )
    assert response.status_code == 200, response.text
    assert response.json()["summary"]["imported"] == 4