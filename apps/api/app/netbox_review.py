"""Three-way, read-only NetBox observations over stable source IDs."""
from __future__ import annotations

from dataclasses import fields, replace

from .netbox_plan import (
    NetBoxDump, Plan, PlanItem, SyncOptions, _choice, _device_kind, _device_role,
    _dict, _interface_kind, _ip_identity, _number, _object_id, _primary_ip,
    _site_coordinates, _text,
)
from .netbox_rack_plan import number_in_u

VERSION = 1
TYPES = ("site", "rack", "device", "interface", "connection")
STATES = ("new", "legacy", "unchanged", "remote_changed", "local_changed",
          "both_changed", "missing", "outside_scope", "local_missing")


def cable_ends(cable):
    """Only direct interface-to-interface cables; never infer mixed terminations."""
    ends = []
    for side in ("a", "b"):
        terms = cable.get(f"{side}_terminations")
        if terms is not None:
            if not isinstance(terms, list) or len(terms) != 1 or not isinstance(terms[0], dict):
                return None
            term = terms[0]
            if term.get("object_type", term.get("termination_type")) != "dcim.interface":
                return None
            ends.append(_object_id(term.get("object_id") or term.get("termination_id") or
                                   term.get("object") or term.get("termination")))
        else:
            ends.append(_object_id(cable.get(f"{side}_interface")))
    if all(ends) and ends[0] != ends[1]:
        return sorted(ends)
    return None


def remote_rows(dump: NetBoxDump):
    types = {_object_id(row.get("id")): row for row in dump.device_types}
    device_sites = {_object_id(row.get("id")): _object_id(row.get("site")) for row in dump.devices}
    interface_sites = {}
    result = {}

    def add(object_type, row, sites, **values):
        rid = _object_id(row.get("id"))
        if rid is not None:
            result[object_type, rid] = {"sites": sorted({site for site in sites if site is not None}),
                                 "values": values}

    for site in dump.sites:
        add("site", site, [_object_id(site.get("id"))], name=_text(site.get("name")),
            coordinates=_coordinates(site))
    for rack in dump.racks:
        site = _object_id(rack.get("site"))
        add("rack", rack, [site], name=_text(rack.get("name")), site=site,
            height=_number(rack.get("u_height")), numbering=_number(rack.get("starting_unit", 1)),
            descending=rack.get("desc_units") is True)
    for device in dump.devices:
        site = _object_id(device.get("site"))
        dtype = _dict(device.get("device_type"))
        dtype = {**dtype, **types.get(_object_id(dtype.get("id")), {})}
        rack = _object_id(device.get("rack"))
        mount = None if rack is None else {
            "rack": rack, "unit": number_in_u(device.get("position")),
            "height": number_in_u(dtype.get("u_height")),
            "face": _choice(device.get("face")).lower() or None,
            "full_depth": dtype.get("is_full_depth"),
        }
        add("device", device, [site], name=_text(device.get("name")), site=site,
            kind=_device_kind(device), vendor=_text(_dict(dtype.get("manufacturer")).get("name")),
            model=_text(dtype.get("model")), serial=_text(device.get("serial")),
            address=_ip_identity(_primary_ip(device)), role=_device_role(device), mount=mount)
    for interface in dump.interfaces:
        device = _object_id(interface.get("device"))
        site = device_sites.get(device)
        interface_sites[_object_id(interface.get("id"))] = site
        add("interface", interface, [site], device=device, label=_text(interface.get("name")),
            kind=_interface_kind(interface), media=_choice(interface.get("type")),
            enabled=interface.get("enabled"))
    for cable in dump.cables:
        ends = cable_ends(cable)
        add("connection", cable, [interface_sites.get(port) for port in ends or ()],
            name=_text(cable.get("label") or cable.get("name")), ends=ends,
            kind=_choice(cable.get("type")), status=_choice(cable.get("status")))
    return result


def _coordinates(row):
    xy = _site_coordinates(row)
    return [round(v, 7) for v in xy] if xy is not None else None


def dump_stamp(dump, digest):
    # Pagination order is not a change. Recheck every resource the planner
    # might use and retain complete scope evidence, not remote timestamps alone.
    return digest({f.name: sorted(getattr(dump, f.name), key=lambda row: str(row.get("id")))
                   for f in fields(dump)})


