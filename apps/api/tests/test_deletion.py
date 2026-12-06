import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.db import connect_database
from app.deletion import permanent_record
from app.main import app

pytestmark = pytest.mark.skipif(
    os.getenv("SOUL_INVENTORY_TEST_DB") != "1",
    reason="Use um banco de teste descartável com a demonstração carregada.",
)

client = TestClient(app)
base = "/api/v1/inventory"
point = [-46.602, -23.552]
next_point = [-46.61, -23.55]


def inventory():
    response = client.get(base)
    assert response.status_code == 200, response.text
    return response.json()


def post(path, **data):
    response = client.post(f"{base}/{path}", json=data)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def deps(entity, record_id):
    response = client.get(f"{base}/{entity}/{record_id}/dependencies")
    assert response.status_code == 200, response.text
    return response.json()


def archive(entity, record_id):
    response = client.delete(f"{base}/{entity}/{record_id}")
    assert response.status_code == 204, response.text


def trash():
    return client.get(f"{base}/trash").json()["items"]


def permanent(entity, record_id, code):
    response = client.delete(f"{base}/{entity}/{record_id}/permanent", params={"confirm": code})
    assert response.status_code == 204, response.text


def asset_payload(code, kind="pole", **data):
    return {"code": code, "kind": kind, "point": point, "name": f"Elemento {code}", **data}


def test_archive_restore_and_permanent_with_dependency_resolution():
    suffix = uuid4().hex[:8]
    site = post("sites", code=f"POP-DEL-{suffix}", name="POP lixeira", point=point)
    pole = post("assets", **asset_payload(f"POSTE-DEL-{suffix}", kind="pole", site_id=site))
    olt = post("assets", **asset_payload(f"OLT-DEL-{suffix}", kind="olt", site_id=site, mount_id=pole, capacity=32))

    pole_deps = deps("assets", pole)
    olt_dependency = next(item for item in pole_deps["dependencies"] if item["id"] == olt)
    assert olt_dependency["blocking"] is True
    assert olt_dependency["permanent_blocking"] is True

    response = client.delete(f"{base}/assets/{pole}")
    assert response.status_code == 409, response.text
    body = response.json()["detail"]
    assert "dependência" in body["message"]
    assert f"OLT-DEL-{suffix}" in body["dependencies"][0]["code"]

    archive("assets", olt)
    updated = deps("assets", pole)
    archived_dependency = next(item for item in updated["dependencies"] if item["id"] == olt)
    assert archived_dependency["blocking"] is False
    assert archived_dependency["permanent_blocking"] is True
    assert updated["blocking"] is False

    # Arquivar o pai é permitido quando a criança já está na lixeira.
    archive("assets", pole)
    assert any(item["entity"] == "assets" and item["id"] == pole for item in trash())

    # A exclusão definitiva continua bloqueada pela criança arquivada.
    blocked = client.delete(f"{base}/assets/{pole}/permanent", params={"confirm": f"POSTE-DEL-{suffix}"})
    assert blocked.status_code == 409
    assert "excluir definitivamente" in blocked.json()["detail"]["message"]

    permanent("assets", olt, f"OLT-DEL-{suffix}")
    final = deps("assets", pole)
    assert final["permanent_blocking"] is False
    assert not final["dependencies"]

    permanent("assets", pole, f"POSTE-DEL-{suffix}")
    assert not any(item["id"] == pole or item["id"] == olt for item in trash())
    assert not any(item["id"] == pole for item in inventory()["assets"])
    assert not any(item["id"] == olt for item in inventory()["assets"])


def test_trash_archive_restore_for_each_entity():
    suffix = uuid4().hex[:8]
    site = post("sites", code=f"POP-LIX-{suffix}", name="POP lixeira", point=point)
    pole = post("assets", **asset_payload(f"POSTE-LIX-{suffix}", kind="pole"))
    customer = post("customers", code=f"CLI-LIX-{suffix}", name="Cliente lixeira", point=point)
    cable = post("cables", code=f"CABO-LIX-{suffix}", name="Cabo lixeira",
                 line=[point, next_point], strand_count=4)
    equipment_template = post("equipment-templates", name=f"Modelo EQUIP {suffix}", kind="switch",
                             vendor=f"VEND-LIX-{suffix}", model=f"MOD-LIX-EQ-{suffix}", capacity=8,
                             ports=[{"label": "ETH 1", "kind": "ethernet", "direction": "out"}])
    cable_template = post("cable-templates", name=f"Modelo CABO {suffix}", construction="asu",
                         strand_count=12, vendor=f"VEND-LIX-{suffix}", model=f"MOD-LIX-CABO-{suffix}")

    for entity, record_id, code in [
        ("sites", site, f"POP-LIX-{suffix}"),
        ("assets", pole, f"POSTE-LIX-{suffix}"),
        ("customers", customer, f"CLI-LIX-{suffix}"),
        ("cables", cable, f"CABO-LIX-{suffix}"),
        ("equipment-templates", equipment_template, None),
        ("cable-templates", cable_template, None),
    ]:
        archive(entity, record_id)
        assert any(item["entity"] == entity and item["id"] == record_id for item in trash())
        response = client.post(f"{base}/{entity}/{record_id}/restore")
        assert response.status_code == 204, response.text
        assert not any(item["entity"] == entity and item["id"] == record_id for item in trash())
        assert any(item["id"] == record_id for item in inventory()[("sites" if entity == "sites" else
                                                                     "assets" if entity == "assets" else
                                                                     "customers" if entity == "customers" else
                                                                     "cables" if entity == "cables" else
                                                                     "equipment_templates" if entity == "equipment-templates" else
                                                                     "cable_templates")])


