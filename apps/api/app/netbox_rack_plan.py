"""Planeja a elevação NetBox separadamente das montagens manuais."""
from __future__ import annotations

from collections import Counter
from decimal import Decimal, InvalidOperation


def number_in_u(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        n = Decimal(str(value))
        if not n.is_finite() or not 0 <= n < 1000 or n * 2 != (n * 2).to_integral_value():
            return None
    except (InvalidOperation, ValueError):
        return None
    return float(n)


def overlaps(a, b):
    if a["unit"] is None or b["unit"] is None:
        return False
    if not (a["full_depth"] or b["full_depth"] or a["face"] == b["face"]):
        return False
    return a["unit"] < b["unit"] + b["height"] and b["unit"] < a["unit"] + a["height"]


def render_placement(p):
    if p["unit"] is None:
        return "0U" if p["height"] == 0 else "sem posição em U"
    return f"U{p['unit']:g} · {p['height']:g}U · {'frente' if p['face'] == 'front' else 'traseira'}"


def add_placements(items, dump, local):
    # Delayed import keeps planning helpers testable without a circular import.
    from .netbox_plan import PlanItem, _choice, _dict, _object_id

    device_items = {i.netbox_id: i for i in items if i.object_type == "device"}
    local_refs = Counter(i.local_id for i in device_items.values() if i.local_id is not None)
    site_items = {i.netbox_id: i for i in items if i.object_type == "site"}
    rack_items = {i.netbox_id: i for i in items if i.object_type == "rack" and i.action != "conflict"}
    types = {_object_id(t.get("id")): t for t in dump.device_types if _object_id(t.get("id")) is not None}
    assets = {a["id"]: a for a in local.assets}
    placements = {p["asset_id"]: p for p in local.rack_placements}
    staged = {}
    for p in local.rack_placements:
        staged.setdefault(("local", p["rack_id"]), []).append(p)
    for a in local.assets:
        if a.get("mount_id") is not None and a.get("slot") is not None and a["mount_id"] in assets:
            staged.setdefault(("local", a["mount_id"]), []).append({
                "asset_id": a["id"], "unit": a["slot"], "height": a.get("rack_height_u") or 1, "face": "front",
                "full_depth": True, "title": a.get("code"), "manual": True,
            })

    for device in dump.devices:
        did = _object_id(device.get("id"))
        item = device_items.get(did)
        if not item or item.action == "conflict":
            continue
        local_id = item.local_id
        old = placements.get(local_id)
        rack_ref = device.get("rack")
        rid = _object_id(rack_ref)
        if rid is None and not (old and "rack" in device):
            continue

        def conflict(detail, code):
            items.append(PlanItem("rack_placement", did, "conflict", item.title, detail, local_id, conflicts=[code]))

        if local_id is not None and local_refs[local_id] > 1:
            conflict("Há mais de um dispositivo do NetBox ligado ao mesmo ativo local.", "vinculo_ambiguo")
            continue

        if rid is None:
            if rack_ref is not None:
                conflict("O vínculo do rack no NetBox não é válido.", "rack_invalido")
                continue
            items.append(PlanItem("rack_placement", did, "update", item.title,
                                  "O NetBox retirou o equipamento do rack. Remove só a montagem importada.",
                                  local_id, {"rack_netbox_id": None, "expected": old}))
            key = ("local", old["rack_id"])
            staged[key] = [p for p in staged.get(key, []) if p["asset_id"] != local_id or p.get("manual")]
            continue

        rack = rack_items.get(rid)
        if not rack:
            conflict("O rack não está disponível no plano deste POP.", "rack_indisponivel")
            continue
        rack_key = ("local", rack.local_id) if rack.local_id is not None else ("netbox", rid)
        dtype = _dict(device.get("device_type"))
        dtype = {**dtype, **types.get(_object_id(dtype.get("id")), {})}
        height = number_in_u(dtype.get("u_height"))
        unit = number_in_u(device.get("position"))
        face = _choice(device.get("face")).lower() or None
        full = dtype.get("is_full_depth")
        start, size = rack.payload["start_unit"], rack.payload["u_height"]
        if height is None or height > size or (device.get("position") is not None and unit is None):
            conflict("Altura ou posição em U ausente ou não suportada no NetBox.", "unidade_invalida")
            continue
        if unit is not None and (height == 0 or unit < start or unit + height > start + size
                                 or face not in ("front", "rear") or type(full) is not bool):
            conflict("A posição ultrapassa o rack ou os dados de face/profundidade estão incompletos.", "posicao_invalida")
            continue
        position = {"unit": unit, "height": height, "face": face if face in ("front", "rear") else None,
                    "full_depth": full if type(full) is bool else None}
        candidate = {"asset_id": local_id, **position, "title": item.title}
        asset = assets.get(local_id, {})
        pop = site_items.get(rack.payload["site_netbox_id"])
        if asset and (asset["kind"] == "rack" or pop is None or pop.local_id != asset.get("site_id")
                      or pop.local_id is None):
            conflict("O equipamento local não está no mesmo POP do rack.", "pop_local_divergente")
            continue
        if asset.get("mount_id") is not None and (
            asset["mount_id"] != rack.local_id or asset.get("slot") != unit or height != (asset.get("rack_height_u") or 1)
        ):
            conflict("A montagem local é diferente; ela não será sobrescrita.", "montagem_local")
            continue
        occupying = next((p for p in staged.get(rack_key, []) if
                          (p.get("asset_id") is None or p["asset_id"] != local_id) and overlaps(p, candidate)), None)
        if occupying:
            conflict(f"{rack.title} · {render_placement(position)} conflita com {occupying.get('title') or 'outro equipamento'}.",
                     "sobreposicao")
            continue
        if old:
            key = ("local", old["rack_id"])
            staged[key] = [p for p in staged.get(key, []) if p["asset_id"] != local_id or p.get("manual")]
        staged.setdefault(rack_key, []).append(candidate)
        unchanged = old and old["rack_id"] == rack.local_id and all(old.get(k) == v for k, v in position.items())
        action = "skip" if unchanged else "update" if old else "create"
        items.append(PlanItem("rack_placement", did, action, item.title,
                              f"{rack.title} · {render_placement(position)}"
                              + (" · ocupa as duas faces" if unit is not None and full else ""),
                              local_id, {"rack_netbox_id": rid, **position, "expected": old}))
