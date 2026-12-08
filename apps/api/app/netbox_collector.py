"""Coleta somente leitura dos objetos do NetBox necessários ao plano."""

from __future__ import annotations

from typing import Any

from .netbox_client import NetBoxClient
from .netbox_plan import NetBoxDump, _dict, _site_id


def _id(value: Any) -> int | None:
    if isinstance(value, dict):
        return int(value["id"]) if value.get("id") is not None else None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _site_id_of(value: Any) -> int | None:
    return _site_id(value)


def _interface_device_id(interface: dict[str, Any]) -> int | None:
    return _id(_dict(interface.get("device")).get("id"))


def fetch_dump(client: NetBoxClient, selected_site_ids: set[int] | None = None) -> NetBoxDump:
    sites = client.sites()
    if selected_site_ids is not None:
        sites = [site for site in sites if _id(site.get("id")) in selected_site_ids]
    site_ids = {_id(site.get("id")) for site in sites if _id(site.get("id")) is not None}

    def selected(site_value: Any) -> bool:
        if selected_site_ids is None:
            return True
        site = _site_id_of(site_value)
        return site is not None and site in selected_site_ids

    locations = [item for item in client.locations() if selected(item.get("site"))]
    racks = [item for item in client.racks() if selected(item.get("site"))]
    prefixes = [item for item in client.prefixes() if selected(item.get("site"))]
    devices = [item for item in client.devices() if selected(item.get("site"))]
    device_ids = {_id(item.get("id")) for item in devices if _id(item.get("id")) is not None}

    interfaces: list[dict[str, Any]] = []
    for item in client.interfaces():
        device = _dict(item.get("device"))
        if _id(device.get("id")) in device_ids or selected(device.get("site")):
            interfaces.append(item)

    interface_ids = {_id(item.get("id")) for item in interfaces if _id(item.get("id")) is not None}
    ip_addresses = client.ip_addresses()
    cables = client.cables()

    return NetBoxDump(
        sites=sites,
        locations=locations,
        racks=racks,
        manufacturers=client.manufacturers(),
        device_types=client.device_types(),
        devices=devices,
        interfaces=interfaces,
        ip_addresses=ip_addresses,
        prefixes=prefixes,
        vlans=client.vlans(),
        cables=cables,
    )