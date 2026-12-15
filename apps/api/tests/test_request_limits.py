import concurrent.futures
import re
import threading

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app import request_limits as limits, security
from app.main import app


ORIGIN = "https://noc.example.test"


def test_large_requests_are_rejected_before_application_validation(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    monkeypatch.setattr(limits, "MAX_BODY_BYTES", 8)
    with TestClient(app) as api:
        assert api.post("/api/v1/correlation/onu-imports", content=b"123456789").status_code == 413
        assert api.post("/api/v1/inventory/customer-locations/preview",
                        content=iter([b"1234", b"5678", b"9"])).status_code == 413
        assert api.get("/api/v1/auth/session").status_code == 200
        assert api.post("/api/v1/inventory/sites", content=b"{",
                        headers={"Content-Type": "application/json"}).status_code == 422


def test_valid_chunked_body_reaches_the_inner_route(monkeypatch):
    application = FastAPI()
    application.add_middleware(limits.RequestLimits)
    monkeypatch.setattr(limits, "MAX_BODY_BYTES", 8)

    @application.post("/api/v1/echo")
    async def echo(request: Request):
        return {"size": len(await request.body())}

    with TestClient(application) as api:
        assert api.post("/api/v1/echo", content=iter([b"1234", b"5678"])).json() == {"size": 8}
        assert api.post("/api/v1/echo", content=b"12345", headers={"Content-Length": "3"}).status_code == 400


def test_manual_probe_rate_limit_recovers_after_window(monkeypatch):
    application = FastAPI()
    application.add_middleware(limits.RequestLimits)
    now = [0]
    monkeypatch.setattr(limits, "time", type("Clock", (), {"monotonic": lambda: now[0]}))
    monkeypatch.setattr(limits, "MAX_MANUAL_PROBES", 2)

    @application.post("/api/v1/integrations/netbox/test")
    async def probe():
        return {"ok": True}

    with TestClient(application) as api:
        url = "/api/v1/integrations/netbox/test"
        assert api.post(url).status_code == 200
        assert api.post(url).status_code == 200
        blocked = api.post(url)
        assert (blocked.status_code, blocked.headers["Retry-After"]) == (429, "60")
        now[0] = 61
        assert api.post(url).status_code == 200


def test_import_concurrency_is_bounded_and_releases_slot(monkeypatch):
    application = FastAPI()
    application.add_middleware(limits.RequestLimits)
    monkeypatch.setattr(limits, "MAX_IMPORTS", 1)
    started, release = threading.Event(), threading.Event()
    url = "/api/v1/inventory/geogrid/preview"

    @application.post(url)
    def preview():
        started.set()
        assert release.wait(5)
        return {"ok": True}

    with TestClient(application) as api, concurrent.futures.ThreadPoolExecutor() as pool:
        running = pool.submit(api.post, url)
        try:
            assert started.wait(5)
            assert api.post(url).status_code == 429
        finally:
            release.set()
        assert running.result(timeout=5).status_code == 200
        assert api.post(url).status_code == 200


@pytest.mark.parametrize("role", [None, "viewer"])
def test_anonymous_and_viewer_cannot_enter_inventory_or_integration_routes(monkeypatch, role):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", ORIGIN)
    if role:
        monkeypatch.setattr(security, "authorize", lambda _token, verb, path, _request:
                            ({"id": 1, "role": role}, 200 if security.can_access(role, verb, path) else 403))
    prefixes = ("/inventory", "/netbox", "/radius", "/correlation", "/integrations", "/monitoring", "/ports", "/noc")
    methods = {"get", "head", "post", "put", "patch", "delete"}
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}, follow_redirects=False) as api:
        if role:
            api.cookies.set(security.cookie_name, "X" * 43)
        guarded = 0
        for path, spec in app.openapi()["paths"].items():
            route = path.removeprefix("/api/v1")
            if not route.startswith(prefixes):
                continue
            actual_path = re.sub(r"\{[^{}]+}", "1", path)
            for method in methods.intersection(spec):
                guarded += 1
                response = api.request(method, actual_path)
                assert response.status_code == (403 if role else 401), (method, path, response.text)
        assert guarded >= 50


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/v1/monitoring/config"),
    ("POST", "/api/v1/monitoring/refresh"),
    ("POST", "/api/v1/monitoring/mappings"),
    ("GET", "/api/v1/auth/audit"),
    ("POST", "/api/v1/auth/users"),
    ("POST", "/api/v1/noc/maintenance"),
])
def test_operator_cannot_enter_admin_routes(method, path):
    assert not security.can_access("operator", method, path)


def test_report_concurrency_is_bounded(monkeypatch):
    application = FastAPI()
    application.add_middleware(limits.RequestLimits)
    monkeypatch.setattr(limits, "MAX_REPORTS", 1)
    started, release = threading.Event(), threading.Event()
    url = "/api/v1/noc/reports/management"

    @application.get(url)
    def report():
        started.set()
        assert release.wait(5)
        return {"ok": True}

    with TestClient(application) as api, concurrent.futures.ThreadPoolExecutor() as pool:
        running = pool.submit(api.get, url)
        try:
            assert started.wait(5)
            assert api.get(url).status_code == 429
        finally:
            release.set()
        assert running.result(timeout=5).status_code == 200
        assert api.get(url).status_code == 200


def test_report_and_order_permissions():
    report = "/api/v1/noc/reports/management"
    orders = "/api/v1/noc/work-orders"
    for path in (report, orders, orders + "/1"):
        assert not security.can_access("viewer", "GET", path)
        assert security.can_access("admin", "GET", path)
        assert security.can_access("operator", "GET", path)
    assert security.can_access("operator", "POST", orders)
    assert not security.can_access("operator", "DELETE", orders + "/1")
    assert not security.can_access("operator", "POST", report)
    assert not security.can_access("operator", "GET", report + "/unexpected")
