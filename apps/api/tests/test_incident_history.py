import os
import uuid

import pytest

from app.db import connect_database
from app.incident_store import incident_history
from app.noc_dashboard import router
from app.security import can_access

def test_history_route_precedes_detail_and_only_operational_roles():
    paths = [r.path for r in router.routes if hasattr(r, "path")]
    assert paths.index("/api/v1/noc/incidents/history") < paths.index("/api/v1/noc/incidents/{incident_id}")
    assert can_access("operator", "GET", "/api/v1/noc/incidents/history")
    assert not can_access("viewer", "GET", "/api/v1/noc/incidents/history")
    assert not can_access("operator", "POST", "/api/v1/noc/incidents/history")

@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável")
def test_history_filters_pages_demo_isolation_and_unknown_counts():
    from psycopg.types.json import Jsonb
    n = 900000 + int(uuid.uuid4().hex[:6], 16)
    details = {"olt": "OLT TESTE", "pon": "1", "confidence": "none", "site_id": n, "city": "Cidade fictícia",
               "cto_labels": {"10": "CTO-TESTE"}, "ctos": [], "historical_ctos": ["CTO-ANTIGA"], "historical_cables": ["CABO-ANTIGO"], "candidates": [{"code": "CABO-TESTE", "cable_id": n}]}
    with connect_database() as db:
        for idx, mode in enumerate(("live", "demo", "live", "live")):
            db.execute("""INSERT INTO noc.optical_incident
                (source_mode,olt_id,pon_id,opened_at,evaluated_at,last_stop_at,resolved_at,affected_onu_ids,details)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (mode,n,n+idx,100+idx,200,100+idx,200 if idx==2 else None,[1,2],Jsonb(details)))
        first = incident_history(db,"live",site_id=n,city="cidade fictícia",cto="cto-teste",cable="cabo-teste",limit=2)
        assert len(first["incidents"]) == 2 and first["next_before"]
        second = incident_history(db,"live",site_id=n,before=first["next_before"],limit=2)
        assert len(second["incidents"]) == 1 and not second["next_before"]
        assert not {r["id"] for r in first["incidents"]} & {r["id"] for r in second["incidents"]}
        assert incident_history(db,"live",site_id=n,status="resolved")["incidents"][0]["pon_id"] == n+2
        assert len(incident_history(db,"live",site_id=n,status="open")["incidents"]) == 2
        assert len(incident_history(db,"demo",site_id=n)["incidents"]) == 1
        assert incident_history(db,"disabled",site_id=n)["incidents"] == []
        assert not incident_history(db,"live",site_id=n,cto="não confere")["incidents"]
        assert len(incident_history(db,"live",site_id=n,cto="cto-antiga",cable="cabo-antigo")["incidents"]) == 3
        assert len(incident_history(db,"live",site_id=n,opened_from=103,opened_to=104)["incidents"]) == 1
        assert "affected_onu_ids" not in first["incidents"][0]
        db.rollback()

def test_history_accumulates_prior_documented_codes():
    from app.incident_store import keep_history_codes
    opened = {"details": {"ctos": ["CTO-ANTERIOR"], "candidates": [{"code": "CABO-A"}],
                           "cto_labels": {"2":"CTO-POTENCIAL"}}}
    details = {"ctos": ["CTO-NOVA"], "candidates": [{"code":"CABO-B"}]}
    keep_history_codes(details, opened)
    assert details["historical_ctos"] == ["CTO-ANTERIOR","CTO-NOVA","CTO-POTENCIAL"]
    assert details["historical_cables"] == ["CABO-A","CABO-B"]