def project_local(local):
    """Compare physical values only; use external IDs for linked references."""
    sites = {row["id"]: row for row in local.sites}
    assets = {row["id"]: row for row in local.assets}
    ports = {row["id"]: row for row in local.ports}
    placements = {p["asset_id"]: p for p in local.rack_placements}
    reverse = {}
    for (kind, rid), (_, lid) in local.objects.items():
        if lid is not None:
            key = (kind, lid)
            reverse[key] = rid if key not in reverse else None

    def ref(kind, lid):
        return reverse.get((kind, lid)) or f"local:{lid}" if lid is not None else None

    result = {}
    for key, (_, lid) in local.objects.items():
        kind, rid = key
        if lid is None or kind not in TYPES:
            continue
        if kind == "site" and (s := sites.get(lid)):
            result[key] = {"name": _text(s.get("name")), "coordinates": _coordinates(s)}
        elif kind == "rack" and (a := assets.get(lid)):
            layout = local.rack_layouts.get(lid, {})
            result[key] = {"name": _text(a.get("name")), "site": ref("site", a.get("site_id")),
                           "height": a.get("slot_count"), "numbering": layout.get("start_unit"),
                           "descending": layout.get("descending")}
        elif kind == "device" and (a := assets.get(lid)):
            p = placements.get(lid)
            mount = None if not p else {
                "rack": ref("rack", p["rack_id"]), "unit": p["unit"], "height": p["height"],
                "face": p["face"], "full_depth": p["full_depth"],
            }
            manual = None
            if a.get("mount_id") is not None:
                manual = {"rack": ref("rack", a["mount_id"]), "unit": a.get("slot"),
                          "height": a.get("rack_height_u") or 1}
            result[key] = {"name": _text(a.get("name")), "site": ref("site", a.get("site_id")),
                           "kind": a.get("kind"), "vendor": _text(a.get("vendor")), "model": _text(a.get("model")),
                           "serial": _text(a.get("serial_number")), "address": _ip_identity(a.get("ip_address")),
                           "mount": mount, "manual_mount": manual}
        elif kind == "interface" and (p := ports.get(lid)) and p["asset_id"] in assets:
            result[key] = {"device": ref("device", p.get("asset_id")), "label": _text(p.get("label")),
                           "kind": p.get("kind")}
        elif kind == "connection" and (c := local.connections.get(lid)):
            ends = [ref("interface", c[k]) if c[k] in ports and ports[c[k]]["asset_id"] in assets else None
                    for k in ("local_a_port_id", "local_b_port_id")]
            result[key] = {"ends": sorted(ends) if all(isinstance(p, int) for p in ends) else sorted(ends, key=str), "kind": _text(c["kind"])}
    return result


