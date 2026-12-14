"""Operator probes of configured read-only integrations; no remote payloads in replies."""
from __future__ import annotations

import os
import ssl
from datetime import UTC, datetime, timedelta
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from urllib.error import HTTPError, URLError

import httpx
import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection

from .db import database
from .integrations_check import CheckError, require_https
from .netbox_client import NetBoxAuthError, NetBoxClient, NetBoxError, NetBoxNotFoundError
from .netbox_service import NetBoxConfigurationError, build_client
from .radius import SessionQuery, normalize
from .radius_sources import SOURCES
from .zabbix_client import ZabbixClient, ZabbixError, group_ids_from_env

router = APIRouter(prefix="/api/v1/integrations", tags=["Central de integrações"])
Database = Annotated[Connection, Depends(database, scope="function")]
Source = Literal["zabbix", "netbox", "radius"]

_MESSAGES = {
    "ok": "Leitura de teste concluída. Isso não confirma todos os vínculos do inventário.",
    "disabled": "Teste externo desabilitado na configuração da API.",
    "demo": "Fonte fictícia selecionada. Nenhum acesso externo foi testado.",
    "configuration": "Confira a configuração da fonte e seus arquivos de segredo na VM.",
    "tls": "Confira HTTPS, o nome no certificado e a CA confiável da fonte. Não desative a validação.",
    "permission": "Confira o token ou usuário e as permissões de leitura da fonte.",
    "connection": "Não foi possível conectar. Confira DNS, rede, rota, porta e disponibilidade.",
    "scope": "Nenhum registro piloto visível ou escopo incompleto. Confira seleção e permissões.",
    "response": "A fonte não retornou o formato esperado. Confira a versão e o contrato da integração.",
}
_probe_lock = Lock()
_active: set[str] = set()
_last: dict[str, float] = {}


def zabbix_probe():
    if os.getenv("SOUL_ZABBIX_MODE") == "demo":
        return "demo"
    if os.getenv("SOUL_ZABBIX_UI_PROBE") != "true":
        return "disabled"
    require_https("ZABBIX_URL")
    groups = group_ids_from_env(required=True)
    client = ZabbixClient.from_env(timeout=4)
    visible = client.call("hostgroup.get", {"groupids": groups, "output": ["groupid"]})
    if {str(group.get("groupid")) for group in visible} != set(groups):
        return "scope"
    hosts = client.call("host.get", {"groupids": groups, "output": ["hostid"], "limit": 1})
    if not hosts or not hosts[0].get("hostid"):
        return "scope"
    client.call("item.get", {"hostids": [hosts[0]["hostid"]], "output": ["itemid"], "limit": 1})
    return "ok"


def netbox_probe():
    require_https("NETBOX_URL")
    with build_client(timeout_limit=4) as client:
        client.check_inventory_access(resources=("sites", "devices", "interfaces"))
    return "ok"


def radius_probe():
    mode = os.getenv("SOUL_RADIUS_SOURCE", "disabled")
    if mode in ("disabled", "demo"):
        return mode
    if mode not in SOURCES:
        return "configuration"
    freshness = int(os.getenv("SOUL_RADIUS_MAX_AGE_SECONDS", "900"))
    if not 1 <= freshness <= 86400 * 365:
        return "configuration"
    cutoff = datetime.now(UTC) - timedelta(seconds=freshness)
    # One bounded, unfiltered, read-only accounting sample. Never return the row.
    rows = SOURCES[mode](SessionQuery(active=False, limit=1), 1, cutoff)
    if not rows:
        return "scope"
    normalize(rows[0], cutoff, datetime.now(UTC))
    return "ok"


