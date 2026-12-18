"""Conservative physical compatibility for inventory patch cords.
No link budget, wavelength pairing, FEC or physical installation is inferred.
"""
import re

CONNECTOR = r"(?:SC|LC|FC|ST|E2000|CS|SN|MDC|MPO)-(?:UPC|APC)"
CORD = re.compile(rf"COR-(OS2|OM[1-5])-(SIMPLEX|DUPLEX|MPO-(?:8|12|24)F-TIPO-[ABC])-({CONNECTOR})-({CONNECTOR})\Z")
COPPER = {"COR-ETH-CAT5E": 1, "COR-ETH-CAT6": 5, "COR-ETH-CAT6A": 10}
# Rates in Gb/s for these explicit capability profiles, not negotiated rates.
COPPER_MODULE_RATES = {
    "ETH-SFP-RJ45": (.01, .1, 1),
    "ETH-SFPPLUS-RJ45": (.01, .1, 1, 2.5, 5, 10),
}
SPEEDS = {"SFP": 1, "SFPPLUS": 10, "SFP28": 25, "QSFPPLUS": 40, "QSFP28": 100, "QSFP56": 200, "QSFPDD": 400}
# Only documented conventional variants. Generic profiles require confirmation.
LC_SM = {"LX","EX","ZX","LR","ER","ZR","LR4","ER4","ZR4","CWDM4","DR","FR1","LR1","FR4","CWDM","DWDM"}


def connector(value):
    value = re.sub(r"[/\s]+", "-", (value or "").upper().strip())
    return value if re.fullmatch(CONNECTOR, value) else None


def copper_speed(technology):
    value = (technology or "").lower().replace(" ", "")
    return {"10base-t": .01, "100base-tx": .1, "100base-t": .1, "1000base-t": 1, "1gbase-t": 1, "2.5gbase-t": 2.5,
            "5gbase-t": 5, "10gbase-t": 10, "25gbase-t": 25, "40gbase-t": 40}.get(value)


def endpoint(port):
    profile = port.get("module_profile_code") or ""
    actual_connector = connector(port.get("connector"))
    result = dict(medium="ethernet" if port.get("kind")=="ethernet" else "optical",
                  mode=None, form=None, connector=actual_connector, speed=None, module=bool(profile), issue=None)
    if port.get("kind") == "optical" and profile in COPPER_MODULE_RATES:
        rates = COPPER_MODULE_RATES[profile]
        # The selected module defines the external jack, not host/cage metadata.
        result.update(medium="ethernet", connector="RJ45", speed=max(rates), rates=rates)
        return result
    if result["medium"] == "ethernet":
        result["connector"] = "RJ45"
        result["speed"] = copper_speed(port.get("technology"))
        if port.get("connector") and port["connector"].upper().replace("-", "").strip() not in ("RJ45", "8P8C"):
            result["issue"] = "Confirme o conector RJ45 da interface."
        return result
    if profile.startswith(("GPON-", "XGS-")):
        result.update(mode="OS2", form="SIMPLEX")
        if not actual_connector:
            result["issue"] = "Informe o conector e polimento do módulo PON na ficha da porta."
        return result
    if profile.startswith("ETH-"):
        parts = profile.split("-")
        speed = SPEEDS.get(parts[1]) if len(parts) >= 2 else None
        variant = parts[2] if len(parts) == 3 else None
        result["speed"] = speed
        if variant in LC_SM or variant in ("DUPLEX20", "DUPLEX60", "DUPLEX100"):
            result.update(mode="OS2", form="DUPLEX", connector="LC-UPC")
        elif variant in ("BIDI", "BIDI20", "BIDI60", "BIDI100"):
            result.update(mode="OS2", form="SIMPLEX", connector="LC-UPC")
        elif variant in ("SX","SR"):
            result.update(mode="MMF", form="DUPLEX", connector="LC-UPC")
        elif variant == "SR4":
            result.update(mode="MMF", form="MPO", connector="MPO-UPC")
        elif variant in ("PSM4","DR4"):
            result.update(mode="OS2", form="MPO", connector="MPO-APC")
        else:
            result["issue"] = "Selecione uma variante de módulo com interface óptica conhecida."
        if actual_connector and actual_connector != result["connector"]:
            result["issue"] = "Conector cadastrado diverge da referência do módulo; revise a ficha."
        return result
    # A GPON/XGS-PON feeder uses one SMF strand even when the legacy
    # inventory has not yet recorded its optical module or connector.
    if port.get("kind") == "pon" and not profile:
        result.update(mode="OS2", form="SIMPLEX")
        return result
    # Historical ports often have defaults, so don't infer a module or polishing
    # from media alone. Explicit connector constrains the corresponding end.
    media = (port.get("media") or "").lower().strip()
    if actual_connector:
        result["mode"] = "OS2" if media in ("smf","os2","singlemode","monomodo") else "MMF" if media in ("mmf","multimode","multimodo","om1","om2","om3","om4","om5") else None
    return result


def model_profile(model):
    code = model.get("code") or ""
    if code in COPPER:
        return dict(medium="ethernet", speed=COPPER[code], mode=None, form=None, a=None, z=None)
    match = CORD.fullmatch(code)
    if match:
        mode, form, a, z = match.groups()
        return dict(medium="optical", mode=mode, form=form, a=a, z=z, speed=None)
    return None


def copper_cable_speed(a, b):
    a_rates, b_rates = a.get("rates"), b.get("rates")
    if a_rates or b_rates:
        a_set = set(a_rates or ([a["speed"]] if a["speed"] else ()))
        b_set = set(b_rates or ([b["speed"]] if b["speed"] else ()))
        common = a_set & b_set if a_set and b_set else a_set or b_set
        return max(common) if common else None
    return max(a["speed"] or 0, b["speed"] or 0)


def compatible(a, b, model):
    """a/b endpoint descriptors. A legacy unknown optical pair remains
    documentable, but a selected module requires a typed model and both ends."""
    if a["issue"] or b["issue"] or a["medium"] != b["medium"]:
        return False
    if a["medium"] == "ethernet":
        speed = copper_cable_speed(a, b)
        if speed is None:
            return False
        return (model is None and not speed) or bool(model and model["medium"]=="ethernet" and model["speed"] >= speed)
    configured = a["module"] or b["module"]
    if configured and (not a["connector"] or not b["connector"]):
        return False
    if a["speed"] and b["speed"] and a["speed"] != b["speed"]:
        return False
    if model is None:
        return not configured and not a["connector"] and not b["connector"]
    if model["medium"] != "optical":
        return False
    for end in (a,b):
        if end["mode"] == "OS2" and model["mode"] != "OS2": return False
        if end["mode"] == "MMF" and (not model["mode"].startswith("OM") or
                                    (end["speed"] or 0) >= 25 and model["mode"] not in ("OM3","OM4","OM5")): return False
        if end["form"] == "MPO" and not model["form"].startswith("MPO-12F-TIPO-"): return False
        if end["form"] and end["form"] != "MPO" and end["form"] != model["form"]: return False
    if a["form"] == b["form"] == "MPO" and model["form"] != "MPO-12F-TIPO-B":
        return False
    return any((not a["connector"] or a["connector"] == left) and
               (not b["connector"] or b["connector"] == right)
               for left,right in ((model["a"],model["z"]),(model["z"],model["a"])))
