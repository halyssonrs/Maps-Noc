import json

import httpx
import pytest

from app import netbox_client, radius_sources
from app.netbox_client import NetBoxClient, NetBoxError


@pytest.mark.parametrize("url,verify", [
    ("http://netbox.example.test", True),
    ("https://netbox.example.test", False),
    ("https://user:password@netbox.example.test", True),
])
def test_netbox_requires_authenticated_tls(url, verify):
    with pytest.raises(ValueError, match="HTTPS"):
        NetBoxClient(url, token="synthetic", verify=verify)


def test_netbox_rejects_page_from_another_resource(monkeypatch):
    calls = []

    def source(request):
        calls.append(request)
        return httpx.Response(200, json={"results": [{"id": 1}], "next": "/api/dcim/devices/?offset=1"})

    native = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: native(
        transport=httpx.MockTransport(source), **kwargs
    ))
    with NetBoxClient("https://netbox.example.test", token="synthetic") as client:
        with pytest.raises(NetBoxError, match="saiu da API"):
            client.sites()
    assert [r.url.path for r in calls] == ["/api/dcim/sites/"]


def test_netbox_streams_and_bounds_total_collection(monkeypatch):
    def source(request):
        nxt = "?offset=1" if not request.url.query else None
        return httpx.Response(200, json={"results": [{"label": "A" * 64}], "next": nxt})

    native = httpx.Client
    monkeypatch.setattr(netbox_client, "MAX_COLLECTION_BYTES", 200)
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: native(
        transport=httpx.MockTransport(source), **kwargs
    ))
    with NetBoxClient("https://netbox.example.test", token="synthetic") as client:
        with pytest.raises(NetBoxError, match="limite de leitura"):
            client.sites()


@pytest.mark.parametrize("url", ["https://other.example.test/sessions", "https://radius.example.test:8443/sessions"])
def test_radius_summary_never_sends_secret_to_different_origin(monkeypatch, url):
    monkeypatch.setattr(radius_sources, "secret", lambda _name: json.dumps({
        "url": "https://radius.example.test/sessions", "summary_url": url, "token": "synthetic",
    }))
    monkeypatch.setattr(radius_sources, "build_opener", lambda *_: pytest.fail("Abriu uma conexão fora da origem"))
    with pytest.raises(ValueError, match="mesma origem HTTPS"):
        radius_sources.rest_summary({"demo@example.test"})
