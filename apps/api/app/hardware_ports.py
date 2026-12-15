"""Physical interface reference plans. No device access or inferred installed modules."""
import json
from pathlib import Path
import re

from fastapi import HTTPException

from .dio_panel import Prepare, prepare as prepare_dio
from .schemas import AutomaticPortPlan
from .topology import lock_topology


PROFILES = json.loads(Path(__file__).with_name("hardware_port_profiles.json").read_text())
def normalized(value):
    return re.sub(r"[\s-]+", "", (value or "").casefold().replace("plus", "+"))


def lookup(kind, vendor, model):
    category = "network" if kind in ("switch", "router") else kind
    for p in PROFILES:
        if p["category"] == category and normalized(p["vendor"]) == normalized(vendor) and any(
            normalized(item) == normalized(model) for item in [p["model"], *p.get("aliases", [])]
        ):
            return p
    return None


def planned_ports(kind, vendor, model, plan: AutomaticPortPlan, *, capacity=None, cto_capacity=None, template_ports=None):
    """Only registered models/capacities or operator-confirmed boards can seed ports."""
    p = lookup(kind, vendor, model)
    options = bool(plan.boards or plan.variant_pon_count or plan.uplinks or plan.combo_copper)
    if template_ports:
        if options:
            raise HTTPException(422, "O catálogo já define as portas; não combine com uma configuração automática de placas.")
        return [{**port, "technology": "gpon" if port["kind"] == "pon" else None, "notes": ""} for port in template_ports]
    if not p:
        if options:
            raise HTTPException(422, "O fabricante e modelo não possuem este perfil de portas.")
        if kind == "cto" and cto_capacity:
            return [{"label": "IN-01", "kind": "optical", "direction": "in", "notes": "Entrada óptica documentada; sem fusão automática."}] + [
                {"label": f"OUT-{n:02}", "kind": "optical", "direction": "out", "notes": "Saída conforme capacidade cadastrada."} for n in range(1, cto_capacity + 1)]
        if kind == "ont":
            return [{"label": "PON", "kind": "optical", "direction": "in", "notes": "Entrada óptica de uma ONU/ONT; confirme a tecnologia."}]
        return []
    if plan.boards and not p.get("board_slots"):
        raise HTTPException(422, "Este modelo não possui placas PON modulares cadastradas.")
    if len(plan.boards) > p.get("board_slots", 0) or (p.get("slots") and any(b.slot not in p["slots"] for b in plan.boards)):
        raise HTTPException(422, "Os slots de serviço não correspondem ao chassi escolhido.")
    if plan.variant_pon_count and plan.variant_pon_count not in p.get("pon_options", []):
        raise HTTPException(422, "Quantidade PON incompatível com o modelo escolhido.")
    if p.get("pon_options") and not plan.variant_pon_count:
        raise HTTPException(422, "Escolha a quantidade de portas PON da variante instalada.")
    if plan.uplinks and not p.get("variable_uplinks"):
        raise HTTPException(422, "O modelo já possui uplinks fixos definidos.")
    if not set(plan.combo_copper) <= set(p.get("combo_labels", [])):
        raise HTTPException(422, "Escolha somente posições combo deste modelo.")

    out = []
    def port(label, port_kind, fmt, technology=None):
        if label in plan.combo_copper:
            port_kind, fmt = "ethernet", "RJ45"
        tech = technology if port_kind == "pon" else "ethernet"
        notes = "Interface física de referência: " + fmt + ". Confirme a revisão, rótulo, meio e módulo da unidade."
        if label in p.get("combo_labels", []):
            notes += " Porta combo: somente uma mídia pode ser usada nesta posição."
        out.append({"label": label, "kind": port_kind, "direction": "out",
                    "technology": tech or "pon", "media": "copper" if port_kind == "ethernet" else "unknown",
                    "notes": notes})
    for label, port_kind, fmt in p["ports"]:
        port(label, port_kind, fmt, p.get("pon_technology"))
    for n in range(1, (plan.variant_pon_count or 0) + 1):
        port(f"PON-{n}", "pon", p.get("pon_form", "SFP"), p.get("pon_technology"))
    for board in sorted(plan.boards, key=lambda b: b.slot):
        for n in range(board.ports):
            # Huawei frame/slot/port uses zero-based port numbering. Other
            # vendors keep a neutral slot/position reference, not a CLI claim.
            label = f"0/{board.slot}/{n}" if vendor and vendor.casefold() == "huawei" else f"PON-{board.slot}/{n+1}"
            port(label, "pon", "SFP" if board.technology == "gpon" else "SFP+", board.technology)
    for fmt, count in sorted(plan.uplinks.items()):
        for n in range(1, count+1):
            port(f"UPLINK-{fmt}-{n}", "ethernet" if fmt == "RJ45" else "optical", fmt)
    if len(out) > 600 or len({x["label"].casefold() for x in out}) != len(out):
        raise HTTPException(422, "O perfil de portas contém posições inválidas ou repetidas.")
    return out


