from app.geogrid_kml import read_placemarks
from app.geogrid_plan import plan_rows


def placemarks(markup):
    return read_placemarks(
        f'<kml xmlns="http://www.opengis.net/kml/2.2"><Document>{markup}</Document></kml>'.encode(), "rede-ficticia.kml"
    )


def existing_pole(code, record_id):
    return {"id": record_id, "kind": "pole", "code": code, "catalog_code": "01",
            "name": f"Poste fictício {record_id}", "active": True,
            "geometry": {"type": "Point", "coordinates": [-46.6, -23.5]}}


def test_poste_01_resolves_to_physical_id_not_shared_catalog_code():
    rows = placemarks('''<Placemark><name>CTO teste</name>
      <ExtendedData><Data name="Poste"><value>01</value></Data></ExtendedData>
      <Point><coordinates>-46.60,-23.51</coordinates></Point></Placemark>''')
    pole_01 = existing_pole("01", 20)
    different_pole = existing_pole("POSTE-02", 30)

    accepted, reports = plan_rows(rows, [pole_01, different_pole], {})
    assert reports[0]["status"] == "ready"
    assert reports[0]["dependencies"] == {"pole": "01"}
    assert accepted[1]["references"]["pole"] == ("pole", "existing", 20)

    accepted, reports = plan_rows(rows, [different_pole], {})
    assert not accepted
    assert reports[0]["status"] == "rejected"
    assert "referência inexistente ou incompatível (01)" in reports[0]["reason"]


def test_poste_01_in_new_batch_must_be_unique():
    pole = '''<Placemark><name>Poste fictício</name>
      <ExtendedData><Data name="Código"><value>01</value></Data></ExtendedData>
      <Point><coordinates>-46.60,-23.51</coordinates></Point></Placemark>'''
    cto = '''<Placemark><name>CTO teste</name>
      <ExtendedData><Data name="Poste"><value>01</value></Data></ExtendedData>
      <Point><coordinates>-46.60,-23.51</coordinates></Point></Placemark>'''
    accepted, reports = plan_rows(placemarks(cto + pole), [], {})
    assert [report["status"] for report in reports] == ["ready", "ready"]
    assert accepted[1]["references"]["pole"] == ("pole", "row", 2)

    accepted, reports = plan_rows(placemarks(cto + pole + pole.replace("-23.51", "-23.52")), [], {})
    assert not accepted
    assert [report["status"] for report in reports] == ["rejected", "duplicate", "duplicate"]
