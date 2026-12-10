import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.optical_sandbox import splitter_component

requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 029.")
base = "/api/v1/inventory"


def test_optical_estimate_respects_asymmetric_output_and_marks_unknown_loss():
    profile = {"shares": [5, 95], "excess_db": None}
    low, estimated = splitter_component("Splitter", "OUT-1", profile, 2)
    assert low.share_percent == 5 and estimated and low.loss == 0.5
    high, estimated = splitter_component("Splitter", "OUT-2", {**profile, "excess_db": 0}, 2)
    assert high.share_percent == 95 and not estimated and high.loss == 0


@requires_db
def test_catalog_seed_has_expected_types_and_no_claimed_specs():
    client = TestClient(app)
    response = client.get(base)
    assert response.status_code == 200, response.text
    snapshot = response.json()
    models = {m["code"]: m for m in snapshot["equipment_templates"] if m["splitter_catalog"]}
    assert len(models) == 52
    assert models["SPL-PLC-1X12"]["splitter_catalog"]["outputs"] == 12
    assert len(models["SPL-PLC-2X128"]["ports"]) == 130
    assert models["SPL-FBT-1X2-1-99"]["splitter_catalog"]["shares"] == [1, 99]
    assert models["SPL-PLC-1X17-80-20"]["splitter_catalog"]["shares"] == [80] + [1.25] * 16
    for item in models.values():
        spec = item["splitter_catalog"]
        assert item["vendor"] is None and item["model"] is None
        assert len(item["ports"]) == spec["inputs"] + spec["outputs"]
        if spec["shares"]:
            assert sum(spec["shares"]) == pytest.approx(100)
    assert not any(asset["code"] in models for asset in snapshot["assets"])


@requires_db
def test_register_from_catalog_and_install_in_box_without_guessing_dual_paths():
    client = TestClient(app)
    tag = uuid4().hex[:8]
    point = [-46.64, -23.53]

    def create(kind, suffix, **attrs):
        response = client.post(base + "/assets", json={
            "code": f"SPEC-{tag}-{suffix}", "name": "Teste de catálogo", "kind": kind, "point": point, **attrs,
        })
        assert response.status_code == 201, response.text
        return response.json()["id"]

    models = {m["code"]: m for m in client.get(base).json()["equipment_templates"]}
    one = models["SPL-PLC-1X12"]["id"]
    dual = models["SPL-PLC-2X128"]["id"]
    fbt = models["SPL-FBT-1X2-5-95"]["id"]
    pole = create("pole", "pole")
    box = create("cto", "cto", mount_id=pole)
    single_id = create("splitter", "12", mount_id=box, template_id=one)
    dual_id = create("splitter", "dual", mount_id=box, template_id=dual)
    url = f"{base}/splice-editor/{box}"
    revision = client.get(url).json()["revision"]
    action = {"op": "add", "client_id": "spl", "code": f"SPEC-{tag}-fbt", "name": "Divisor fictício",
              "template_id": fbt, "profile": {"mode": "unbalanced", "outputs": 2, "shares": [5, 95], "excess_db": None}}

    def apply(value):
        return client.post(url, json={"revision": revision, "actions": [value], "positions": {}})

    assert apply({**action, "template_id": dual}).status_code == 422
    assert apply({**action, "profile": {**action["profile"], "shares": [95, 5]}}).status_code == 422
    result = apply(action)
    assert result.status_code == 200, result.text
    snapshot = client.get(base).json()
    node = next(a for a in snapshot["assets"] if a["code"] == action["code"])
    assert node["template_id"] == fbt and node["splitter_profile"] == action["profile"]
    single = next(a for a in snapshot["assets"] if a["id"] == single_id)
    assert single["splitter_profile"]["outputs"] == 12 and single["splitter_profile"]["excess_db"] is None
    for asset_id, port_count, link_count in [(single_id, 13, 12), (dual_id, 130, 0), (node["id"], 3, 2)]:
        ports = {p["id"] for p in snapshot["ports"] if p["asset_id"] == asset_id}
        assert len(ports) == port_count
        assert sum(link["kind"] == "split" and link["upstream_port_id"] in ports for link in snapshot["links"]) == link_count
