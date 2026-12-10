"""Planejamento puro da sincronização NetBox (sem banco e sem I/O).

Regras deliberadas:

- nunca remove registros locais;
- nunca sobrescreve campo local já preenchido;
- exige coordenada para criar site/equipamento no GIS;
- usa IDs do NetBox como chave de idempotência;
- separa criação, atualização de campos vazios, preservação e conflito.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from .netbox_rack_plan import add_placements


@dataclass
class PlanItem:
    object_type: str
    netbox_id: int
    action: str
    title: str
    detail: str = ""
    local_id: int | None = None
    payload: dict[str, Any] = field(default_factory=dict)
    fields: dict[str, Any] = field(default_factory=dict)
    conflicts: list[str] = field(default_factory=list)


@dataclass
class Plan:
    items: list[PlanItem]
    parameters: dict[str, Any] = field(default_factory=dict)

    @property
    def counts(self) -> dict[str, int]:
        counts = Counter(item.action for item in self.items)
        return {action: counts.get(action, 0) for action in ("create", "update", "skip", "conflict")}

    def to_data(self) -> list[dict[str, Any]]:
        return [
            {
                "object_type": item.object_type,
                "netbox_id": item.netbox_id,
                "action": item.action,
                "title": item.title,
                "detail": item.detail,
                "local_id": item.local_id,
                "payload": item.payload,
                "fields": item.fields,
                "conflicts": item.conflicts,
            }
            for item in self.items
        ]

    def to_json(self) -> str:
        return json.dumps(self.to_data(), ensure_ascii=False, default=str)

    def canonical(self) -> str:
        return json.dumps(self.to_data(), sort_keys=True, default=str)


@dataclass
class NetBoxDump:
    sites: list[dict[str, Any]] = field(default_factory=list)
    locations: list[dict[str, Any]] = field(default_factory=list)
    racks: list[dict[str, Any]] = field(default_factory=list)
    manufacturers: list[dict[str, Any]] = field(default_factory=list)
    device_types: list[dict[str, Any]] = field(default_factory=list)
    devices: list[dict[str, Any]] = field(default_factory=list)
    interfaces: list[dict[str, Any]] = field(default_factory=list)
    ip_addresses: list[dict[str, Any]] = field(default_factory=list)
    prefixes: list[dict[str, Any]] = field(default_factory=list)
    vlans: list[dict[str, Any]] = field(default_factory=list)
    cables: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class LocalState:
    sites: list[dict[str, Any]] = field(default_factory=list)
    assets: list[dict[str, Any]] = field(default_factory=list)
    ports: list[dict[str, Any]] = field(default_factory=list)
    templates: list[dict[str, Any]] = field(default_factory=list)
    objects: dict[tuple[str, int], tuple[str | None, int | None]] = field(default_factory=dict)
    zabbix_hosts: list[dict[str, Any]] = field(default_factory=list)
    rack_layouts: dict[int, dict[str, Any]] = field(default_factory=dict)
    rack_placements: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class SyncOptions:
    selected_site_ids: set[int] | None = None
    include_racks: bool = True
    include_device_types: bool = True
    include_ips: bool = True
    include_prefixes: bool = True
    include_vlans: bool = True
    include_connections: bool = True
    assign_ip_addresses: bool = True


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str:
    return str(value).strip() if value is not None else ""


def _choice(value: Any) -> str:
    """Nome de um escopo que o NetBox pode devolver como string ou objeto."""
    if isinstance(value, dict):
        return _text(value.get("name") or value.get("value") or value.get("slug"))
    return _text(value)


def _number(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _slug(value: str, fallback: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or fallback


def _site_id(value: Any) -> int | None:
    if isinstance(value, dict):
        return _number(value.get("id"))
    return _number(value)


def _object_id(value: Any) -> int | None:
    if isinstance(value, dict):
        return _number(value.get("id"))
    return _number(value)


def _site_name(value: Any) -> str:
    site = _dict(value)
    return _text(site.get("name")) or _text(site.get("slug"))


def _device_type(device: dict[str, Any]) -> dict[str, Any]:
    return _dict(device.get("device_type"))


def _manufacturer(device_type: dict[str, Any]) -> dict[str, Any]:
    return _dict(device_type.get("manufacturer"))


def _device_role(device: dict[str, Any]) -> str:
    role = _dict(device.get("device_role"))
    return _text(role.get("name") or role.get("slug"))


def _device_kind(device: dict[str, Any]) -> str | None:
    dtype = _device_type(device)
    model = _text(dtype.get("model"))
    manufacturer = _text(_manufacturer(dtype).get("name"))
    role = _device_role(device)
    text = f"{device.get('name', '')} {role} {model} {manufacturer}".lower()
    if "dio" in text or "distribution frame" in text or "patch panel" in text:
        return "odf"
    if "onu" in text or "optical network terminal" in text:
        return "ont"
    if "olt" in text:
        return "olt"
    if "router" in text or "firewall" in text or "gateway" in text:
        return "router"
    if "switch" in text:
        return "switch"
    if re.search(r"\b(?:server|servidor)\b", text):
        return "server"
    if "splitter" in text or "divisor" in text:
        return "splitter"
    if "cto" in text:
        return "cto"
    if "splice" in text or "emenda" in text:
        return "splice"
    return None


def _interface_kind(interface: dict[str, Any]) -> str:
    type_value = _dict(interface.get("type"))
    label = _text(type_value.get("label") or type_value.get("value") or interface.get("name"))
    low = f"{label} {_text(type_value.get('value'))}".lower()
    optical_markers = (
        "fiber", "optical", "lun", "pon", "gpon", "xgs", "base-x", "base-lx", "base-sx",
        "base-ux", "1000base-lx", "1000base-sx", "10gbase-lr", "10gbase-er",
        "25gbase-sr", "40gbase-fr", "100gbase-fr",
    )
    if any(marker in low for marker in optical_markers):
        return "optical"
    return "ethernet"


def _primary_ip(device: dict[str, Any]) -> str | None:
    for key in ("primary_ip", "primary_ip4", "primary_ip6"):
        value = _dict(device.get(key))
        if value.get("address"):
            return _text(value.get("address"))
    return None


def _assigned_interface_id(ip: dict[str, Any]) -> int | None:
    assigned = _dict(ip.get("assigned_object"))
    if not assigned:
        return None
    value = _dict(assigned.get("interface"))
    if value.get("id") is not None:
        return _number(value.get("id"))
    obj = _dict(assigned.get("object"))
    if "interface" in _text(assigned.get("object_type") or obj.get("object_type")):
        return _number(obj.get("id"))
    return None


def _assigned_device_id(ip: dict[str, Any]) -> int | None:
    assigned = _dict(ip.get("assigned_object"))
    if not assigned:
        return None
    value = _dict(assigned.get("device"))
    if value.get("id") is not None and "device" in _text(assigned.get("object_type") or value.get("object_type")):
        return _number(value.get("id"))
    obj = _dict(assigned.get("object"))
    if "device" in _text(assigned.get("object_type") or obj.get("object_type")):
        return _number(obj.get("id"))
    return None


def _site_coordinates(site: dict[str, Any]) -> tuple[float, float] | None:
    latitude = site.get("latitude")
    longitude = site.get("longitude")
    if latitude is None or longitude is None:
        return None
    try:
        lat, lon = float(latitude), float(longitude)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    return lon, lat


def build_plan(dump: NetBoxDump, local: LocalState, options: SyncOptions) -> Plan:
    """Monta o plano de importação a partir dos dados lidos e do estado local."""
    items: list[PlanItem] = []
    used_codes = {_text(site.get("code")).upper() for site in local.sites}
    used_codes.update(_text(asset.get("code")).upper() for asset in local.assets)

    def unique_code(base: str, netbox_id: int) -> str:
        code = _slug(base, f"nb-{netbox_id}")
        candidate = code
        suffix = 2
        while candidate in used_codes:
            candidate = f"{code}-{suffix}"
            suffix += 1
        used_codes.add(candidate)
        return candidate

    site_by_id = {_number(s.get("id")): s for s in dump.sites if _number(s.get("id")) is not None}
    local_sites = {s["id"]: s for s in local.sites}

    def site_record(site_id: int | None) -> dict[str, Any]:
        return site_by_id.get(site_id, {})

    def site_selected(site_id: int | None) -> bool:
        return options.selected_site_ids is None or (site_id is not None and site_id in options.selected_site_ids)

    def mapped(object_type: str, netbox_id: int | None) -> tuple[str | None, int | None] | None:
        if netbox_id is None:
            return None
        return local.objects.get((object_type, netbox_id))

    def add(object_type: str, netbox_id: int, action: str, title: str, **kwargs: Any) -> None:
        items.append(PlanItem(object_type, netbox_id, action, title, **kwargs))

    def find_site(code: str, name: str) -> dict[str, Any] | None:
        for site in local.sites:
            if _text(site.get("code")).lower() == code.lower() or _text(site.get("name")).lower() == name.lower():
                return site
        return None

    # Sites (POPs)
    for site in dump.sites:
        site_id = _number(site.get("id"))
        if site_id is None or not site_selected(site_id):
            continue
        existing = mapped("site", site_id)
        name = _site_name(site) or f"Site {site_id}"
        if existing:
            add("site", site_id, "skip", name, local_id=existing[1])
            continue
        local_site = find_site(_slug(name, f"nb-{site_id}"), name)
        if local_site:
            add("site", site_id, "skip", name, local_id=_number(local_site.get("id")),
                detail="Já existe um POP local com o mesmo nome ou código.")
            continue
        coords = _site_coordinates(site)
        if coords is None:
            add("site", site_id, "conflict", name, detail="O site NetBox não tem latitude/longitude válida.",
                conflicts=["sem_coordenadas"])
            continue
        add("site", site_id, "create", name, payload={
            "code": unique_code(_slug(name, f"nb-{site_id}"), site_id),
            "name": name, "longitude": coords[0], "latitude": coords[1],
        })

    # Locais e racks (registro / GIS)
    for location in dump.locations:
        location_id = _number(location.get("id"))
        location_site = _site_id(_dict(location.get("site")).get("id"))
        if location_id is None or not site_selected(location_site):
            continue
        existing = mapped("location", location_id)
        if existing:
            add("location", location_id, "skip", _text(location.get("name")) or "Local",
                local_id=existing[1], detail="Já existe no inventário local.")
            continue
        add("location", location_id, "create", _text(location.get("name")) or "Local",
            payload={"name": _text(location.get("name"))})

    site_items = {item.netbox_id: item for item in items if item.object_type == "site"}
    def site_coords(site_id):
        item = site_items.get(site_id)
        return _site_coordinates(site_record(site_id)) or _site_coordinates(
            local_sites.get(item.local_id, {}) if item else {},
        )

    local_racks = {asset["id"]: asset for asset in local.assets if asset["kind"] == "rack"}
    claimed_racks = {record[1] for (kind, _), record in local.objects.items()
                     if kind == "rack" and record[0] == "asset"}
    for rack in dump.racks if options.include_racks else []:
        rack_id = _number(rack.get("id"))
        site_id = _object_id(rack.get("site"))
        if rack_id is None or not site_selected(site_id):
            continue
        existing = mapped("rack", rack_id)
        name = _text(rack.get("name")) or f"Rack {rack_id}"
        u_height = _number(rack.get("u_height")) or 0
        start = _number(rack.get("starting_unit", 1))
        if not 1 <= u_height <= 60 or start is None or not 0 <= start <= 999:
            add("rack", rack_id, "conflict", name, detail="Altura ou unidade inicial do rack fora dos limites do inventário.",
                conflicts=["sem_altura" if u_height <= 0 else "medidas_nao_suportadas"])
            continue
        pop = site_items.get(site_id)
        if pop is None or pop.action == "conflict":
            add("rack", rack_id, "conflict", name, detail="O POP do rack não está disponível no plano.",
                conflicts=["pop_indisponivel"])
            continue
        coords = site_coords(site_id)
        payload = {"kind": "rack", "site_netbox_id": site_id, "name": name,
                   "u_height": u_height, "capacity": u_height, "slot_count": u_height,
                   "start_unit": start, "descending": rack.get("desc_units") is True}
        linked = existing[1] if existing and existing[0] == "asset" else None
        if linked is None and pop.local_id is not None:
            candidates = [a for a in local_racks.values() if a.get("site_id") == pop.local_id
                          and name.casefold() in (_text(a.get("name")).casefold(), _text(a.get("code")).casefold())]
            if len(candidates) > 1 or (candidates and candidates[0]["id"] in claimed_racks):
                add("rack", rack_id, "conflict", name, detail="O rack local é ambíguo ou já tem outro vínculo.",
                    conflicts=["rack_ambiguo"])
                continue
            if candidates:
                linked = candidates[0]["id"]
                claimed_racks.add(linked)
        if linked is not None:
            asset = local_racks.get(linked)
            if not asset or asset.get("site_id") != pop.local_id or asset.get("slot_count") != u_height:
                add("rack", rack_id, "conflict", name, detail="Rack local ausente, em outro POP ou com altura diferente.",
                    conflicts=["rack_local_divergente"])
                continue
            if any(p["rack_id"] == linked and p["unit"] is not None
                   and (p["unit"] < start or p["unit"] + p["height"] > start + u_height)
                   for p in local.rack_placements):
                add("rack", rack_id, "conflict", name, detail="A nova numeração deixa posições já importadas fora do rack.",
                    conflicts=["numeracao_local"])
                continue
            saved = local.rack_layouts.get(linked, {})
            same = all(saved.get(field) == payload[field] for field in ("start_unit", "descending"))
            add("rack", rack_id, "skip" if same and existing and existing[0] == "asset" else "update", name,
                local_id=linked, detail="Rack local preservado; desenho da elevação lido do NetBox.", payload=payload)
        elif coords is not None:
            add("rack", rack_id, "create", name, payload={**payload,
                "code": unique_code(f"RK-{name}", rack_id), "longitude": coords[0], "latitude": coords[1]})
        else:
            add("rack", rack_id, "conflict", name, detail="Não há coordenadas para cadastrar o rack.",
                conflicts=["sem_coordenadas"])

    for manufacturer in dump.manufacturers:
        manufacturer_id = _number(manufacturer.get("id"))
        if manufacturer_id is None:
            continue
        existing = mapped("manufacturer", manufacturer_id)
        name = _text(manufacturer.get("name")) or f"Fabricante {manufacturer_id}"
        if existing:
            add("manufacturer", manufacturer_id, "skip", name, local_id=existing[1],
                detail="Já existe no inventário local.")
            continue
        add("manufacturer", manufacturer_id, "create", name, payload={"name": name})

    # Modelos de equipamento (registro; não sobrescreve o catálogo local)
    templates_by_identity = {
        (_text(t.get("vendor")).lower(), _text(t.get("model")).lower()): t for t in local.templates
    }
    for device_type in dump.device_types:
        dtype_id = _number(device_type.get("id"))
        if dtype_id is None:
            continue
        existing = mapped("device_type", dtype_id)
        manufacturer = _manufacturer(device_type)
        vendor = _text(manufacturer.get("name"))
        model = _text(device_type.get("model")) or f"Modelo {dtype_id}"
        if existing:
            add("device_type", dtype_id, "skip", model, local_id=existing[1],
                detail="Já existe no inventário local.")
            continue
        matched = templates_by_identity.get((vendor.lower(), model.lower()))
        add("device_type", dtype_id, "create", model, payload={
            "manufacturer": vendor, "model": model,
            "local_template_id": _number(matched.get("id")) if matched else None,
        })

    # Equipamentos
    devices_by_id = {_number(device.get("id")): device for device in dump.devices if _number(device.get("id")) is not None}
    device_local_ids: dict[int, int | None] = {}
    for device in dump.devices:
        device_id = _number(device.get("id"))
        if device_id is None:
            continue
        site = _dict(device.get("site"))
        if device_id is None or not site_selected(_site_id(site.get("id"))):
            continue
        existing = mapped("device", device_id)
        name = _text(device.get("name")) or f"Dispositivo {device_id}"
        if existing:
            add("device", device_id, "skip", name, local_id=existing[1],
                detail="Já existe no inventário.")
            continue
        coords = site_coords(_site_id(site.get("id")))
        if coords is None:
            add("device", device_id, "conflict", name, detail="O equipamento não está em um site com coordenadas.",
                conflicts=["sem_coordenadas"])
            continue
        dtype = _device_type(device)
        manufacturer = _manufacturer(dtype)
        vendor = _text(manufacturer.get("name"))
        model = _text(dtype.get("model"))
        serial = _text(device.get("serial"))
        kind = _device_kind(device)
        template = templates_by_identity.get((vendor.lower(), model.lower())) if vendor and model else None
        pop_plan = site_items.get(_site_id(site.get("id")))
        local_site = pop_plan.local_id if pop_plan else None
        local_asset = next((a for a in local.assets if serial and _text(a.get("serial_number")) == serial), None)
        if local_asset is None and vendor and model:
            local_asset = next(
                (a for a in local.assets
                 if _text(a.get("vendor")).lower() == vendor.lower()
                 and _text(a.get("model")).lower() == model.lower()
                 and local_site is not None and _number(a.get("site_id")) == local_site
                 and _text(a.get("code")).lower() == name.lower()),
                None,
            )
        if local_asset is not None:
            fields = {}
            if not _text(local_asset.get("serial_number")) and serial:
                fields["serial_number"] = serial
            if not _text(local_asset.get("ip_address")) and _primary_ip(device):
                fields["ip_address"] = _primary_ip(device)
            if not local_asset.get("template_id") and template:
                fields["template_id"] = _number(template.get("id"))
            device_local_ids[device_id] = _number(local_asset.get("id"))
            add("device", device_id, "update" if fields else "skip", name, local_id=_number(local_asset.get("id")),
                detail="Já existe no inventário.", fields=fields)
            continue
        if kind is None:
            add("device", device_id, "conflict", name, detail="Tipo de equipamento não mapeado para inventário local.",
                conflicts=["tipo_nao_mapeado"])
            continue
        code = unique_code(name, device_id)
        add("device", device_id, "create", name, payload={
            "code": code, "kind": kind, "site_netbox_id": _site_id(site.get("id")), "name": name,
            "vendor": vendor or None, "model": model or None, "serial_number": serial or None,
            "ip_address": _primary_ip(device),
            "template_id": _number(template.get("id")) if template else None,
            "longitude": coords[0], "latitude": coords[1],
        })
        device_local_ids[device_id] = None  # criado na aplicação

    if options.include_racks:
        add_placements(items, dump, local)

    # Interfaces e portas
    included_devices = {
        item.netbox_id for item in items
        if item.object_type == "device" and item.action in ("create", "update", "skip")
    }
    for interface in dump.interfaces:
        interface_id = _number(interface.get("id"))
        device = _dict(interface.get("device"))
        device_id = _site_id(device.get("id"))
        site = _dict(device.get("site"))
        if interface_id is None or not site_selected(_site_id(site.get("id"))):
            continue
        label = _text(interface.get("name")) or f"ETH {interface_id}"
        existing = mapped("interface", interface_id)
        if existing:
            add("interface", interface_id, "skip", label, local_id=existing[1],
                detail="Porta já existe no inventário local.")
            continue
        if device_id is None or device_id not in included_devices:
            add("interface", interface_id, "skip", label,
                detail="Equipamento não foi incluído nesta sincronização.")
            continue
        asset_id = device_local_ids.get(device_id)
        if asset_id is None:
            device_record = devices_by_id.get(device_id, {})
            serial = _text(device_record.get("serial"))
            asset = next((a for a in local.assets if serial and _text(a.get("serial_number")) == serial), None)
            asset_id = _number(asset.get("id")) if asset else None
        existing_port = None
        if asset_id is not None:
            existing_port = next(
                (p for p in local.ports
                 if _number(p.get("asset_id")) == asset_id and _text(p.get("label")).lower() == label.lower()),
                None,
            )
        if existing_port is not None:
            add("interface", interface_id, "skip", label, local_id=_number(existing_port.get("id")), detail="Porta já existe.")
            continue
        add("interface", interface_id, "create", label, payload={
            "device_netbox_id": device_id, "label": label, "kind": _interface_kind(interface),
        })

    # Endereços IP
    if options.include_ips:
        for ip in dump.ip_addresses:
            ip_id = _number(ip.get("id"))
            address = _text(ip.get("address"))
            if ip_id is None or not address:
                continue
            existing = mapped("ip_address", ip_id)
            if existing:
                add("ip_address", ip_id, "skip", address, local_id=existing[1],
                    detail="Endereço já existe no inventário local.")
                continue
            interface_id = _assigned_interface_id(ip)
            device_id = _assigned_device_id(ip)
            iface = None
            if interface_id is not None:
                iface = next((item for item in dump.interfaces if _number(item.get("id")) == interface_id), None)
                device_id = _number(_dict(iface.get("device")).get("id")) if iface is not None else None
            if device_id is None or device_id not in included_devices:
                add("ip_address", ip_id, "skip", address, detail="Equipamento não incluído nesta sincronização.")
                continue
            payload: dict[str, Any] = {"device_netbox_id": device_id, "address": address}
            if iface is not None:
                payload["interface_netbox_id"] = _number(iface.get("id"))
                payload["interface_label"] = _text(iface.get("name"))
            add("ip_address", ip_id, "create", address, payload=payload)

    # Prefixos e VLANs
    if options.include_prefixes:
        for prefix in dump.prefixes:
            prefix_id = _number(prefix.get("id"))
            if prefix_id is None or not site_selected(_site_id(_dict(prefix.get("site")).get("id"))):
                continue
            existing = mapped("prefix", prefix_id)
            value = _text(prefix.get("prefix"))
            if existing:
                add("prefix", prefix_id, "skip", value or f"Prefixo {prefix_id}", local_id=existing[1],
                    detail="Prefixo já existe no inventário local.")
                continue
            if not value:
                continue
            vlan = _dict(prefix.get("vlan"))
            add("prefix", prefix_id, "create", value, payload={
                "prefix": value, "version": _number(prefix.get("version")) or (6 if ":" in value else 4),
                "scope": _choice(prefix.get("scope")), "vlan_id": _object_id(vlan.get("id")) if vlan else None,
            })

    if options.include_vlans:
        for vlan in dump.vlans:
            vlan_id = _number(vlan.get("id"))
            if vlan_id is None:
                continue
            vid = _number(vlan.get("vid"))
            title = f"VLAN {vid} · {_text(vlan.get('name')) or 'sem nome'}" if vid else f"VLAN {vlan_id}"
            existing = mapped("vlan", vlan_id)
            if existing:
                add("vlan", vlan_id, "skip", title, local_id=existing[1],
                    detail="VLAN já existe no inventário local.")
                continue
            if vid is None:
                continue
            add("vlan", vlan_id, "create", title,
                payload={"vid": vid, "name": _text(vlan.get("name")), "scope": _choice(vlan.get("scope"))})

    # Conexões entre equipamentos
    if options.include_connections:
        included_interfaces = {
            item.netbox_id for item in items
            if item.object_type == "interface" and item.action in ("create", "update", "skip")
        }
        for cable in dump.cables:
            cable_id = _number(cable.get("id"))
            if cable_id is None:
                continue
            title = _text(cable.get("name")) or f"Cabo {cable_id}"
            existing = mapped("connection", cable_id)
            if existing:
                add("connection", cable_id, "skip", title, local_id=existing[1],
                    detail="Conexão já existe no inventário local.")
                continue
            a = _object_id(_dict(cable.get("a_interface")).get("id"))
            b = _object_id(_dict(cable.get("b_interface")).get("id"))
            if a not in included_interfaces or b not in included_interfaces:
                add("connection", cable_id, "skip", _text(cable.get("name")) or f"Cabo {cable_id}",
                    detail="Uma ou ambas as interfaces ainda não estão no plano local.")
                continue
            add("connection", cable_id, "create", _text(cable.get("name")) or f"Cabo {cable_id}", payload={
                "a_interface_netbox_id": a, "b_interface_netbox_id": b,
                "kind": _text(_dict(cable.get("type")).get("label")) or None,
            })

    return Plan(items, {
        "selected_site_ids": sorted(options.selected_site_ids) if options.selected_site_ids is not None else None,
    })


def _interface_number(interface: dict[str, Any]) -> int | None:
    return _number(interface.get("id"))