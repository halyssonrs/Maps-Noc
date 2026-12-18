"""Physical port and rack patch rules, independent of telemetry or model photos."""

from .cabling import endpoint

NETWORK_OPTICAL = frozenset({"olt", "switch", "router", "server", "equipment"})
PANELS = frozenset({"dio", "odf"})
PASSIVE_OPTICAL = PANELS | {"splitter", "cto", "splice"}
NETWORK_ETHERNET = NETWORK_OPTICAL | PANELS | {"ont"}
PORT_ETHERNET = NETWORK_ETHERNET | {"patch_cord"}
PORT_OPTICAL = NETWORK_OPTICAL | PASSIVE_OPTICAL | {"ont", "patch_cord", "optical_module"}


def supports_port_kind(asset_kind, port_kind):
    if port_kind == "ethernet":
        return asset_kind in PORT_ETHERNET
    if port_kind == "optical":
        return asset_kind in PORT_OPTICAL
    return port_kind == "pon" and asset_kind == "olt"


def rack_media(up, down):
    """Validate the directed inventory edge, not the direction of data traffic.

    Network interfaces are bidirectional. Passive optical positions retain the
    documented IN/OUT orientation so the PON graph is not reversed. The port
    kind, rather than the legacy technology default or asset photograph, is the
    physical contract.
    """
    if (up["asset_id"] == down["asset_id"] or up["site_id"] is None
            or up["site_id"] != down["site_id"]
            or up["editor_fiber_id"] is not None or down["editor_fiber_id"] is not None):
        return None
    a, b = up["asset_kind"], down["asset_kind"]
    directions = (up["direction"], down["direction"])
    left, right = endpoint(up)["medium"], endpoint(down)["medium"]
    if "ethernet" in (left, right):
        return "ethernet" if left == right and a in NETWORK_ETHERNET and b in NETWORK_ETHERNET else None
    if up["kind"] == "pon":
        return "optical" if (a == "olt" and down["kind"] == "optical"
            and b in (PASSIVE_OPTICAL | {"ont"}) and directions == ("out", "in")) else None
    if up["kind"] != "optical" or down["kind"] != "optical":
        return None
    if a in NETWORK_OPTICAL and b in NETWORK_OPTICAL:
        return "optical"
    if a in NETWORK_OPTICAL and b in PANELS:
        return "optical" if down["direction"] in ("in", None) else None
    if a in PANELS and b in NETWORK_OPTICAL:
        return "optical" if up["direction"] in ("out", None) else None
    if a in PASSIVE_OPTICAL and b in (PASSIVE_OPTICAL | {"ont"}):
        return "optical" if directions == ("out", "in") else None
    return None
