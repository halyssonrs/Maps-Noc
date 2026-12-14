import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.security import can_access
from app.topology_audit import evaluate_topology, router

URL = "/api/v1/inventory/topology-audit"


def asset(i, kind, mount=None):
    return dict(id=i, code=f"{kind.upper()}-TEST-{i}", kind=kind, mount_id=mount)


def port(i, asset_id, kind="optical", direction="in", editor_fiber_id=None):
    return dict(id=i, asset_id=asset_id, kind=kind, label=f"Porta-{i}", direction=direction, editor_fiber_id=editor_fiber_id)


def cable(i, origin=2, destination=3):
    return dict(id=i, code=f"CAB-TEST-{i}", origin_asset_id=origin, origin_site_id=None,
                destination_asset_id=destination, destination_site_id=None)


def fiber(i, cable_id, status="free"):
    return dict(id=i, cable_id=cable_id, strand=i, inventory_state=status)


def edge(i, u, d, fid=None):
    return dict(id=i, upstream_port_id=u, downstream_port_id=d, fiber_id=fid, cord_template_id=None)


def sample():
    # PON -> DIO in -> DIO out -> cable -> CTO inlet. An unused CTO and
    # disconnected active-service ONT should be reviewed separately.
    a = [asset(1, "olt"), asset(2, "dio"), asset(3, "cto"), asset(4, "cto"),
         asset(5, "ont"), asset(6, "switch"), asset(7, "splice")]
    p = [port(1, 1, "pon", "out"), port(2, 2), port(3, 2, direction="out"), port(4, 3), port(5, 4),
         port(6, 5), port(7, 6, "ethernet"), port(8, 7, editor_fiber_id=5),
         port(9, 3, direction="out"), port(10, 2, direction="in"), port(11, 2, direction="out")]
    return a, p, [cable(1), cable(2, None, None), cable(3, 3, 7)], [
        fiber(1, 1), fiber(2, 1, "reserved"), fiber(3, 1, "maintenance"), fiber(4, 1), fiber(5, 3)
    ], [edge(1, 1, 2), edge(2, 2, 3), edge(3, 3, 4, 1), edge(4, 9, 8, 5), edge(5, 10, 11)], {6}


def test_audit_classifies_documentation_gaps_without_promoting_unused_or_reserved():
    result = evaluate_topology(*sample())
    issues = {(item["category"], item["id"], item["reason"], item["state"]) for item in result["items"]}
    assert ("cto", 3, "no_documented_feed", "review") not in issues
    assert ("cto", 4, "no_documented_feed", "review") in issues
    assert ("cable", 2, "missing_cable_endpoints", "review") in issues
    assert ("cable", 2, "missing_fibers", "review") in issues
    assert ("fiber", 5, "pending_fiber_continuity", "review") in issues
    assert ("fiber", 4, "unused_fiber", "free") in issues
    assert ("fiber", 2, "reserved", "reserved") in issues
    assert ("fiber", 3, "maintenance", "maintenance") in issues
    assert ("port", 6, "service_without_port_link", "review") in issues
    assert ("port", 7, "unused_port", "free") in issues
    assert ("port", 10, "unused_port", "free") in issues
    assert all(not (category == "port" and i == 8) for category, i, _, _ in issues)
    assert result["coverage"] == {"assets": 7, "ports": 11, "cables": 3, "fibers": 5}
    assert result["counts"]["fiber"] == {"review": 1, "free": 1, "reserved": 1, "maintenance": 1}


def test_multiple_pon_feeds_and_conflicting_paths_are_not_resolved_by_order():
    a, p, c, f, e, s = sample()
    a.extend([asset(8, "olt"), asset(9, "splitter", mount=3)])
    p.extend([port(12, 8, "pon", "out"), port(13, 9)])
    e.append(edge(6, 12, 13))
    result = evaluate_topology(a, p, c, f, e, s, category="cto", state="review")
    assert [(r["id"], r["reason"]) for r in result["items"]] == [(3, "ambiguous_feed"), (4, "no_documented_feed")]
    # Two edges into the same terminal are inconclusive even if only one is reachable from a source.
    e[-1] = edge(6, 9, 4)
    assert evaluate_topology(a, p, c, f, e, s, category="cto")["items"][0]["reason"] == "ambiguous_feed"


def test_cyclic_documentation_is_reported_and_active_electrical_path_is_not_an_optical_feed():
    a, p, c, f, e, s = sample()
    # A historical malformed cycle upstream of the second CTO.
    e.extend([edge(6, 5, 8), edge(7, 8, 5), edge(8, 7, 5)])
    result = evaluate_topology(a, p, c, f, e, s, category="cto")
    assert result["items"][0]["reason"] == "ambiguous_feed"
    assert result["items"][0]["id"] == 4


def test_filters_and_pagination_keep_overall_counts():
    first = evaluate_topology(*sample(), category="cable", state="review", limit=1)
    second = evaluate_topology(*sample(), category="cable", state="review", limit=1, offset=first["next_offset"])
    assert first["total"] == second["total"] == 2
    assert first["counts"] == second["counts"]
    assert first["items"][0]["reason"] != second["items"][0]["reason"]
    assert second["next_offset"] is None


def test_audit_route_permissions_and_limits():
    assert can_access("admin", "GET", URL)
    assert can_access("operator", "GET", URL)
    assert not can_access("viewer", "GET", URL)
    # An isolated router lets this test verify query rejection even without a DB.
    app = FastAPI()
    app.include_router(router)
    # FastAPI runs dependencies before validating query params.
    from app.db import database
    app.dependency_overrides[database] = lambda: None
    with TestClient(app) as http:
        assert http.get(URL, params={"category": "customer"}).status_code == 422
        assert http.get(URL, params={"limit": 101}).status_code == 422


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável")
def test_audit_reads_real_schema_without_customer_fields():
    # Exercise the registered application entry point and its middleware.
    from app.main import app
    with TestClient(app) as http:
        response = http.get(URL, params={"state": "review", "limit": 1})
    assert response.status_code == 200, response.text
    data = response.json()
    assert set(data) == {"counts", "items", "total", "offset", "next_offset", "coverage"}
    assert len(data["items"]) <= 1
    for row in data["items"]:
        assert set(row) == {"category", "state", "id", "label", "reason", "detail", "parent_id"}

def test_backbone_port_is_not_misclassified_as_unused():
    result = evaluate_topology(*sample(), backbone_ports={7})
    assert not any(row["category"] == "port" and row["id"] == 7 for row in result["items"])
