"""Planejamento puro da sincronização NetBox (sem banco e sem I/O).

Regras deliberadas:

- nunca remove registros locais;
- nunca sobrescreve campo local já preenchido;
- exige localização válida no próprio NetBox antes de importar qualquer POP;
- usa IDs do NetBox como chave de idempotência;
- separa criação, atualização de campos vazios, preservação e conflito.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field, replace
from ipaddress import ip_interface
from typing import Any

from .netbox_rack_plan import add_placements, number_in_u
from .port_compatibility import supports_port_kind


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
    adopt_link: bool = False
    review: dict[str, Any] | None = None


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
                "adopt_link": item.adopt_link,
                **({"review": item.review} if item.review is not None else {}),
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
    review_snapshots: dict[tuple[str, int], dict[str, Any]] = field(default_factory=dict)
    reserved_codes: list[str] = field(default_factory=list)
    connections: dict[int, dict[str, Any]] = field(default_factory=dict)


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
    role = _dict(device.get("role") or device.get("device_role"))
    return _text(role.get("name") or role.get("slug"))


def _device_kind(device: dict[str, Any]) -> str | None:
    dtype = _device_type(device)
    model = _text(dtype.get("model"))
    manufacturer = _text(_manufacturer(dtype).get("name"))
    role = _device_role(device)
    text = f"{device.get('name', '')} {role} {model} {manufacturer}".lower()
    if re.search(r"\b(?:baterias?|batter(?:y|ies)|ups|nobreak|retificador|rectifier|power supply|fonte)\b", text):
        return "equipment"
    if re.search(r"\bdio\b", text) or "distribution frame" in text or "patch panel" in text:
        return "odf"
    if re.search(r"\b(?:onu|ont)\b", text) or "optical network terminal" in text:
        return "ont"
    if "olt" in text:
        return "olt"
    if "router" in text or "roteador" in text or "firewall" in text or "gateway" in text:
        return "router"
    if "switch" in text:
        return "switch"
    if re.search(r"\b(?:server|servidor)\b", text):
        return "server"
    if "splitter" in text or "divisor" in text:
        return "splitter"
    if re.search(r"\bcto\b", text):
        return "cto"
    if "splice" in text or "emenda" in text:
        return "splice"
    return "equipment"


def _supports_import_port(asset_kind: str, port_kind: str) -> bool:
    return supports_port_kind(asset_kind, port_kind)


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
            return _ip_identity(value.get("address")) or None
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
    if latitude is None or longitude is None or isinstance(latitude, bool) or isinstance(longitude, bool):
        return None
    try:
        lat, lon = float(latitude), float(longitude)
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lon, lat) == (0, 0):
        return None
    return lon, lat


def _pending_site(row: dict[str, Any]) -> bool:
    return "longitude" in row and "latitude" in row and row["longitude"] is None and row["latitude"] is None


def coordinate_payload(coords: tuple[float, float] | None) -> dict[str, float | None]:
    return {"longitude": coords[0] if coords is not None else None,
            "latitude": coords[1] if coords is not None else None}


def _identity(value: Any) -> str:
    return _text(value).casefold()


def _ip_identity(value: Any) -> str:
    try:
        return str(ip_interface(_text(value)).ip)
    except ValueError:
        return ""


def reconcile_stamp(local: LocalState) -> str:
    """Bind a review to local identities and ports, not to changing telemetry."""
    def rows(values):
        return sorted(values, key=lambda value: value["id"])

    data = {
        "sites": rows(local.sites),
        "reserved_codes": sorted(local.reserved_codes),
        "equipment": rows(local.assets),
        "ports": rows(local.ports),
        "templates": rows(local.templates),
        "rack_layouts": rows([dict(row, id=rid) for rid, row in local.rack_layouts.items()]),
        "rack_placements": sorted(local.rack_placements, key=lambda p: p["asset_id"]),
        "netbox_connections": rows(list(local.connections.values())),
        "review_snapshots": sorted((kind, rid, snapshot) for (kind, rid), snapshot in local.review_snapshots.items()),
        "links": sorted((kind, remote, local_type, local_id)
                        for (kind, remote), (local_type, local_id) in local.objects.items()),
    }
    return hashlib.sha256(json.dumps(data, default=str, sort_keys=True).encode()).hexdigest()


def build_plan(dump: NetBoxDump, local: LocalState, options: SyncOptions) -> Plan:
    """Monta o plano de importação a partir dos dados lidos e do estado local."""
    items: list[PlanItem] = []
    full_types = {_object_id(row): row for row in dump.device_types}
    inconsistent_devices = set()
    enriched_devices = []
    for device in dump.devices:
        brief = _device_type(device)
        full = full_types.get(_object_id(brief), {})
        brief_vendor = _manufacturer(brief)
        full_vendor = _manufacturer(full)
        if ((_identity(brief.get("model")) and _identity(full.get("model"))
             and _identity(brief.get("model")) != _identity(full.get("model")))
            or (_identity(brief_vendor.get("name")) and _identity(full_vendor.get("name"))
                and _identity(brief_vendor.get("name")) != _identity(full_vendor.get("name")))):
            inconsistent_devices.add(_object_id(device))
        enriched_devices.append({**device, "device_type": {**full, **brief,
            "manufacturer": {**full_vendor, **brief_vendor}}})
    dump = replace(dump, devices=enriched_devices)
    used_codes = {_text(site.get("code")).casefold() for site in local.sites}
    used_codes.update(_text(asset.get("code")).casefold() for asset in local.assets)
    used_codes.update(_text(code).casefold() for code in local.reserved_codes)

    def unique_code(base: str, netbox_id: int) -> str:
        code = _slug(base, f"nb-{netbox_id}")
        candidate = code
        suffix = 2
        while candidate in used_codes:
            candidate = f"{code}-{suffix}"
            suffix += 1
        used_codes.add(candidate)
        return candidate

    local_sites = {s["id"]: s for s in local.sites}

    def site_selected(site_id: int | None) -> bool:
        return options.selected_site_ids is None or (site_id is not None and site_id in options.selected_site_ids)

    def mapped(object_type: str, netbox_id: int | None) -> tuple[str | None, int | None] | None:
        if netbox_id is None:
            return None
        row = local.objects.get((object_type, netbox_id))
        if row is not None and row[1] is None:
            # Metadata objects intentionally have no physical local id.
            return row if object_type in ("manufacturer", "device_type", "location") else None
        return row

    def add(object_type: str, netbox_id: int, action: str, title: str, **kwargs: Any) -> None:
        items.append(PlanItem(object_type, netbox_id, action, title, **kwargs))

    site_claims = Counter(local_id for (obj, _), (_, local_id) in local.objects.items()
                          if obj == "site" and local_id is not None)
    selected_site_records = [site for site in dump.sites if _number(site.get("id")) is not None
                             and site_selected(_number(site.get("id")))]
    remote_site_names = Counter(_identity(_site_name(site)) for site in selected_site_records)
    def site_candidates(site_id: int, name: str):
        return [row for row in local.sites
                if _identity(row.get("code")) == _identity(_slug(name, f"nb-{site_id}"))
                or _identity(row.get("name")) == _identity(name)]

    site_candidate_claims: Counter[int] = Counter()
    for site in selected_site_records:
        remote_id = _number(site.get("id"))
        if not mapped("site", remote_id):
            site_candidate_claims.update(row["id"] for row in
                                         site_candidates(remote_id, _site_name(site) or f"Site {remote_id}"))
    # Sites (POPs)
    for site in selected_site_records:
        site_id = _number(site.get("id"))
        existing = mapped("site", site_id)
        name = _site_name(site) or f"Site {site_id}"
        coords = _site_coordinates(site)
        if coords is None:
            add("site", site_id, "conflict", name,
                detail="Latitude/longitude obrigatórias no NetBox. Corrija o site na origem e gere nova prévia.",
                conflicts=["sem_coordenadas"])
            continue
        if existing:
            if existing[1] not in local_sites or site_claims[existing[1]] > 1:
                add("site", site_id, "conflict", name, detail="POP local arquivado, ausente ou com vínculo duplicado.",
                    conflicts=["pop_vinculo_invalido"])
            else:
                local_id = existing[1]
                coords = _site_coordinates(site)
                if coords is not None and _pending_site(local_sites[local_id]):
                    add("site", site_id, "update", name, local_id=local_id,
                        payload={"longitude": coords[0], "latitude": coords[1]},
                        detail="Preencher localização pendente do POP e equipamentos ainda sem posição.")
                else:
                    add("site", site_id, "skip", name, local_id=local_id, adopt_link=existing[0] != "site",
                        detail="Localização pendente; inventário preservado." if _site_coordinates(local_sites[local_id]) is None else "")
            continue
        local_candidates = site_candidates(site_id, name)
        if len(local_candidates) > 1 or remote_site_names[_identity(name)] > 1 or (
            local_candidates and (site_claims[local_candidates[0]["id"]] or site_candidate_claims[local_candidates[0]["id"]] > 1)
        ):
            add("site", site_id, "conflict", name, detail="Mais de um POP corresponde ou o POP já tem vínculo.",
                conflicts=["pop_ambiguo"])
            continue
        if local_candidates:
            local_id = local_candidates[0]["id"]
            site_claims[local_id] += 1
            coords = _site_coordinates(site)
            local_pop = local_sites[local_id]
            if coords is not None and _pending_site(local_pop):
                add("site", site_id, "update", name, local_id=local_id, adopt_link=True,
                    payload={"longitude": coords[0], "latitude": coords[1]},
                    detail="Vincular ao POP local e preencher apenas a localização pendente.")
            else:
                add("site", site_id, "skip", name, local_id=local_id,
                    detail="Vincular ao POP local sem alterar o cadastro.", adopt_link=True)
            continue
        add("site", site_id, "create", name, payload={"code": unique_code(_slug(name, f"nb-{site_id}"), site_id),
                     "name": name, **coordinate_payload(coords)})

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
    source_sites = {_number(site.get("id")): site for site in selected_site_records}
    def site_coords(site_id):
        item = site_items.get(site_id)
        if not item or item.action == "conflict":
            return None
        if item.action in ("create", "update"):
            return _site_coordinates(item.payload)
        return (_site_coordinates(local_sites.get(item.local_id, {}))
                or _site_coordinates(source_sites.get(site_id, {})))

    local_racks = {asset["id"]: asset for asset in local.assets if asset["kind"] == "rack"}
    claimed_racks = Counter(record[1] for (kind, _), record in local.objects.items()
                            if kind == "rack" and record[0] == "asset" and record[1] is not None)
    remote_racks = sorted(
        [(rid, sid, row) for row in dump.racks
         if (rid := _object_id(row.get("id"))) is not None
         and site_selected(sid := _object_id(row.get("site")))],
        key=lambda entry: entry[0],
    ) if options.include_racks else []
    local_racks_by_name = defaultdict(dict)
    for asset in local_racks.values():
        if asset["id"] in claimed_racks:
            continue  # Already linked by its NetBox ID; a homonym is a different rack.
        for key in {_identity(asset.get("name")), _identity(asset.get("code"))} - {""}:
            local_racks_by_name[(asset.get("site_id"), key)][asset["id"]] = asset
    locations = {_object_id(row.get("id")): row for row in dump.locations}
    remote_names = Counter((sid, _identity(row.get("name"))) for _, sid, row in remote_racks)
    candidates_by_rack = {}
    candidate_claims: Counter[int] = Counter()
    for rack_id, sid, row in remote_racks:
        existing = mapped("rack", rack_id)
        pop = site_items.get(sid)
        if (existing and existing[0] == "asset") or not pop or pop.action == "conflict" or pop.local_id is None:
            continue
        name_key = _identity(row.get("name") or f"Rack {rack_id}")
        candidates = local_racks_by_name.get((pop.local_id, name_key), {})
        candidates_by_rack[rack_id] = candidates
        candidate_claims.update(candidates.keys())
    for rack_id, site_id, rack in remote_racks:
        existing = mapped("rack", rack_id)
        name = _text(rack.get("name")) or f"Rack {rack_id}"
        location = _dict(rack.get("location"))
        location_name = _text(locations.get(_object_id(rack.get("location")), {}).get("name") or location.get("name"))
        same_name = remote_names[(site_id, _identity(rack.get("name")))] > 1
        title = f"{name} · {location_name}" if same_name and location_name else name
        u_height = _number(rack.get("u_height")) or 0
        start = _number(rack.get("starting_unit", 1))
        if not 1 <= u_height <= 60 or start is None or not 0 <= start <= 999:
            add("rack", rack_id, "conflict", title, detail="Altura ou unidade inicial do rack fora dos limites do inventário.",
                conflicts=["sem_altura" if u_height <= 0 else "medidas_nao_suportadas"])
            continue
        pop = site_items.get(site_id)
        if pop is None or pop.action == "conflict":
            add("rack", rack_id, "conflict", title, detail="O POP do rack não está disponível no plano.",
                conflicts=["pop_indisponivel"])
            continue
        coords = site_coords(site_id)
        payload = {"kind": "rack", "site_netbox_id": site_id, "name": name,
                   "u_height": u_height, "capacity": u_height, "slot_count": u_height,
                   "start_unit": start, "descending": rack.get("desc_units") is True}
        linked = existing[1] if existing and existing[0] == "asset" else None
        candidates = candidates_by_rack.get(rack_id, {})
        if linked is None and candidates:
            if len(candidates) != 1 or candidate_claims[next(iter(candidates))] > 1:
                add("rack", rack_id, "conflict", title,
                    detail="Há mais de uma correspondência possível para um rack local sem vínculo.",
                    conflicts=["rack_ambiguo"])
                continue
            linked = next(iter(candidates))
        if linked is not None and claimed_racks[linked] > 1:
            add("rack", rack_id, "conflict", title, detail="Mais de um ID NetBox aponta para este rack local.",
                conflicts=["rack_ambiguo"])
            continue
        if linked is not None:
            asset = local_racks.get(linked)
            if not asset or asset.get("site_id") != pop.local_id or asset.get("slot_count") != u_height:
                add("rack", rack_id, "conflict", title, detail="Rack local ausente, em outro POP ou com altura diferente.",
                    conflicts=["rack_local_divergente"])
                continue
            if any(p["rack_id"] == linked and p["unit"] is not None
                   and (p["unit"] < start or p["unit"] + p["height"] > start + u_height)
                   for p in local.rack_placements):
                add("rack", rack_id, "conflict", title, detail="A nova numeração deixa posições já importadas fora do rack.",
                    conflicts=["numeracao_local"])
                continue
            saved = local.rack_layouts.get(linked, {})
            same = all(saved.get(field) == payload[field] for field in ("start_unit", "descending"))
            add("rack", rack_id, "skip" if same and existing and existing[0] == "asset" else "update", title,
                local_id=linked, detail="Rack local preservado; desenho da elevação lido do NetBox.", payload=payload)
        else:
            add("rack", rack_id, "create", title,
                payload={**payload, "code": unique_code(f"RK-{title}", rack_id), **coordinate_payload(coords)})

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
    templates_by_identity = defaultdict(list)
    for template in local.templates:
        templates_by_identity[(_identity(template.get("vendor")), _identity(template.get("model")))].append(template)
    devices_by_type = defaultdict(list)
    for device in dump.devices:
        if site_selected(_site_id(device.get("site"))) and _object_id(device) not in inconsistent_devices:
            devices_by_type[_object_id(device.get("device_type"))].append(device)
    type_by_identity = Counter(
        (_identity(_manufacturer(t).get("name")), _identity(t.get("model"))) for t in dump.device_types
    )
    planned_templates = set()
    local_template_names = {_identity(t.get("name")) for t in local.templates}
    for_template_interfaces = defaultdict(list)
    for interface in dump.interfaces:
        for_template_interfaces[_object_id(interface.get("device"))].append(interface)

    def catalog_ports(devices):
        profiles = []
        for device in devices:
            ports = {}
            for interface in for_template_interfaces.get(_object_id(device), ()):
                typ = _text(_dict(interface.get("type")).get("value")).lower()
                label = _text(interface.get("name"))
                if not typ or typ in {"virtual", "lag", "bridge", "other"}:
                    continue
                kind = _interface_kind(interface)
                if not _supports_import_port(_device_kind(device), kind):
                    continue
                if kind == "ethernet" and not re.search(r"base-t(?:x)?$", typ):
                    continue
                key = _identity(label)
                if not key or len(label) > 80 or key in ports:
                    return []
                ports[key] = {"label": label, "kind": kind, "direction": "in" if _device_kind(device) == "ont" and kind == "optical" else "out"}
            profiles.append(ports)
        if not profiles or len(profiles[0]) > 256 or any(p != profiles[0] for p in profiles):
            return []
        return [port for _, port in sorted(profiles[0].items())]
    for device_type in dump.device_types:
        dtype_id = _number(device_type.get("id"))
        if dtype_id is None:
            continue
        existing = mapped("device_type", dtype_id)
        manufacturer = _manufacturer(device_type)
        vendor = _text(manufacturer.get("name"))
        model = _text(device_type.get("model")) or f"Modelo {dtype_id}"
        key = (_identity(vendor), _identity(device_type.get("model")))
        matches = templates_by_identity[key]
        devices = devices_by_type[dtype_id]
        kinds = {_device_kind(device) for device in devices}
        kind = next(iter(kinds)) if len(kinds) == 1 else None
        matched = matches[0] if len(matches) == 1 and matches[0].get("kind") == kind and not matches[0].get("deleted_at") else None
        title = f"{vendor} {model}"
        payload = {"manufacturer": vendor, "model": model}
        if existing and existing[0] == "equipment_template":
            linked_template = next((t for t in local.templates if t["id"] == existing[1]), None)
            if (not linked_template or linked_template.get("deleted_at")
                or (_identity(linked_template.get("vendor")), _identity(linked_template.get("model"))) != key
                or (kind is not None and linked_template.get("kind") != kind)):
                add("device_type", dtype_id, "conflict", model,
                    detail="Modelo vinculado ausente, arquivado ou divergente. Revise o catálogo.",
                    conflicts=["modelo_vinculo_invalido"])
            else:
                add("device_type", dtype_id, "skip", model, local_id=existing[1],
                    detail="Preserva o modelo associado anteriormente.")
        elif matched or (
            not matches and all(key) and type_by_identity[key] == 1 and kind
            and kind not in {"cto", "rack", "pole"} and len(title) <= 160
            and _identity(title) not in local_template_names
            and all(
                _identity(_manufacturer(_device_type(device)).get("name")) == key[0]
                and _identity(_device_type(device).get("model")) == key[1]
                for device in devices
            )
        ):
            height = number_in_u(device_type.get("u_height"))
            payload.update({"catalog_kind": kind, "catalog_name": title,
                            "rack_height_u": int(height) if height and height.is_integer() and height <= 60 else None,
                            "local_template_id": matched["id"] if matched else None,
                            "ports": catalog_ports(devices) if not matched else []})
            planned_templates.add(dtype_id)
            local_template_names.add(_identity(title))
            add("device_type", dtype_id, "update" if existing else "create", model, payload=payload,
                detail="Vincular modelo existente no catálogo." if matched else "Cadastrar no catálogo local.")
        else:
            add("device_type", dtype_id, "skip" if existing else "create", model,
                local_id=existing[1] if existing else None, payload=payload,
                detail="Somente referência NetBox: modelo sem identidade ou categoria única.")

    # Equipamentos
    asset_by_id = {asset["id"]: asset for asset in local.assets}
    asset_by_serial: dict[str, list] = defaultdict(list)
    asset_by_ip: dict[str, list] = defaultdict(list)
    asset_by_name: dict[tuple[int | None, str], list] = defaultdict(list)
    for asset in local.assets:
        if serial_key := _identity(asset.get("serial_number")):
            asset_by_serial[serial_key].append(asset)
        if ip_key := _ip_identity(asset.get("ip_address")):
            asset_by_ip[ip_key].append(asset)
        for key in {_identity(asset.get("name")), _identity(asset.get("code"))} - {""}:
            asset_by_name[(_number(asset.get("site_id")), key)].append(asset)
    selected_devices = []
    device_claims = Counter(local_id for (obj, _), (_, local_id) in local.objects.items()
                            if obj == "device" and local_id is not None)
    for device in dump.devices:
        site_id = _site_id(device.get("site"))
        if _number(device.get("id")) is not None and site_selected(site_id):
            selected_devices.append((site_id, device))
    remote_serials = Counter(_identity(device.get("serial")) for _, device in selected_devices)
    remote_names = Counter((site_id, _identity(device.get("name"))) for site_id, device in selected_devices)
    remote_ips = Counter(_ip_identity(_primary_ip(device)) for _, device in selected_devices)
    device_sites = {_number(device.get("id")): site for site, device in selected_devices}
    # Cross-candidate conflicts are symmetric; iteration order may not decide
    # which unlinked remote record can claim a local physical unit.
    candidate_claims: Counter[int] = Counter()
    for site_id, device in selected_devices:
        if mapped("device", _number(device.get("id"))):
            continue
        pop = site_items.get(site_id)
        if not pop or pop.action == "conflict":
            continue
        candidates = [*asset_by_serial.get(_identity(device.get("serial")), ()),
                      *asset_by_name.get((pop.local_id, _identity(device.get("name"))), ()),
                      *asset_by_ip.get(_ip_identity(_primary_ip(device)), ())]
        candidate_claims.update({row["id"] for row in candidates})
    device_local_ids: dict[int, int | None] = {}
    for site_id, device in selected_devices:
        device_id = _number(device.get("id"))
        existing = mapped("device", device_id)
        name = _text(device.get("name")) or f"Dispositivo {device_id}"
        pop_plan = site_items.get(site_id)
        local_site = pop_plan.local_id if pop_plan else None
        if not pop_plan or pop_plan.action == "conflict":
            add("device", device_id, "conflict", name, detail="Resolva o POP antes de vincular o equipamento.",
                conflicts=["pop_nao_resolvido"])
            continue
        if device_id in inconsistent_devices:
            add("device", device_id, "conflict", name,
                detail="Modelo ou fabricante diverge do tipo de dispositivo retornado pelo NetBox.",
                conflicts=["equipamento_ambiguo"])
            continue
        dtype = _device_type(device)
        manufacturer = _manufacturer(dtype)
        vendor = _text(manufacturer.get("name"))
        model = _text(dtype.get("model"))
        serial = _text(device.get("serial"))
        serial_key = _identity(serial)
        kind = _device_kind(device)
        matches = templates_by_identity[(_identity(vendor), _identity(model))] if vendor and model else []
        template = matches[0] if len(matches) == 1 and matches[0].get("kind") == kind and not matches[0].get("deleted_at") else None
        if existing:
            asset = asset_by_id.get(existing[1])
            if not asset or asset.get("site_id") != local_site or device_claims[existing[1]] > 1:
                add("device", device_id, "conflict", name, detail="Vínculo anterior ausente, divergente de POP ou duplicado.",
                    conflicts=["equipamento_vinculo_invalido"])
            elif asset.get("kind") != kind or any(
                value and asset.get(column) and _identity(value) != _identity(asset[column])
                for column, value in (("vendor", vendor), ("model", model), ("serial_number", serial))
            ):
                add("device", device_id, "conflict", name,
                    detail="A identidade física do equipamento vinculado diverge. Revise a categoria, fabricante, modelo e série.",
                    conflicts=["equipamento_ambiguo"])
            else:
                fields = {}
                if (not asset.get("template_id") and vendor and model
                        and _identity(asset.get("vendor")) == _identity(vendor)
                        and _identity(asset.get("model")) == _identity(model)):
                    if template:
                        fields["template_id"] = template["id"]
                    elif _object_id(dtype) in planned_templates:
                        fields["template_netbox_id"] = _object_id(dtype)
                device_local_ids[device_id] = existing[1]
                add("device", device_id, "update" if fields else "skip", name, local_id=existing[1],
                    detail="Vincular modelo ao equipamento existente sem alterar as conexões." if fields else "Preserva vínculo por ID NetBox.",
                    fields=fields, adopt_link=existing[0] != "asset")
            continue
        coords = site_coords(site_id)
        name_key = _identity(name)
        ip_key = _ip_identity(_primary_ip(device))
        serial_matches = asset_by_serial[serial_key] if serial_key else []
        name_matches = asset_by_name[(local_site, name_key)] if local_site is not None else []
        ip_matches = asset_by_ip[ip_key] if ip_key else []
        local_asset = (serial_matches or name_matches or [None])[0]
        candidates = {row["id"] for row in [*serial_matches, *name_matches, *ip_matches]}
        if (len(candidates) > 1 or (candidates and local_asset is None)
            or (serial_key and remote_serials[serial_key] > 1)
            or (ip_key and remote_ips[ip_key] > 1)
            or remote_names[(site_id, name_key)] > 1
            or (local_asset is not None and (
                local_asset.get("site_id") != local_site
                or kind != local_asset.get("kind")
                or device_claims[local_asset["id"]] or candidate_claims[local_asset["id"]] > 1
                or (serial and local_asset.get("serial_number") and serial_key != _identity(local_asset["serial_number"]))
                or (vendor and local_asset.get("vendor") and _identity(vendor) != _identity(local_asset["vendor"]))
                or (model and local_asset.get("model") and _identity(model) != _identity(local_asset["model"]))
                or (not serial_matches and (not vendor or not model
                    or _identity(vendor) != _identity(local_asset.get("vendor"))
                    or _identity(model) != _identity(local_asset.get("model"))))
            ))
        ):
            add("device", device_id, "conflict", name,
                detail="Identidade local divergente ou ambígua. Confira POP, tipo, código, série, modelo e IP; nenhum cadastro será mesclado.",
                conflicts=["equipamento_ambiguo"])
            continue
        if local_asset is not None:
            fields = {}
            if not _text(local_asset.get("serial_number")) and serial:
                fields["serial_number"] = serial
            if not _text(local_asset.get("ip_address")) and _primary_ip(device):
                fields["ip_address"] = _primary_ip(device)
            if not local_asset.get("template_id") and template:
                fields["template_id"] = _number(template.get("id"))
            elif (not local_asset.get("template_id") and _object_id(dtype) in planned_templates
                  and _identity(local_asset.get("vendor")) == _identity(vendor)
                  and _identity(local_asset.get("model")) == _identity(model)):
                fields["template_netbox_id"] = _object_id(dtype)
            local_id = local_asset["id"]
            device_claims[local_id] += 1
            device_local_ids[device_id] = local_id
            add("device", device_id, "update" if fields else "skip", name, local_id=local_id,
                detail="Vincular ao equipamento local; IDs, portas e conexões preservados.", fields=fields, adopt_link=True)
            continue
        if kind in ("cto", "splice"):
            add("device", device_id, "conflict", name,
                detail="Caixa aérea precisa de um poste local confirmado antes do cadastro.",
                conflicts=["suporte_nao_documentado"])
            continue
        code = unique_code(name, device_id)
        add("device", device_id, "create", name,
            payload={
            "code": code, "kind": kind, "site_netbox_id": site_id, "name": name,
            "vendor": vendor or None, "model": model or None, "serial_number": serial or None,
            "ip_address": _primary_ip(device),
            "template_id": _number(template.get("id")) if template else None,
            "template_netbox_id": _object_id(dtype) if _object_id(dtype) in planned_templates else None,
            **coordinate_payload(coords),
        })
        device_local_ids[device_id] = None

    if options.include_racks:
        add_placements(items, dump, local)

    # Interfaces: only exact unique labels can be linked to an existing port.
    included_devices = set(device_local_ids)
    device_kinds = {item.netbox_id: (item.payload.get("kind") or
                    asset_by_id.get(item.local_id, {}).get("kind"))
                    for item in items if item.object_type == "device" and item.action != "conflict"}
    local_ports: dict[int, list] = defaultdict(list)
    port_by_id = {port["id"]: port for port in local.ports}
    for port in local.ports:
        local_ports[port["asset_id"]].append(port)
    port_claims = Counter(local_id for (obj, _), (_, local_id) in local.objects.items()
                          if obj == "interface" and local_id is not None)
    remote_labels = Counter((_site_id(_dict(interface.get("device")).get("id")), _identity(interface.get("name")))
                            for interface in dump.interfaces)
    def all_existing_ports_accounted(device_id, asset_id):
        matched_local = set()
        rows = for_template_interfaces.get(device_id, ())
        for row in rows:
            if _choice(row.get("type")).lower() in {"virtual", "lag", "bridge", "other"}:
                continue
            label = _identity(row.get("name"))
            external = _number(row.get("id"))
            if not label or external is None or remote_labels[(device_id, label)] != 1:
                return False
            link = mapped("interface", external)
            matches = ([port_by_id.get(link[1])] if link else
                       [p for p in local_ports[asset_id] if _identity(p.get("label")) == label])
            if not matches:
                continue
            kind = _interface_kind(row)
            compatible = {kind, "pon"} if kind == "optical" else {kind}
            if (len(matches) != 1 or matches[0] is None or matches[0].get("asset_id") != asset_id
                    or matches[0].get("kind", kind) not in compatible
                    or matches[0]["id"] in matched_local
                    or (port_claims[matches[0]["id"]] != (1 if link else 0))):
                return False
            matched_local.add(matches[0]["id"])
        return matched_local == {p["id"] for p in local_ports[asset_id]}

    accounted = {device_id: all_existing_ports_accounted(device_id, asset_id)
                 for device_id, asset_id in device_local_ids.items() if asset_id is not None}
    for interface in dump.interfaces:
        interface_id = _number(interface.get("id"))
        device = _dict(interface.get("device"))
        device_id = _site_id(device.get("id"))
        if interface_id is None or not site_selected(device_sites.get(device_id, _site_id(device.get("site")))):
            continue
        label = _text(interface.get("name"))
        if device_id not in included_devices or not label:
            add("interface", interface_id, "skip", label or f"Interface {interface_id}",
                detail="Sem equipamento validado ou sem rótulo; nada será criado.")
            continue
        asset_id = device_local_ids[device_id]
        existing = mapped("interface", interface_id)
        if existing:
            port = port_by_id.get(existing[1])
            if not port or port.get("asset_id") != asset_id or port_claims[existing[1]] > 1:
                add("interface", interface_id, "conflict", label, detail="Vínculo anterior de porta ausente ou duplicado.",
                    conflicts=["porta_vinculo_invalido"])
            else:
                add("interface", interface_id, "skip", label, local_id=existing[1],
                    detail="Preserva vínculo da porta pelo ID NetBox.", adopt_link=existing[0] != "port")
            continue
        type_value = _choice(interface.get("type")).lower()
        if type_value in {"virtual", "lag", "bridge", "other"}:
            add("interface", interface_id, "skip", label,
                detail="Interface lógica ou sem tipo físico confirmado; não cria porta de equipamento.")
            continue
        label_key = _identity(label)
        matches = [p for p in local_ports[asset_id] if _identity(p.get("label")) == label_key]
        kind = _interface_kind(interface)
        # NetBox may represent a catalogued PON using the common optical media type.
        compatible = {kind, "pon"} if kind == "optical" else {kind}
        if (remote_labels[(device_id, label_key)] > 1 or len(matches) > 1
            or (matches and (port_claims[matches[0]["id"]] or matches[0].get("kind", kind) not in compatible))
            or (local_ports[asset_id] and not matches and not accounted.get(device_id))):
            add("interface", interface_id, "conflict", label,
                detail="Confira rótulo, tipo ou vínculo da porta local. Uma nova porta só é criada se todas as portas locais estiverem identificadas sem ambiguidade.",
                conflicts=["porta_ambigua"])
            continue
        if matches:
            local_id = matches[0]["id"]
            port_claims[local_id] += 1
            add("interface", interface_id, "skip", label, local_id=local_id, detail="Vincular à porta existente, sem alterar conexões.", adopt_link=True)
            continue
        if not _supports_import_port(device_kinds.get(device_id), kind):
            add("interface", interface_id, "conflict", label,
                detail="O tipo físico de interface não é compatível com a categoria local; revise antes de cadastrar.",
                conflicts=["tipo_porta_incompativel"])
            continue
        add("interface", interface_id, "create", label, payload={
            "device_netbox_id": device_id, "label": label, "kind": kind,
        })

    ready_interfaces = {item.netbox_id for item in items if item.object_type == "interface"
                        and (item.action == "create" or item.local_id is not None and item.action == "skip")}
    # Endereços IP
    if options.include_ips:
        for ip in dump.ip_addresses:
            ip_id = _number(ip.get("id"))
            address = _text(ip.get("address"))
            if ip_id is None or not address:
                continue
            try:
                address = str(ip_interface(address))
            except ValueError:
                add("ip_address", ip_id, "conflict", address, detail="Endereço IP inválido na origem.", conflicts=["ip_invalido"])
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
            if device_id not in included_devices or (interface_id is not None and interface_id not in ready_interfaces):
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
        from .netbox_review import cable_ends
        port_ids = {item.netbox_id: item.local_id for item in items if item.object_type == "interface"}
        endpoints = Counter(tuple(ends) for cable in dump.cables if (ends := cable_ends(cable)))
        current_pairs = {frozenset((row["local_a_port_id"], row["local_b_port_id"]))
                         for row in local.connections.values()}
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
            ends = cable_ends(cable)
            if not ends or any(port not in ready_interfaces for port in ends):
                add("connection", cable_id, "skip", _text(cable.get("name")) or f"Cabo {cable_id}",
                    detail="Uma ou ambas as interfaces ainda não estão no plano local.")
                continue
            if endpoints[tuple(ends)] > 1 or frozenset(port_ids[p] for p in ends) in current_pairs:
                add("connection", cable_id, "conflict", title,
                    detail="As pontas já estão documentadas ou aparecem em mais de um cabo. Nada será duplicado.",
                    conflicts=["conexao_duplicada"])
                continue
            add("connection", cable_id, "create", _text(cable.get("name")) or f"Cabo {cable_id}", payload={
                "a_interface_netbox_id": ends[0], "b_interface_netbox_id": ends[1],
                "kind": _choice(cable.get("type")) or None,
            })

    return Plan(items, {
        "selected_site_ids": sorted(options.selected_site_ids) if options.selected_site_ids is not None else None,
        "reconcile_stamp": reconcile_stamp(local),
    })


def _interface_number(interface: dict[str, Any]) -> int | None:
    return _number(interface.get("id"))