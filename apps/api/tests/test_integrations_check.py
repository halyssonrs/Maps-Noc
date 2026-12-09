"""Pré-teste sem credenciais ou serviços reais."""

from pathlib import Path
import os
import subprocess

import httpx
import pytest

from app import integrations_check as check
from app.netbox_client import INVENTORY_ENDPOINTS, NetBoxClient, NetBoxError


def test_zabbix_confere_grupo_e_limita_consultas(monkeypatch):
    monkeypatch.setenv("ZABBIX_URL", "https://zabbix.example.test/zabbix")
    monkeypatch.setenv("SOUL_ZABBIX_MODE", "live")
    monkeypatch.setenv("ZABBIX_GROUP_IDS", "007, 7")
    calls = []

    class Client:
        def call(self, method, params):
            calls.append((method, params))
            return {"hostgroup.get": [{"groupid": "7"}], "host.get": [{"hostid": "2"}]}.get(method, [])

    monkeypatch.setattr(check.ZabbixClient, "from_env", Client)
    assert check.check_zabbix().startswith("Zabbix OK")
    assert [method for method, _ in calls] == ["hostgroup.get", "host.get", "item.get", "problem.get", "trigger.get"]
    assert calls[0][1]["groupids"] == calls[1][1]["groupids"] == ["7"]
    assert all(params["limit"] == 1 for _, params in calls[1:])
    assert all(params["hostids"] == ["2"] for _, params in calls[2:])


@pytest.mark.parametrize("name,url,mode,groups", [
    ("Zabbix", "http://zabbix.example.test", "live", "7"),
    ("Zabbix", "https://zabbix.example.test", "demo", "7"),
    ("Zabbix", "https://zabbix.example.test", "live", ""),
    ("Zabbix", "https://zabbix.example.test", "live", "0"),
    ("NetBox", "http://netbox.example.test", "live", "7"),
    ("NetBox", "https://user:dummy@netbox.example.test", "live", "7"),
])
def test_preflight_bloqueia_configuracao_insegura(monkeypatch, name, url, mode, groups):
    monkeypatch.setenv(f"{name.upper()}_URL", url)
    monkeypatch.setenv("SOUL_ZABBIX_MODE", mode)
    monkeypatch.setenv("ZABBIX_GROUP_IDS", groups)
    monkeypatch.setattr(check.ZabbixClient, "from_env", lambda: pytest.fail("Não deve abrir conexão"))
    monkeypatch.setattr(check, "build_client", lambda: pytest.fail("Não deve abrir conexão"))
    run = {"Zabbix": check.check_zabbix, "NetBox": check.check_netbox}[name]
    with pytest.raises((check.CheckError, check.ZabbixError)):
        run()


@pytest.mark.parametrize("token,scheme", [("teste-legado", "Token"), ("nbt_teste.segredo-ficticio", "Bearer")])
def test_netbox_valida_rotas_por_get_sem_baixar_ou_paginar(monkeypatch, token, scheme):
    monkeypatch.setenv("NETBOX_URL", "https://netbox.example.test/api")
    calls = []
    native_client = httpx.Client

    def handler(request):
        assert request.method == "GET"
        assert request.url.params["limit"] == "1"
        assert request.headers["authorization"] == f"{scheme} {token}"
        calls.append(request.url.path)
        return httpx.Response(200, json={"results": [{"id": 1}], "next": "https://example.test/ignore"})

    monkeypatch.setattr(httpx, "Client", lambda **kw: native_client(transport=httpx.MockTransport(handler), **kw))
    monkeypatch.setattr(check, "build_client", lambda: NetBoxClient("https://netbox.example.test/api", token=token))
    assert check.check_netbox().startswith("NetBox OK")
    assert calls == [f"/api/{path}" for path in INVENTORY_ENDPOINTS.values()]


def test_netbox_sem_pop_visivel_nao_passa(monkeypatch):
    monkeypatch.setenv("NETBOX_URL", "https://netbox.example.test")
    native_client = httpx.Client
    transport = httpx.MockTransport(lambda request: httpx.Response(200, json={"results": []}))
    monkeypatch.setattr(httpx, "Client", lambda **kw: native_client(transport=transport, **kw))
    monkeypatch.setattr(check, "build_client", lambda: NetBoxClient("https://netbox.example.test", token="ficticio"))
    with pytest.raises(NetBoxError, match="Nenhum POP visível"):
        check.check_netbox()


@pytest.mark.parametrize("operation,netbox_code,wants_up", [
    ("check", 0, False), ("start", 1, False), ("start", 0, True),
])
def test_shell_nao_inicia_servicos_sem_validar_as_duas_fontes(tmp_path, operation, netbox_code, wants_up):
    docker = tmp_path / "docker"
    docker.write_text(
        '#!/bin/sh\nprintf "%s\\n" "$*" >> "$COMMAND_LOG"\n'
        'case "$*" in *"integrations_check netbox") exit "$NETBOX_EXIT";; esac\n'
    )
    docker.chmod(0o700)
    log = tmp_path / "calls"
    root = Path(__file__).resolve().parents[3]
    proc = subprocess.run(
        ["bash", "scripts/integrations.sh", operation], cwd=root, check=False,
        env={**os.environ, "PATH": f"{tmp_path}:{os.environ['PATH']}", "COMMAND_LOG": str(log),
             "NETBOX_EXIT": str(netbox_code), "SOUL_ENV_FILE": str(root / "infra/production/production.env.example")},
    )
    assert proc.returncode == netbox_code
    calls = log.read_text().splitlines()
    assert "config --quiet" in calls[0]
    assert "run --rm --no-deps --build -T zabbix-poller python -m app.integrations_check zabbix" in calls[1]
    assert "run --rm --no-deps --build -T api python -m app.integrations_check netbox" in calls[2]
    assert any("up -d --build --wait" in call for call in calls) is wants_up