def assess(plan: Plan, dump: NetBoxDump, local, options: SyncOptions):
    """Attach a bounded comparison to each row without writing the baseline.

    Existing physical drift blocks the affected batch, rather than letting new
    cables/ports attach to an identity with unresolved changes.
    """
    remote, physical = remote_rows(dump), project_local(local)
    review_items = {(item.object_type, item.netbox_id): item for item in plan.items if item.object_type in TYPES}
    selected = options.selected_site_ids
    counts = dict.fromkeys(STATES, 0)
    missing_location = location_blocked(dump, selected)
    blocked = missing_location

    def selected_here(sites):
        return selected is None or bool(selected.intersection(sites))

    for key in sorted(review_items.keys() | {k for k in local.objects if k[0] in TYPES}):
        kind, rid = key
        if (kind == "rack" and not options.include_racks) or (kind == "connection" and not options.include_connections):
            continue
        item = review_items.get(key)
        observed = remote.get(key)
        current = physical.get(key)
        prior = local.review_snapshots.get(key) or {}
        linked = key in local.objects and local.objects[key][0] is not None and local.objects[key][1] is not None
        local_site = None if not current else current.get("site")
        if kind == "site":
            local_site = rid
        if kind == "interface" and current and isinstance(current.get("device"), int):
            local_site = (physical.get(("device", current["device"])) or {}).get("site")
        if kind == "connection" and current:
            local_sites = []
            for port in current["ends"]:
                device = (physical.get(("interface", port)) or {}).get("device")
                site = (physical.get(("device", device)) or {}).get("site")
                if isinstance(site, int):
                    local_sites.append(site)
        else:
            local_sites = [local_site] if isinstance(local_site, int) else []
        previous_scope = selected_here([*prior.get("sites", []), *local_sites])
        in_scope = observed is not None and selected_here(observed["sites"])
        if in_scope and kind == "connection" and selected is not None:
            in_scope = bool(observed["values"]["ends"] and observed["sites"] and set(observed["sites"]) <= selected
                            and key in review_items)
        if not in_scope and not (linked and previous_scope):
            continue
        remote_values = observed["values"] if observed else None
        old_remote, old_local = prior.get("remote"), prior.get("local")
        remote_changed = old_remote is not None and remote_values != old_remote
        local_changed = old_local is not None and current != old_local
        if observed is None:
            if not linked:
                continue
            state = "missing"
        elif not in_scope:
            state = "outside_scope"
        elif linked and current is None:
            state = "local_missing"
        elif not linked:
            state = "new"
        elif old_remote is None or old_local is None:
            state = "legacy"
        elif remote_changed and local_changed:
            state = "both_changed"
        elif remote_changed:
            state = "remote_changed"
        elif local_changed:
            state = "local_changed"
        else:
            state = "unchanged"

        divergent = [f for f in current.keys() & remote_values.keys()
                     if current[f] != remote_values[f] and not (
                         kind == "interface" and f == "kind" and current[f] == "pon" and remote_values[f] == "optical"
                     )] if current is not None and remote_values is not None else []
        # Missing coordinates are not evidence against a surveyed local POP.
        # A reviewed plan may fill a NULL location, never replace a known one.
        unsafe_fields = set(divergent)
        if kind == "site" and remote_values is not None and (
            remote_values.get("coordinates") is None or (
                item is not None and item.action == "update"
                and current is not None and current.get("coordinates") is None
                and _coordinates(item.payload) == remote_values.get("coordinates")
            )
        ):
            unsafe_fields.discard("coordinates")
        # Do not change an existing rack mount or layout unless its current
        # value and source identity have already been independently reviewed.
        unsafe = state == "local_missing" or (state == "outside_scope" and remote_changed and kind != "connection") or (
            state in {"remote_changed", "local_changed", "both_changed"} and bool(unsafe_fields)
        )
        if state == "legacy" and linked and "mount" in divergent and current["mount"] is not None:
            unsafe = True
        if state == "legacy" and kind == "rack" and current.get("numbering") is not None and {"numbering", "descending"} & set(divergent):
            unsafe = True
        if state == "missing":
            # A non-visible row is never deleted; unrelated additions remain possible.
            unsafe = False

        if item is None:
            title = (remote_values or old_remote or current or {}).get("name") or f"NetBox #{rid}"
            _, lid = local.objects[key]
            item = PlanItem(kind, rid, "skip", title, "Registro preservado; esta revisão não exclui dados.", lid)
            plan.items.append(item)

        pending = state in {"legacy", "remote_changed", "local_changed", "both_changed"} and (
            state == "legacy" or not unsafe_fields
        ) and not unsafe and item.action != "conflict"

        item.review = {"state": state, "previous_remote": old_remote, "previous_local": old_local,
                       "remote": remote_values, "local": current, "different_fields": sorted(divergent),
                       "sites": observed["sites"] if observed else [], "pending": pending}
        counts[state] += 1
        blocked |= unsafe

    # A null rack on a remote device is evidence, not permission to erase a
    # recorded mount. Preserve it even after an operator confirms other rows.
    for item in plan.items:
        if item.object_type == "rack_placement" and item.action == "update" and item.payload.get("rack_netbox_id") is None:
            item.action = "conflict"
            item.detail = "Montagem anterior preservada. Revise a remoção informada no NetBox."
            item.conflicts = ["montagem_removida_remotamente"]
    return {"counts": counts, "blocked": blocked, "location_blocked": missing_location,
            "pending": sum(bool(item.review and item.review["pending"]) for item in plan.items)}


def location_blocked(dump, site_ids):
    """A selected POP must have an explicit valid location at the source."""
    source = {_object_id(row.get("id")): row for row in dump.sites if _object_id(row.get("id")) is not None}
    selected = set(site_ids) if site_ids else set(source)
    return not selected or any(_site_coordinates(source.get(site, {})) is None for site in selected)


def scoped_dump(dump, site_ids):
    if site_ids is None:
        return dump
    devices = [row for row in dump.devices if _object_id(row.get("site")) in site_ids]
    device_ids = {_object_id(row.get("id")) for row in devices}
    interfaces = [row for row in dump.interfaces if _object_id(row.get("device")) in device_ids]
    port_ids = {_object_id(row.get("id")) for row in interfaces}
    def site_filter(rows):
        return [row for row in rows if _object_id(row.get("site")) in site_ids]
    return replace(dump, sites=[row for row in dump.sites if _object_id(row.get("id")) in site_ids],
                   locations=site_filter(dump.locations), racks=site_filter(dump.racks),
                   prefixes=site_filter(dump.prefixes), devices=devices, interfaces=interfaces,
                   cables=[row for row in dump.cables if (ends := cable_ends(row)) and set(ends) <= port_ids])
