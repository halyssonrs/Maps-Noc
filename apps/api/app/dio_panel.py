"""Physical DIO adapter positions and documented outgoing fiber terminations."""
import re
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import Field

from .db import database
from .schemas import InventoryModel, Key
from .splice_editor import FiberEnd, insert_link, pending_remote_port
from .topology import lock_topology

router = APIRouter(prefix="/api/v1/inventory/dio", tags=["DIO"])
Database = Annotated[Connection, Depends(database, scope="function")]
Capacity = Annotated[int, Field(ge=1, le=144)]


class Prepare(InventoryModel):
    capacity: Capacity


class Terminate(InventoryModel):
    cable_id: Key
    first_position: Capacity = 1
    reverse: bool = False


_POSITION = re.compile(r"(?:(IN|OUT|FRENTE|TRASEIRA|ENTRADA|SA[IÍ]DA|REAR|FRONT)[\s_-]*)?0*([0-9]{1,3})", re.I)
_FRONT = {"IN", "FRENTE", "ENTRADA", "FRONT"}
_REAR = {"OUT", "TRASEIRA", "SAIDA", "SAÍDA", "REAR"}


def declared_face(label):
    match = _POSITION.fullmatch(label.strip())
    prefix = (match[1] or "").upper() if match else ""
    return "in" if prefix in _FRONT else "out" if prefix in _REAR else None


def position_number(label, direction):
    match = _POSITION.fullmatch(label.strip())
    face = declared_face(label)
    return int(match[2]) if match and (face is None or face == direction) else None


def panel(db, asset_id):
    asset = db.execute("""SELECT id, kind, capacity, template_id, site_id, model FROM noc.asset
        WHERE id=%s AND kind IN ('dio','odf') AND deleted_at IS NULL FOR UPDATE""", (asset_id,)).fetchone()
    if not asset:
        raise HTTPException(404, "DIO/ODF não encontrado.")
    return asset


def pairs(db, asset_id, capacity, *, resolve_faces=False):
    ports = db.execute("""SELECT id,label,direction,kind FROM noc.port
        WHERE asset_id=%s AND editor_fiber_id IS NULL ORDER BY id FOR UPDATE""", (asset_id,)).fetchall()
    optical = [port for port in ports if port["kind"] == "optical"]
    if ports and not optical:
        raise HTTPException(422, "Este equipamento tem apenas portas não ópticas. Confira o cadastro antes de preparar o DIO.")
    result = {}
    faces = []
    for port in optical:
        # NetBox can leave direction unspecified. Adopt only unambiguous
        # numbered labels with a front/rear prefix, keeping port IDs.
        direction = port["direction"] or (declared_face(port["label"]) if resolve_faces else None)
        slot = position_number(port["label"], direction)
        if slot is None or not 1 <= slot <= capacity or direction not in ("in", "out"):
            raise HTTPException(422, f'Confira a posição e a direção da porta {port["label"]}; nenhuma posição foi alterada.')
        pair = result.setdefault(slot, {})
        if direction in pair:
            raise HTTPException(409, f"Há duas portas na mesma face da posição {slot}. Corrija os rótulos antes de continuar.")
        pair[direction] = port["id"]
        if not port["direction"]:
            faces.append((direction, port["id"]))
    for direction, port_id in faces:
        if db.execute("""SELECT 1 FROM noc.optical_edge
            WHERE upstream_port_id=%s OR downstream_port_id=%s OR secondary_dio_port_id=%s LIMIT 1""",
            (port_id, port_id, port_id)).fetchone():
            raise HTTPException(409, "Há uma porta sem face definida já ligada. Confira o registro antes de preparar o DIO.")
        db.execute("UPDATE noc.port SET direction=%s WHERE id=%s", (direction, port_id))
    return result


def ensure_pair(db, asset_id, position, pair):
    for direction, prefix in (("in", "IN"), ("out", "OUT")):
        if direction not in pair:
            pair[direction] = db.execute("""INSERT INTO noc.port (asset_id,label,kind,direction)
                VALUES (%s,%s,'optical',%s) RETURNING id""",
                (asset_id, f"{prefix}-{position:02d}", direction)).fetchone()["id"]
    edges = db.execute("""SELECT id, kind, upstream_port_id, downstream_port_id FROM noc.optical_edge
            WHERE upstream_port_id=%s OR downstream_port_id=%s""", (pair["in"], pair["out"])).fetchall()
    if edges:
        if (len(edges) != 1 or edges[0]["kind"] != "patch" or
                (edges[0]["upstream_port_id"], edges[0]["downstream_port_id"]) != (pair["in"],pair["out"])):
            raise HTTPException(409, f"A continuidade da posição {position} conflita com uma ligação já cadastrada.")
    else:
        insert_link(db, pair["in"], pair["out"])


