import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import incident_store, incident_telegram
from app.main import app
from app.security import can_access


@pytest.mark.parametrize("scenario", ["partial", "total", "no-radius"])
def test_lab_replays_real_calculation_without_delivery_or_persistence(monkeypatch, scenario):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")

    def prohibited(*args, **kwargs):
        pytest.fail("A simulação não pode acessar o banco, a fila ou uma fonte externa")

    monkeypatch.setattr(incident_store, "persist", prohibited)
    monkeypatch.setattr(incident_store, "enqueue", prohibited)
    monkeypatch.setattr(incident_telegram, "send", prohibited)
    monkeypatch.setattr(incident_telegram.Telegram, "from_env", prohibited)
    monkeypatch.setattr(httpx.Client, "post", prohibited)

    client = TestClient(app)
    response = client.get("/api/v1/noc/incidents/lab", params={"scenario": scenario})
    assert response.status_code == 200, response.text
    lab = response.json()
    assert lab["scenario"] == scenario and lab["synthetic"] is True
    assert all(step["checks_passed"] for step in lab["steps"]), lab
    assert lab == client.get("/api/v1/noc/incidents/lab", params={"scenario": scenario}).json()
    opening, waiting, recovery = lab["steps"]
    assert opening["actual"]["total"] == 6
    assert "https://maps-noc.example.invalid/?incidente=1" in opening["telegram_preview"]
    assert waiting["actual"]["blocker"] == "sessions"
    assert waiting["telegram_preview"] is None
    assert "Conectividade recuperada" in recovery["telegram_preview"]
    assert "0 de 6" in recovery["telegram_preview"]
    response_text = json.dumps(lab)
    for private in ("customer_id", "service_id", "onu_id", "pppoe_login", "longitude", "latitude"):
        assert private not in response_text
    if scenario == "partial":
        assert opening["actual"]["offline"] == 2
        assert opening["actual"]["ctos"] == ["CTO-LAB-A"]
        assert opening["actual"]["candidates"] == ["CABO-LAB-A"]
        assert opening["actual"]["confidence"] == "medium"
    else:
        assert opening["actual"]["candidates"] == []
        assert "Causa não confirmada" in opening["telegram_preview"]
    if scenario == "no-radius":
        assert opening["actual"]["unknown"] == 6
        assert "quantidade offline não confirmada" in opening["telegram_preview"]


def test_lab_has_bounded_preset_selection_and_noc_permissions(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    path = "/api/v1/noc/incidents/lab"
    client = TestClient(app)
    assert client.get(path + "?scenario=outro").status_code == 422
    assert client.post(path, json={"scenario": "partial"}).status_code == 405
    assert can_access("operator", "GET", path)
    assert not can_access("viewer", "GET", path)
