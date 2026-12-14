"""Orquestração da integração somente leitura com o NetBox.

O módulo não guarda o token: ele é lido de NETBOX_TOKEN ou NETBOX_TOKEN_FILE a cada
cliente e nunca é registrado em respostas, logs de aplicação ou prévias.
"""

from __future__ import annotations

import os
from collections import Counter, defaultdict
from dataclasses import fields
from typing import Any, Iterator
from urllib.parse import urlsplit

from fastapi import HTTPException
from psycopg import Connection

from .netbox_client import (
    NetBoxClient,
    NetBoxError,
    ca_bundle_from_environment,
    token_from_environment,
)
from .netbox_collector import fetch_dump
from .netbox_plan import SyncOptions, build_plan, _object_id, _site_coordinates
from .netbox_sync import fingerprint, load_local, preview_token, save_preview
from .netbox_review import assess, dump_stamp, scoped_dump, location_blocked

MAX_SITES = 2000


class NetBoxConfigurationError(RuntimeError):
    """Falta URL, token, ou a URL não é aceita para a integração."""


def _settings() -> tuple[str, float, str | bool]:
    url = os.getenv("NETBOX_URL", "").strip()
    if not url:
        raise NetBoxConfigurationError("NETBOX_URL não configurada.")
    parsed = urlsplit(url)
    if parsed.scheme not in ("https", "http"):
        raise NetBoxConfigurationError("NETBOX_URL deve usar https:// (ou http:// somente em localhost).")
    if parsed.scheme == "http" and parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise NetBoxConfigurationError("Integração NetBox exige HTTPS fora de localhost.")
    try:
        timeout = float(os.getenv("NETBOX_TIMEOUT", "20"))
    except ValueError:
        timeout = 20.0
    if not 1 <= timeout <= 120:
        timeout = 20.0
    return url, timeout, ca_bundle_from_environment()


def build_client(*, timeout_limit: float | None = None) -> NetBoxClient:
    url, timeout, verify = _settings()
    if not token_from_environment():
        raise NetBoxConfigurationError("Token do NetBox não configurado (NETBOX_TOKEN ou NETBOX_TOKEN_FILE).")
    if timeout_limit is not None:
        timeout = min(timeout, timeout_limit)
    # A verificação de certificado é obrigatória. Não existe variável para desligá-la.
    return NetBoxClient(url, timeout=timeout, verify=verify or True)


def get_netbox_client() -> Iterator[NetBoxClient]:
    try:
        client = build_client()
    except (NetBoxConfigurationError, NetBoxError, ValueError) as error:
        raise HTTPException(503, str(error)) from None
    try:
        yield client
    finally:
        client.close()


def _normalized_site_ids(site_ids: list[int] | tuple[int, ...]) -> list[int]:
    return sorted({int(site) for site in site_ids if int(site) > 0})[:MAX_SITES]


def complete_dump(client):
    dump = fetch_dump(client)
    for f in fields(dump):
        records = getattr(dump, f.name)
        ids = [_object_id(row.get("id")) if isinstance(row, dict) else None for row in records]
        if any(rid is None or rid <= 0 for rid in ids) or len(ids) != len(set(ids)):
            raise NetBoxError("O inventário NetBox contém um identificador inválido ou repetido. Gere nova análise.")
    return dump