@router.post("/{asset_id}/prepare")
def prepare(asset_id: Key, data: Prepare, db: Database):
    lock_topology(db)
    asset = panel(db, asset_id)
    if re.search(r"\b(?:poe|rj[ -]?45|ethernet)\b", asset["model"] or "", re.I):
        raise HTTPException(422, "Este modelo é cadastrado como painel de cobre. Não é possível gerar posições ópticas.")
    if asset["template_id"] is not None:
        model = db.execute("SELECT capacity FROM noc.equipment_template WHERE id=%s FOR SHARE", (asset["template_id"],)).fetchone()
        if model and model["capacity"] is not None and model["capacity"] != data.capacity:
            raise HTTPException(422, "A capacidade precisa corresponder ao modelo vinculado ao DIO.")
    slots = pairs(db, asset_id, data.capacity, resolve_faces=True)
    for position in range(1, data.capacity + 1):
        ensure_pair(db, asset_id, position, slots.setdefault(position, {}))
    db.execute("UPDATE noc.asset SET capacity=%s WHERE id=%s AND capacity IS DISTINCT FROM %s", (data.capacity, asset_id, data.capacity))
    return {"positions": data.capacity}


@router.post("/{asset_id}/terminate")
def terminate(asset_id: Key, data: Terminate, db: Database):
    lock_topology(db)
    asset = panel(db, asset_id)
    if not asset["capacity"] or asset["capacity"] > 144:
        raise HTTPException(422, "Prepare primeiro as posições do DIO.")
    slots = pairs(db, asset_id, asset["capacity"])
    cable = db.execute("""SELECT id,origin_asset_id,destination_asset_id,origin_site_id,destination_site_id
        FROM noc.cable WHERE id=%s AND deleted_at IS NULL FOR UPDATE""", (data.cable_id,)).fetchone()
    if not cable:
        raise HTTPException(404, "Cabo não encontrado.")
    def local(prefix):
        return cable[f"{prefix}_asset_id"] == asset_id or (
            cable[f"{prefix}_asset_id"] is None and asset["site_id"] is not None
            and cable[f"{prefix}_site_id"] == asset["site_id"])
    origin, destination = local("origin"), local("destination")
    if origin == destination or data.reverse != destination:
        raise HTTPException(422, "O cabo deve ligar este DIO ou POP a uma caixa na outra ponta. Confira o sentido do traçado.")
    remote = cable["origin_asset_id" if data.reverse else "destination_asset_id"]
    if not remote or not db.execute("""SELECT 1 FROM noc.asset WHERE id=%s AND kind IN ('cto','splice') AND deleted_at IS NULL""", (remote,)).fetchone():
        raise HTTPException(422, "Vincule a outra ponta do cabo a uma CTO ou caixa de emenda cadastrada.")
    fibers = db.execute("""SELECT f.id,f.strand,f.inventory_state,e.id AS edge_id,e.upstream_port_id,e.downstream_port_id
        FROM noc.fiber f LEFT JOIN noc.optical_edge e ON e.fiber_id=f.id
        WHERE f.cable_id=%s ORDER BY f.strand""", (data.cable_id,)).fetchall()
    if not fibers or any(f["strand"] != i for i,f in enumerate(fibers,1)):
        raise HTTPException(422, "Cadastre as fibras reais do cabo, numeradas a partir de 1.")
    if data.first_position + len(fibers) - 1 > asset["capacity"]:
        raise HTTPException(422, "Não há posições suficientes no DIO para estas fibras.")
    if data.reverse:
        if any(f["edge_id"] for f in fibers):
            raise HTTPException(409, "Não é possível inverter um cabo com terminações já registradas.")
        # Preserve the exact route and reverse the order of its support poles.
        poles = db.execute("SELECT pole_id FROM noc.cable_pole WHERE cable_id=%s ORDER BY position DESC", (data.cable_id,)).fetchall()
        db.execute("DELETE FROM noc.cable_pole WHERE cable_id=%s", (data.cable_id,))
        for index, pole in enumerate(poles,1):
            db.execute("INSERT INTO noc.cable_pole (cable_id,pole_id,position) VALUES (%s,%s,%s)", (data.cable_id,pole["pole_id"],index))
        db.execute("""UPDATE noc.cable SET geom=ST_Reverse(geom),origin_asset_id=%s,origin_site_id=NULL,
            destination_asset_id=%s,destination_site_id=NULL WHERE id=%s""", (asset_id,remote,data.cable_id))
    else:
        db.execute("UPDATE noc.cable SET origin_asset_id=%s,origin_site_id=NULL WHERE id=%s AND origin_asset_id IS DISTINCT FROM %s",
                   (asset_id,data.cable_id,asset_id))
    created = 0
    for index,fiber in enumerate(fibers,data.first_position):
        pair = slots.get(index,{})
        if len(pair) != 2 or not db.execute("""SELECT 1 FROM noc.optical_edge WHERE upstream_port_id=%s
            AND downstream_port_id=%s AND kind='patch'""", (pair.get("in"),pair.get("out"))).fetchone():
            raise HTTPException(422, "Prepare todas as posições correspondentes no DIO antes de terminar o cabo.")
        if fiber["edge_id"]:
            from .topology import read_port
            end = read_port(db, fiber["downstream_port_id"])
            if fiber["upstream_port_id"] == pair["out"] and end["asset_id"] == remote:
                continue
            raise HTTPException(409, f'FO {fiber["strand"]} já ligada a outro terminal.')
        if fiber["inventory_state"] != "free":
            raise HTTPException(409, f'FO {fiber["strand"]} está reservada ou em manutenção.')
        end = pending_remote_port(db, asset_id, FiberEnd(kind="fiber", fiber_id=fiber["id"], remote_pending=True), remote, False)
        insert_link(db, pair["out"], end, fiber=fiber["id"])
        created += 1
    return {"created": created, "fibers": len(fibers)}