def test_template_edit_and_dependent_instance():
    suffix = uuid4().hex[:8]
    site = post("sites", code=f"POP-TPL-{suffix}", name="POP modelo", point=point)
    created = client.post(f"{base}/equipment-templates", json={
        "name": f"Modelo antigo {suffix}", "kind": "switch", "vendor": f"VEND-TPL-{suffix}",
        "model": f"MOD-TPL-{suffix}", "capacity": 8,
        "ports": [{"label": "ETH 1", "kind": "ethernet", "direction": "out"}],
    })
    assert created.status_code == 201, created.text
    template_id = created.json()["id"]
    template_code = created.json()["code"]
    asset = post("assets", code=f"SW-{suffix}", kind="switch", name="Switch montado",
                 site_id=site, point=point, template_id=template_id, capacity=8)

    dependent = deps("equipment-templates", template_id)
    assert any(item["id"] == asset for item in dependent["dependencies"])
    assert dependent["blocking"] is True
    assert client.delete(f"{base}/equipment-templates/{template_id}").status_code == 409

    updated = client.patch(f"{base}/equipment-templates/{template_id}", json={
        "code": template_code, "name": f"Modelo novo {suffix}", "kind": "switch",
        "vendor": f"VEND-TPL-{suffix}", "model": f"MOD-TPL-{suffix}-NOVO", "capacity": 8,
        "ports": [
            {"label": "ETH 1", "kind": "ethernet", "direction": "out"},
            {"label": "ETH 2", "kind": "ethernet", "direction": "out"},
        ],
    })
    assert updated.status_code == 200, updated.text
    assert updated.json()["code"] == template_code
    template = next(item for item in inventory()["equipment_templates"] if item["id"] == template_id)
    assert template["name"] == f"Modelo novo {suffix}"
    assert len(template["ports"]) == 2

    archive("assets", asset)
    assert deps("equipment-templates", template_id)["blocking"] is False
    archive("equipment-templates", template_id)
    assert any(item["entity"] == "equipment-templates" and item["id"] == template_id for item in trash())
    permanent("assets", asset, f"SW-{suffix}")
    permanent("equipment-templates", template_id, template_code)
    assert not any(item["id"] == template_id for item in trash())


def test_external_reference_blocks_definitive_deletion():
    suffix = uuid4().hex[:8]
    pole = post("assets", **asset_payload(f"POSTE-XR-{suffix}", kind="pole"))
    with connect_database() as db:
        source = db.execute(
            "SELECT id FROM noc.integration_source WHERE code = 'ZABBIX-DEMO' LIMIT 1"
        ).fetchone()
        if source is None:
            pytest.skip("Demonstração sem integração Zabbix disponível.")
        db.execute(
            """INSERT INTO noc.external_reference (source_id, object_kind, external_key, asset_id)
               VALUES (%s, 'asset', %s, %s)""",
            (source["id"], f"EXT-DEL-{suffix}", pole),
        )

    dependency = next(item for item in deps("assets", pole)["dependencies"]
                     if item["entity"] == "external_reference")
    assert dependency["blocking"] is False
    assert dependency["permanent_blocking"] is True

    archive("assets", pole)
    blocked = client.delete(f"{base}/assets/{pole}/permanent", params={"confirm": f"POSTE-XR-{suffix}"})
    assert blocked.status_code == 409

    with connect_database() as db:
        db.execute("DELETE FROM noc.external_reference WHERE asset_id = %s", (pole,))
    permanent("assets", pole, f"POSTE-XR-{suffix}")


def test_permanent_requires_admin_role():
    suffix = uuid4().hex[:8]
    pole = post("assets", **asset_payload(f"POSTE-ADMIN-{suffix}", kind="pole"))
    archive("assets", pole)
    with connect_database() as db:
        request = SimpleNamespace(state=SimpleNamespace(account={"id": 999999, "role": "operator"}))
        with pytest.raises(Exception) as error:
            permanent_record("assets", pole, request, f"POSTE-ADMIN-{suffix}", db)
        assert getattr(error.value, "status_code", None) == 403


def test_database_trigger_blocks_direct_delete():
    suffix = uuid4().hex[:8]
    pole = post("assets", **asset_payload(f"POSTE-TRIGGER-{suffix}", kind="pole"))
    post("assets", **asset_payload(f"OLT-TRIGGER-{suffix}", kind="olt", mount_id=pole, capacity=32))
    with connect_database() as db:
        with pytest.raises(Exception) as error:
            db.execute("DELETE FROM noc.asset WHERE id = %s", (pole,))
        db.rollback()
    assert "dependência" in str(error.value).lower()