def create_preview(
    db: Connection,
    client: NetBoxClient,
    *,
    site_ids: list[int],
    include_racks: bool,
    include_device_types: bool,
    include_ips: bool,
    include_prefixes: bool,
    include_vlans: bool,
    include_connections: bool,
) -> dict[str, Any]:
    """Lê o NetBox, monta o plano e guarda a prévia sem aplicar nada."""
    selected = _normalized_site_ids(site_ids)
    options = SyncOptions(
        selected_site_ids=set(selected) or None,
        include_racks=include_racks,
        include_device_types=include_device_types,
        include_ips=include_ips,
        include_prefixes=include_prefixes,
        include_vlans=include_vlans,
        include_connections=include_connections,
    )
    # A complete read lets us distinguish a moved object from one absent
    # from the source. Only the requested scope is used to make changes.
    dump = complete_dump(client)
    origin = fingerprint({"url": client.base_url})
    local = load_local(db)
    if any(s.get("origin") != origin for s in local.review_snapshots.values()):
        raise NetBoxError("A instância NetBox configurada é diferente da revisada. Confira o vínculo da fonte antes de importar.")
    plan = build_plan(scoped_dump(dump, options.selected_site_ids), local, options)
    review = assess(plan, dump, local, options)
    parameters: dict[str, Any] = {
        "site_ids": selected or None,
        "location_policy": "source_required_v1",
        "remote_stamp": dump_stamp(dump, fingerprint),
        "origin": origin,
        "review": review,
        "include_racks": include_racks,
        "include_device_types": include_device_types,
        "include_ips": include_ips,
        "include_prefixes": include_prefixes,
        "include_vlans": include_vlans,
        "include_connections": include_connections,
    }
    token = preview_token(parameters, plan)
    preview_id = save_preview(db, parameters, plan, token)
    return {
        "preview_id": preview_id,
        "token": token,
        "parameters": parameters,
        "counts": plan.counts,
        "review": review,
        "link_count": sum(item.adopt_link for item in plan.items),
        "total": len(plan.items),
    }


def check_remote_preview(client: NetBoxClient, parameters: dict[str, Any]) -> None:
    origin = fingerprint({"url": client.base_url})
    if not parameters.get("remote_stamp") or origin != parameters.get("origin"):
        raise RuntimeError("A fonte da prévia não pode ser reconfirmada. Gere nova análise.")
    if parameters.get("location_policy") != "source_required_v1":
        raise RuntimeError("Prévia anterior à exigência de localização. Gere uma nova análise.")
    dump = complete_dump(client)
    if location_blocked(dump, parameters.get("site_ids")):
        raise RuntimeError("Informe latitude e longitude dos POPs no NetBox e gere nova análise.")
    if dump_stamp(dump, fingerprint) != parameters["remote_stamp"]:
        raise RuntimeError("O NetBox mudou depois da prévia. Gere nova análise.")


def site_overview(client: NetBoxClient) -> list[dict[str, Any]]:
    """Resumo dos POPs para seleção, sem alterar nada no NetBox."""
    sites = client.sites()
    devices = client.devices()
    racks = client.racks()
    prefixes = client.prefixes()

    def site_id(value: Any) -> int | None:
        if isinstance(value, dict):
            value = value.get("id")
        try:
            return int(value) if value is not None else None
        except (TypeError, ValueError):
            return None

    device_counts: Counter[int] = Counter()
    for device in devices:
        if (site := site_id(_device_site(device))) is not None:
            device_counts[site] += 1
    rack_counts: Counter[int] = Counter()
    for rack in racks:
        if (site := site_id(_device_site(rack))) is not None:
            rack_counts[site] += 1
    prefix_counts: Counter[int] = Counter()
    vlan_sites: dict[int, set[int]] = defaultdict(set)
    for prefix in prefixes:
        site = site_id(_device_site(prefix))
        if site is None:
            continue
        prefix_counts[site] += 1
        vlan = prefix.get("vlan")
        vlan_id = (vlan or {}).get("id") if isinstance(vlan, dict) else None
        if vlan_id is not None:
            try:
                vlan_sites[site].add(int(vlan_id))
            except (TypeError, ValueError):
                pass

    rows: list[dict[str, Any]] = []
    for site in sites[:MAX_SITES]:
        site_id_value = site_id(site)
        if site_id_value is None:
            continue
        rows.append({
            "id": site_id_value,
            "name": site.get("name") or f"Site {site_id_value}",
            "slug": site.get("slug") or "",
            "has_valid_location": _site_coordinates(site) is not None,
            "devices": device_counts.get(site_id_value, 0),
            "racks": rack_counts.get(site_id_value, 0),
            "prefixes": prefix_counts.get(site_id_value, 0),
            "vlans": len(vlan_sites.get(site_id_value, ())),
        })
    rows.sort(key=lambda row: (str(row["name"]).lower(), row["id"]))
    return rows


def _device_site(value: Any) -> Any:
    if not isinstance(value, dict):
        return value
    return value.get("site")