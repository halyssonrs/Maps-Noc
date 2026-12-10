import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 031.")
def test_marker_color_is_optional_validated_and_does_not_change_assets_or_links():
    client = TestClient(app)
    root = "/api/v1/inventory"
    tag = uuid4().hex[:8]

    def payload(kind, **extra):
        return {"kind": kind, "code": f"MAP-{tag}-{kind}", "name": "Equipamento fictício",
                "point": [-46.64, -23.53], **extra}

    def create(kind, **extra):
        reply = client.post(root + "/assets", json=payload(kind, **extra))
        assert reply.status_code == 201, reply.text
        return reply.json()["id"]

    assert client.post(root + "/assets", json=payload("pole", marker_color="red")).status_code == 422
    pole = create("pole")
    cto = create("cto", mount_id=pole, marker_color="blue", cto_capacity=8)
    splice = create("splice", mount_id=pole, marker_color="graphite")
    ont = create("ont")

    def assets():
        return {a["id"]: a for a in client.get(root).json()["assets"]}

    old = assets()
    assert [old[ct]["marker_color"] for ct in (cto, splice, ont)] == ["blue", "graphite", None]
    for asset_id, new_color in [(cto, "purple"), (splice, None), (ont, "white")]:
        url = f"{root}/assets/{asset_id}"
        assert client.patch(url, json={"marker_color": "not-in-palette"}).status_code == 422
        assert client.patch(url, json={"marker_color": new_color}).status_code == 200
    assert client.patch(f"{root}/assets/{pole}", json={"marker_color": "green"}).status_code == 422
    current = assets()
    assert [current[ct]["marker_color"] for ct in (cto, splice, ont)] == ["purple", None, "white"]
    for asset_id in (cto, splice, ont):
        assert {k: v for k, v in current[asset_id].items() if k != "marker_color"} == {
            k: v for k, v in old[asset_id].items() if k != "marker_color"
        }
