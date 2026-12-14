"""Local synthetic checks; no provider or VM access."""

import hashlib
import os
import shutil
import ssl
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError, URLError

import pytest

from app import integrations_check, zabbix_pilot
from app.db import connect_database
from app.zabbix_client import ZabbixClient, ZabbixError, endpoint_for
from app.zabbix_sync import collect
from app.zabbix_worker import sync_once
from test_zabbix import fake_zabbix


@pytest.fixture
def fake_https(tmp_path):
    if not shutil.which("openssl"):
        pytest.skip("OpenSSL necessário para a CA efêmera de teste.")
    key, cert, token = (tmp_path / name for name in ("key.pem", "ca.pem", "token"))
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=fictitious.example.test", "-addext", "subjectAltName=IP:127.0.0.1",
                    "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
    token.write_text("fictitious-test-token")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    with fake_zabbix("8.0.0", tls=context) as (url, calls):
        yield url, calls, cert, token


def setup_env(monkeypatch, fake_https):
    url, calls, ca, token = fake_https
    for k, v in {"ZABBIX_URL": url, "ZABBIX_CA_FILE": str(ca), "ZABBIX_TOKEN_FILE": str(token),
                 "ZABBIX_GROUP_IDS": "7", "SOUL_ZABBIX_MODE": "live",
                 "SOUL_ZABBIX_REQUIRE_GROUPS": "true", "no_proxy": "*", "NO_PROXY": "*"}.items():
        monkeypatch.setenv(k, v)
    return url, calls


def test_network_is_tls_verified_and_never_sends_token(monkeypatch, fake_https):
    url, calls = setup_env(monkeypatch, fake_https)
    assert "Zabbix 8.0.0" in zabbix_pilot.network_check()
    assert len(calls) == 1 and calls[0][0] == "apiinfo.version"
    assert calls[0][2] is None and "auth" not in calls[0][1]
    monkeypatch.setenv("ZABBIX_URL", url.replace("127.0.0.1", "localhost"))
    with pytest.raises(ZabbixError, match="Certificado"):
        zabbix_pilot.network_check()
    assert len(calls) == 1
    monkeypatch.setenv("ZABBIX_URL", url.replace("https:", "http:"))
    with pytest.raises(integrations_check.CheckError, match="HTTPS"):
        zabbix_pilot.network_check()



@pytest.mark.parametrize("error,message", [
    (URLError(ssl.SSLError("TLS handshake fictício")), "negociar HTTPS"),
    (HTTPError("https://zabbix.example.test", 403, "fictício", None, None), "Acesso HTTP recusado"),
    (HTTPError("https://zabbix.example.test", 302, "fictício", None, None), "redirecionado"),
])
def test_safe_network_errors_do_not_reveal_remote_response(monkeypatch, error, message):
    client = ZabbixClient("https://zabbix.example.test", "fictitious-test-token")
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setattr(client.opener, "open", fail)
    with pytest.raises(ZabbixError, match=message) as caught:
        client.call("apiinfo.version")
    assert "fictitious" not in str(caught.value) and "example.test" not in str(caught.value)


def test_check_uses_only_scoped_read_methods(monkeypatch, fake_https):
    _, calls = setup_env(monkeypatch, fake_https)
    assert integrations_check.check_zabbix(require_enabled_item=True).startswith("Zabbix OK")
    assert [c[0] for c in calls] == ["apiinfo.version", "hostgroup.get", "host.get",
                                      "item.get", "problem.get", "trigger.get"]
    assert calls[2][1]["params"]["monitored_hosts"]
    assert calls[2][1]["params"]["with_monitored_items"]
    assert calls[3][1]["params"]["monitored"]
    assert all(c[2] == "Bearer fictitious-test-token" for c in calls[1:])


@pytest.mark.parametrize("groups,hosts,expected", [
    ([], [], "Escopo"),
    ([{"groupid": "7", "name": "Teste"}], [], "Hosts"),
    ([{"groupid": "7", "name": "Teste"}], [{"hostid": "1", "host": "fake",
       "name": "Teste", "status": "0", "interfaces": [], "hostgroups": [{"groupid": "8"}],
       "parentTemplates": []}], "Hosts"),
])
def test_required_scope_refuses_empty_or_out_of_scope_snapshot(groups, hosts, expected):
    class Client:
        version = (8, 0)
        def call(self, method, params):
            assert method in ("hostgroup.get", "host.get"), "Não deve coletar fora do escopo."
            return groups if method == "hostgroup.get" else hosts

    with pytest.raises(ZabbixError, match=expected):
        collect(Client(), 1000, ["7"], require_scope=True)


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável.")
def test_real_cache_status_and_scope_loss_preserve_last_snapshot(monkeypatch, fake_https):
    url, calls = setup_env(monkeypatch, fake_https)
    now = int(time.time())
    try:
        sync_once("live")
        with connect_database() as db:
            result = zabbix_pilot.status(db, since=now)
            assert "1 hosts monitorados" in result
            assert "1 itens ativos/suportados" in result
            assert "0 amostras numéricas" in result  # fake sample is intentionally stale
        with connect_database() as db:
            with pytest.raises(integrations_check.CheckError, match="recente"):
                zabbix_pilot.status(db, since=now + 30)
        monkeypatch.setenv("ZABBIX_GROUP_IDS", "8")
        sync_once("live")
        with connect_database() as db:
            sync = db.execute("SELECT mode,last_success,failure FROM noc.zabbix_sync").fetchone()
            assert sync["mode"] == "live" and sync["last_success"] >= now and sync["failure"]
            prefix = "live:" + hashlib.sha256(endpoint_for(url).encode()).hexdigest()[:16] + ":"
            assert db.execute("SELECT id FROM noc.zabbix_host").fetchone()["id"] == prefix + "2"
        with connect_database() as db:
            with pytest.raises(integrations_check.CheckError, match="recente"):
                zabbix_pilot.status(db)
    finally:
        sync_once("demo")


