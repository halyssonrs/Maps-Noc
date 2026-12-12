import pytest
from pydantic import ValidationError
from app.splice_editor import SplitterProfile
from app.optical_sandbox import splitter_component, calculate, Scenario


def test_measured_insertion_per_output_overrides_theoretical_loss():
    profile = SplitterProfile(mode="unbalanced", outputs=2, shares=[10, 90],
                              excess_db=.5, insertion_db=[10.8, .8])
    for index, expected in enumerate([10.8, .8], 1):
        component, _ = splitter_component("Splitter", f"OUT-{index}", profile.stored(), 2)
        result = calculate(Scenario(tx_dbm=5, components=[component]))
        assert result["loss_db"] == pytest.approx(expected)
        assert result["rx_dbm"] == pytest.approx(5 - expected)


def test_partial_profile_falls_back_and_old_profile_shape_is_unchanged():
    profile = SplitterProfile(mode="unbalanced", outputs=2, shares=[10, 90], insertion_db=[None, .8])
    component, _ = splitter_component("Splitter", "OUT-1", profile.stored(), 2)
    assert calculate(Scenario(tx_dbm=5, components=[component]))["loss_db"] == pytest.approx(10.5)
    legacy = SplitterProfile(mode="balanced", outputs=2)
    assert "insertion_db" not in legacy.stored()


@pytest.mark.parametrize("values", [[1], [0, 0], [0, None], [-1, .8], [float("nan"), .8]])
def test_invalid_insertion_data_is_rejected(values):
    with pytest.raises(ValidationError):
        SplitterProfile(mode="unbalanced", outputs=2, shares=[10, 90], insertion_db=values)


def test_persists_insertion_per_output_and_returns_it_in_snapshot():
    import os
    from uuid import uuid4
    from fastapi.testclient import TestClient
    from app.main import app
    if os.getenv("SOUL_INVENTORY_TEST_DB") != "1":
        pytest.skip("Requer banco descartável.")
    client = TestClient(app)
    tag = uuid4().hex[:8]
    point = [-46.62, -23.54]
    base = "/api/v1/inventory"

    def add(path, data):
        response = client.post(base + path, json=data)
        assert response.status_code == 201, response.text
        return response.json()["id"]

    pole = add("/assets", dict(kind="pole", code=f"POSTE-{tag}", name="Poste fictício", point=point))
    box = add("/assets", dict(kind="cto", code=f"CTO-{tag}", name="CTO fictícia", point=point, mount_id=pole, cto_capacity=8))
    url = f"{base}/splice-editor/{box}"
    revision = client.get(url).json()["revision"]
    profile = dict(mode="unbalanced", outputs=2, shares=[10, 90], excess_db=.5, insertion_db=[10.8,.8])
    result = client.post(url, json=dict(revision=revision, positions={}, actions=[
        dict(op="add", client_id="split", code=f"SPL-{tag}", name="Splitter fictício", profile=profile)
    ]))
    assert result.status_code == 200, result.text
    snapshot = client.get(base).json()
    node = next(a for a in snapshot["assets"] if a["code"] == f"SPL-{tag}")
    assert node["splitter_profile"] == profile
    revision = result.json()["revision"]
    invalid = client.post(url, json=dict(revision=revision, positions={}, actions=[
        dict(op="edit", asset_id=node["id"], name="Splitter fictício", profile={**profile, "insertion_db":[0,0]})
    ]))
    assert invalid.status_code == 422
    assert next(a for a in client.get(base).json()["assets"] if a["id"] == node["id"])["splitter_profile"] == profile