def failure_category(error: Exception) -> str:
    # Inspect typed and wrapped failures only; do not log or echo external errors.
    for cause in _causes(error):
        if isinstance(cause, ssl.SSLError) or isinstance(cause, URLError) and isinstance(cause.reason, ssl.SSLError):
            return "tls"
        if isinstance(cause, httpx.ConnectError) and NetBoxClient._is_tls_failure(cause):
            return "tls"
        if isinstance(cause, NetBoxAuthError) or isinstance(cause, HTTPError) and cause.code in (401, 403):
            return "permission"
        if str(getattr(cause, "sqlstate", "") or "").startswith("28") or getattr(cause, "sqlstate", None) == "42501":
            return "permission"
        if type(cause).__module__.startswith("pymysql.") and cause.args and cause.args[0] in (1044, 1045, 1142):
            return "permission"
        if isinstance(cause, (CheckError, NetBoxConfigurationError, FileNotFoundError, PermissionError)):
            return "configuration"
        if isinstance(cause, NetBoxNotFoundError):
            return "response"
        if isinstance(cause, (NetBoxError, ZabbixError)):
            detail = str(cause)
            if ("Configure" in detail or "Defina" in detail or "arquivo de token" in detail
                    or "ZABBIX_GROUP_IDS" in detail):
                return "configuration"
            if "Nenhum POP visível" in detail:
                return "scope"
            if "Certificado HTTPS" in detail:
                return "tls"
            if detail.startswith("Zabbix recusou") and "apiinfo.version" not in detail:
                # Verify underlying network/TLS exceptions before using this fallback.
                return "permission"
        if isinstance(cause, (URLError, httpx.NetworkError, httpx.TimeoutException, TimeoutError, ConnectionError)):
            return "connection"
        if isinstance(cause, psycopg.OperationalError):
            detail = str(cause).casefold()
            if "certificate" in detail or "ssl error" in detail:
                return "tls"
            if "authentication failed" in detail or "password" in detail:
                return "permission"
            return "connection"
        if type(cause).__module__.startswith("pymysql.") and cause.args and cause.args[0] in (2002, 2003, 2006, 2013):
            return "connection"
    if isinstance(error, ZabbixError) and str(error).startswith("Falha de conexão"):
        return "connection"
    return "response"


def _causes(error):
    pending = [error]
    seen = set()
    while pending and len(seen) < 12:
        cause = pending.pop()
        if not isinstance(cause, BaseException) or id(cause) in seen:
            continue
        seen.add(id(cause))
        yield cause
        pending.extend([cause.__context__, cause.__cause__])


@router.post("/{source}/test")
def test_source(source: Source):
    with _probe_lock:
        if source in _active or monotonic() - _last.get(source, -60) < 6:
            raise HTTPException(429, "Aguarde antes de repetir o teste desta fonte.")
        _active.add(source)
    try:
        probe = {"zabbix": zabbix_probe, "netbox": netbox_probe, "radius": radius_probe}[source]
        try:
            result = probe()
        except Exception as error:
            result = failure_category(error)
    finally:
        with _probe_lock:
            _active.discard(source)
            _last[source] = monotonic()
    return {"source": source, "result": result, "message": _MESSAGES[result],
            "checked_at": datetime.now(UTC)}


_UNCONFIRMED = """
    SELECT a.id, a.code, COALESCE(a.name, a.code) AS name, a.kind,
           s.code AS site_code, z.n AS zabbix_links, n.n AS netbox_links,
           COALESCE(z.visible, false) AS zabbix_visible
    FROM noc.asset a
    LEFT JOIN noc.site s ON s.id = a.site_id AND s.deleted_at IS NULL
    CROSS JOIN LATERAL (
        SELECT count(*) AS n, bool_and(h.monitored IS TRUE) AS visible
        FROM noc.external_reference x
        JOIN noc.integration_source src ON src.id = x.source_id AND src.code = 'ZABBIX-NOC'
        LEFT JOIN noc.zabbix_host h ON h.id = x.external_key
        WHERE x.asset_id = a.id AND x.object_kind = 'host'
    ) z
    CROSS JOIN LATERAL (
        SELECT count(*) AS n FROM noc.netbox_object o
        WHERE o.local_kind = 'asset' AND o.local_id = a.id AND o.object_type = 'device'
          AND o.last_action <> 'conflict'
    ) n
    WHERE a.deleted_at IS NULL AND a.kind IN ('olt','switch','router','server')
      AND a.id > %s AND (%s::bigint IS NULL OR a.site_id = %s)
      AND (z.n <> 1 OR NOT COALESCE(z.visible, false) OR n.n <> 1)
    ORDER BY a.id LIMIT %s
"""


@router.get("/unconfirmed-equipment")
def unconfirmed_equipment(
    db: Database,
    after: Annotated[int, Query(ge=0, le=2**63 - 1)] = 0,
    site_id: Annotated[int | None, Query(gt=0, le=2**63 - 1)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    sync = db.execute("SELECT mode, last_success FROM noc.zabbix_sync WHERE singleton").fetchone() or {}
    rows = db.execute(_UNCONFIRMED, (after, site_id, site_id, limit + 1)).fetchall()
    return {"items": rows[:limit], "next": rows[limit - 1]["id"] if len(rows) > limit else None,
            "zabbix": {"mode": sync.get("mode"), "last_success": sync.get("last_success")}}