def apply_port_plan(db, asset_id, plan, *, template_ports=None):
    lock_topology(db)
    asset = db.execute("""SELECT id, kind, vendor, model, capacity, cto_capacity, template_id
        FROM noc.asset WHERE id=%s AND deleted_at IS NULL FOR UPDATE""", (asset_id,)).fetchone()
    if not asset:
        raise HTTPException(404, "Equipamento não encontrado.")
    if asset["template_id"]:
        row = db.execute("SELECT ports,vendor,model FROM noc.equipment_template WHERE id=%s AND deleted_at IS NULL", (asset["template_id"],)).fetchone()
        if row:
            template_ports = row["ports"] if template_ports is None else template_ports
            if not template_ports and row["model"] and asset["model"]:
                recorded = lookup(asset["kind"], asset["vendor"], asset["model"])
                catalog = lookup(asset["kind"], row["vendor"], row["model"])
                if (normalized(row["model"]) != normalized(asset["model"]) or
                    normalized(row["vendor"]) != normalized(asset["vendor"])) and (not recorded or recorded != catalog):
                    raise HTTPException(409, "Fabricante/modelo do equipamento divergem do catálogo vinculado. Revise o cadastro antes de gerar portas.")
    # Copper/combined patch-panel templates are explicit physical interfaces,
    # not a fiber distributor count. Do not invent optical positions.
    explicit_copper_panel = bool(template_ports and any(port["kind"] == "ethernet" for port in template_ports))
    if asset["kind"] in ("dio", "odf") and asset["capacity"] and not explicit_copper_panel:
        if plan.boards or plan.variant_pon_count or plan.uplinks or plan.combo_copper or asset["capacity"] > 144:
            raise HTTPException(422, "Informe uma capacidade física de DIO entre 1 e 144 posições.")
        # Existing preparation logic checks position/direction and preserves links.
        prepare_dio(asset_id, Prepare(capacity=asset["capacity"]), db)
        return
    planned = planned_ports(asset["kind"], asset["vendor"], asset["model"], plan, capacity=asset["capacity"],
                            cto_capacity=asset["cto_capacity"], template_ports=template_ports)
    if not planned:
        return
    existing = db.execute("""SELECT label,kind,direction FROM noc.port
        WHERE asset_id=%s AND editor_fiber_id IS NULL""", (asset_id,)).fetchall()
    index = {p["label"].casefold(): p for p in planned}
    # Never infer equivalence of different labels, overwrite a port, or add a
    # second representation of the same connector behind an operator's back.
    for port in existing:
        candidate = index.get(port["label"].casefold())
        if not candidate or candidate["kind"] != port["kind"] or (
            asset["kind"] not in ("switch", "router") and candidate["direction"] != port["direction"]
        ):
            raise HTTPException(409, "Há portas já documentadas que não correspondem ao perfil. Preserve as conexões e revise os rótulos antes de completar automaticamente.")
    existing_labels = {p["label"].casefold() for p in existing}
    for port in planned:
        if port["label"].casefold() in existing_labels:
            continue
        db.execute("""INSERT INTO noc.port(asset_id,label,kind,direction,technology,media,notes)
            VALUES (%s,%s,%s,%s,%s,%s,%s)""",
            (asset_id, port["label"], port["kind"], port["direction"],
             port.get("technology") or ("ethernet" if port["kind"]=="ethernet" else "unknown"),
             port.get("media") or ("copper" if port["kind"]=="ethernet" else "unknown"), port.get("notes", "")))