@pytest.fixture
def fake_install(tmp_path):
    root = Path(__file__).resolve().parents[3]
    (tmp_path / "scripts").mkdir()
    (tmp_path / "infra/integrations").mkdir(parents=True)
    for file in ("scripts/zabbix-pilot.sh", "infra/integrations/zabbix-pilot.env.example",
                 "compose.yaml", "compose.zabbix-pilot.yaml"):
        shutil.copy(root / file, tmp_path / file)
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "-c", "user.name=Test", "-c", "user.email=test@example.test",
                    "commit", "--allow-empty", "-qm", "fixture"], check=True)
    fake = tmp_path / "bin"
    fake.mkdir()
    docker = fake / "docker"
    docker.write_text("""#!/bin/bash
echo "$*" >> "$COMMAND_LOG"
repo="$REPO"
case "$*" in
info*) echo 28.0 ;;
*'config --quiet'*) ;;
*'ps -aq'*'service=api'*) echo aaaaaaaaaaaa ;;
*'ps -aq'*'service=postgres'*) echo bbbbbbbbbbbb ;;
*'ps -aq'*'service=zabbix-poller'*) [ ! -f "$REPO/started" ] || echo cccccccccccc ;;
*'ps -q'*'service=zabbix-poller'*) [ ! -f "$REPO/duplicate" ] || echo dddddddddddd ;;
*'ps -q'*'service=incident-worker'*) [ ! -f "$REPO/incidents" ] || echo eeeeeeeeeeee ;;
*'inspect'*'working_dir'*) echo "$repo" ;;
*'inspect'*'project.config_files'*cccccccccccc) echo "$repo/compose.yaml,$repo/compose.zabbix-pilot.yaml" ;;
*'inspect'*'project.config_files'*) echo "$repo/compose.yaml" ;;
*'inspect'*'range .Mounts'*) echo "${VOLUME:-soul-maps-noc-limpo_postgres_data}" ;;
*'inspect'*'.State.Health.Status'*) echo healthy ;;
*'inspect'*'.State.Running'*) echo true ;;
*' build zabbix-poller'*) ;;
*'app.zabbix_pilot network'*) exit "${NETWORK_EXIT:-0}" ;;
*'app.zabbix_pilot check'*) exit "${CHECK_EXIT:-0}" ;;
*'up -d --no-deps --no-build zabbix-poller'*) touch "$REPO/started" ;;
*'app.zabbix_pilot status'*) ;;
*'stop zabbix-poller'*) rm -f "$REPO/started" ;;
*) echo 'Unexpected command' >&2; exit 98 ;;
esac
exit 0
""")
    docker.chmod(0o700)
    log = tmp_path / "log"
    env = {**os.environ, "PATH": f"{fake}:{os.environ['PATH']}", "SOUL_VM_PROJECT": "soul-maps-noc-limpo",
           "SOUL_DOCKER_SUDO": "0", "REPO": str(tmp_path), "COMMAND_LOG": str(log)}
    def run(action, **values):
        return subprocess.run(["bash", "scripts/zabbix-pilot.sh", action], cwd=tmp_path,
                              env={**env, **values}, capture_output=True, text=True)
    return tmp_path, log, run


def test_prepare_never_overwrites_existing_settings(fake_install):
    root, log, run = fake_install
    assert run("--prepare").returncode == 0
    config = root / ".env.zabbix-pilot"
    config.write_text("ZABBIX_URL=https://zabbix.example.test/zabbix\n")
    assert run("--prepare").returncode == 0
    assert config.read_text() == "ZABBIX_URL=https://zabbix.example.test/zabbix\n"
    assert not log.exists()


@pytest.mark.parametrize("action,params,returncode,started", [
    ("--network", {}, 0, False),
    ("--check", {}, 0, False),
    ("--start", {"NETWORK_EXIT": "1"}, 1, False),
    ("--start", {"CHECK_EXIT": "1"}, 1, False),
    ("--start", {"VOLUME": "wrong_volume"}, 1, False),
    ("--start", {}, 0, True),
])
def test_activation_only_after_network_and_auth_checks(fake_install, action, params, returncode, started):
    root, log, run = fake_install
    assert run("--prepare").returncode == 0
    result = run(action, **params)
    assert result.returncode == returncode, result.stdout + result.stderr
    commands = log.read_text()
    assert ("up -d --no-deps --no-build zabbix-poller" in commands) is started
    assert not any(cmd in commands for cmd in ("down -v", "up -d --build", "inventory-migrate", "incident-worker python"))
    if started:
        assert commands.index("app.zabbix_pilot network") < commands.index("app.zabbix_pilot check") < commands.index("up -d")
        assert run("--status").returncode == 0
        assert run("--stop").returncode == 0
        assert not (root / "started").exists()


@pytest.mark.parametrize("blocker", ["duplicate", "incidents"])
def test_start_refuses_duplicate_collector_or_incident_worker(fake_install, blocker):
    root, log, run = fake_install
    assert run("--prepare").returncode == 0
    (root / blocker).touch()
    result = run("--start")
    assert result.returncode == 1
    assert "build zabbix-poller" not in log.read_text()
