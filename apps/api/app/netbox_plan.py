"""Planejamento puro da sincronização NetBox (sem banco e sem I/O).

Regras deliberadas:

- nunca remove registros locais;
- nunca sobrescreve campo local já preenchido;
- exige coordenada para criar site/equipamento no GIS;
- usa IDs do NetBox como chave de idempotência;
- separa criação, atualização de campos vazios, preservação e conflito.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from ipaddress import ip_interface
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
        "equipment": rows(local.assets),
        "ports": rows(local.ports),
        "templates": rows(local.templates),
        "rack_layouts": rows([dict(row, id=rid) for rid, row in local.rack_layouts.items()]),
        "rack_placements": sorted(local.rack_placements, key=lambda p: p["asset_id"]),
        "netbox_connections": rows(list(local.connections.values())),
        "review_snapshots": sorted((kind, rid, snapshot) for (kind, rid), snapshot in local.review_snapshots.items()),
        "links": sorted((kind, remote, local_type, local_id)
                        for (kind, remote), (local_type, local_id) in local.objects.items()
                        if kind in ("site", "device", "interface", "rack", "connection")),
    }
    return hashlib.sha256(json.dumps(data, default=str, sort_keys=True).encode()).hexdigest()


def build_plan(dump: NetBoxDump, local: LocalState, options: SyncOptions) -> Plan:
    """Monta o plano de importação a partir dos dados lidos e do estado local."""
    items: list[PlanItem] = []
    used_codes = {_text(site.get("code")).casefold() for site in local.sites}
    used_codes.update(_text(asset.get("code")).casefold() for asset in local.assets)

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
        if existing:
            if existing[1] not in local_sites or site_claims[existing[1]] > 1:
                add("site", site_id, "conflict", name, detail="POP local arquivado, ausente ou com vínculo duplicado.",
                    conflicts=["pop_vinculo_invalido"])
            else:
                add("site", site_id, "skip", name, local_id=existing[1], adopt_link=existing[0] != "site")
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
            add("site", site_id, "skip", name, local_id=local_id,
                detail="Vincular ao POP local sem alterar o cadastro.", adopt_link=True)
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
        if existing:
            asset = asset_by_id.get(existing[1])
            if not asset or asset.get("site_id") != local_site or device_claims[existing[1]] > 1:
                add("device", device_id, "conflict", name, detail="Vínculo anterior ausente, divergente de POP ou duplicado.",
                    conflicts=["equipamento_vinculo_invalido"])
            else:
                device_local_ids[device_id] = existing[1]
                add("device", device_id, "skip", name, local_id=existing[1], detail="Preserva vínculo por ID NetBox.",
                    adopt_link=existing[0] != "asset")
            continue
        coords = site_coords(site_id)
        if coords is None:
            add("device", device_id, "conflict", name, detail="O equipamento não está em um site com coordenadas.",
                conflicts=["sem_coordenadas"])
            continue
        dtype = _device_type(device)
        manufacturer = _manufacturer(dtype)
        vendor = _text(manufacturer.get("name"))
        model = _text(dtype.get("model"))
        serial = _text(device.get("serial"))
        serial_key = _identity(serial)
        kind = _device_kind(device)
        template = templates_by_identity.get((vendor.lower(), model.lower())) if vendor and model else None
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
            local_id = local_asset["id"]
            device_claims[local_id] += 1
            device_local_ids[device_id] = local_id
            add("device", device_id, "update" if fields else "skip", name, local_id=local_id,
                detail="Vincular ao equipamento local; IDs, portas e conexões preservados.", fields=fields, adopt_link=True)
            continue
        if kind is None:
            add("device", device_id, "conflict", name, detail="Tipo de equipamento não mapeado para inventário local.",
                conflicts=["tipo_nao_mapeado"])
            continue
        code = unique_code(name, device_id)
        add("device", device_id, "create", name, payload={
            "code": code, "kind": kind, "site_netbox_id": site_id, "name": name,
            "vendor": vendor or None, "model": model or None, "serial_number": serial or None,
            "ip_address": _primary_ip(device),
            "template_id": _number(template.get("id")) if template else None,
            "longitude": coords[0], "latitude": coords[1],
        })
        device_local_ids[device_id] = None

    if options.include_racks:
        add_placements(items, dump, local)

    # Interfaces: only exact unique labels can be linked to an existing port.
    included_devices = set(device_local_ids)
    local_ports: dict[int, list] = defaultdict(list)
    port_by_id = {port["id"]: port for port in local.ports}
    for port in local.ports:
        local_ports[port["asset_id"]].append(port)
    port_claims = Counter(local_id for (obj, _), (_, local_id) in local.objects.items()
                          if obj == "interface" and local_id is not None)
    remote_labels = Counter((_site_id(_dict(interface.get("device")).get("id")), _identity(interface.get("name")))
                            for interface in dump.interfaces)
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
        label_key = _identity(label)
        matches = [p for p in local_ports[asset_id] if _identity(p.get("label")) == label_key]
        kind = _interface_kind(interface)
        # NetBox may represent a catalogued PON using the common optical media type.
        compatible = {kind, "pon"} if kind == "optical" else {kind}
        if (remote_labels[(device_id, label_key)] > 1 or len(matches) > 1
            or (matches and (port_claims[matches[0]["id"]] or matches[0].get("kind", kind) not in compatible))
            or (local_ports[asset_id] and not matches)):
            add("interface", interface_id, "conflict", label,
                detail="Confira rótulo, tipo ou vínculo da porta local. Portas adicionais em equipamento já cabeado não são inferidas.",
                conflicts=["porta_ambigua"])
            continue
        if matches:
            local_id = matches[0]["id"]
            port_claims[local_id] += 1
            add("interface", interface_id, "skip", label, local_id=local_id, detail="Vincular à porta existente, sem alterar conexões.", adopt_link=True)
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