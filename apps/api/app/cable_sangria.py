"""Document a midspan access without silently breaking existing optical paths."""
from hashlib import sha256
import json
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from pydantic import Field, StringConstraints

from .db import database
from .schemas import Code, InventoryModel, Key
from .topology import lock_topology

router = APIRouter(prefix="/api/v1/inventory/cables", tags=["Sangria óptica"])
Database = Annotated[Connection, Depends(database, scope="function")]
Meters = Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)]


class Sangria(InventoryModel):
    box_id: Key
    continuation_code: Code
    cut_strands: Annotated[list[Annotated[int, Field(ge=1, le=864)]], Field(min_length=1, max_length=864)]
    measured_a: Meters | None = None
    reserve_a: Meters | None = None
    token: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")] | None = None


def fail(message, status=422):
    raise HTTPException(status, message)


def side_matches(port, asset, site):
    if asset:
        return asset in (port["asset_id"], port["mount_id"], port["mount_parent"])
    if site:
        return port["site_id"] == site
    return None


def orientation(cable, up, down):
    """Determine orientation only from registered terminals, never guess."""
    a = (cable["origin_asset_id"], cable["origin_site_id"])
    z = (cable["destination_asset_id"], cable["destination_site_id"])
    forward = side_matches(up, *a) is not False and side_matches(down, *z) is not False
    reverse = side_matches(down, *a) is not False and side_matches(up, *z) is not False
    if forward == reverse:
        fail("Não foi possível identificar A/Z de uma fibra ligada; confira as terminações do cabo.", 409)
    return forward


def plan(db, cable_id, request):
    cable = db.execute("SELECT * FROM noc.cable WHERE id=%s AND deleted_at IS NULL", (cable_id,)).fetchone()
    box = db.execute("SELECT id,code,project_id FROM noc.asset WHERE id=%s AND kind IN ('cto','splice') AND deleted_at IS NULL",
                     (request.box_id,)).fetchone()
    if not cable or not box:
        fail("Cabo ou caixa não encontrado.", 404)
    if request.box_id in (cable["origin_asset_id"], cable["destination_asset_id"]):
        fail("Escolha uma CTO/CEO intermediária, não uma ponta atual.")
    if cable["project_id"] and box["project_id"] and cable["project_id"] != box["project_id"]:
        fail("A caixa e o cabo pertencem a projetos diferentes.")
    if db.execute("SELECT 1 FROM noc.cable WHERE lower(code)=lower(%s)", (request.continuation_code,)).fetchone():
        fail("O código do trecho Z já existe.", 409)
    geo = db.execute(
        """WITH p AS (
               SELECT c.geom AS line, a.geom AS point, ST_IsSimple(c.geom) AS simple,
                      ST_LineLocatePoint(c.geom,a.geom) AS fraction
               FROM noc.cable c CROSS JOIN noc.asset a WHERE c.id=%s AND a.id=%s
           ), s AS (
               SELECT *, ST_LineSubstring(line,0,fraction) AS a, ST_LineSubstring(line,fraction,1) AS z
               FROM p WHERE fraction > 0 AND fraction < 1
           )
           SELECT fraction, simple, ST_Distance(ST_LineInterpolatePoint(line,fraction)::geography,point::geography) AS offset_m,
                  ST_Length(a::geography,false) AS length_a, ST_Length(z::geography,false) AS length_z,
                  ST_AsGeoJSON(a,15)::jsonb AS geo_a, ST_AsGeoJSON(z,15)::jsonb AS geo_z FROM s""",
        (cable_id, request.box_id),
    ).fetchone()
    if not geo or not geo["simple"] or min(geo["length_a"], geo["length_z"]) < 1 or geo["offset_m"] > 5:
        fail("A caixa precisa estar no interior de um traçado simples, a até 5 m da linha e pelo menos 1 m de cada ponta.")

    # Keep historical measured length and reserve exactly. Require the operator
    # to allocate known quantities; do not invent measurements at the cut.
    reserve = float(cable["reserve_m"])
    measured = float(cable["measured_m"]) if cable["measured_m"] is not None else None
    reserve_a = request.reserve_a if request.reserve_a is not None else (0 if reserve == 0 else None)
    if reserve_a is None or round(reserve_a, 2) != reserve_a or not 0 <= reserve_a <= reserve:
        fail("Distribua a reserva técnica existente entre A e Z.")
    measured_a = request.measured_a
    if (measured is None and measured_a is not None) or (measured is not None and
        (measured_a is None or round(measured_a,2) != measured_a or not 0.01 <= measured_a <= round(measured - 0.01,2))):
        fail("Informe a metragem medida do trecho A para preservar a medição total; se não medida, deixe em branco.")

    rows = db.execute("""SELECT f.id,f.strand,f.inventory_state,e.id AS edge_id,e.upstream_port_id,e.downstream_port_id,e.notes AS edge_notes
                         FROM noc.fiber f LEFT JOIN noc.optical_edge e ON e.fiber_id=f.id
                         WHERE f.cable_id=%s ORDER BY f.strand""", (cable_id,)).fetchall()
    cuts = set(request.cut_strands)
    if not rows or len(rows) > 144 or len(cuts) != len(request.cut_strands) or not cuts <= {r["strand"] for r in rows}:
        fail("Cadastre de 1 a 144 fibras e selecione números de fibras válidos, sem repetição.")
    ids = [r["id"] for r in rows]
    virtual = db.execute("""SELECT p.id,p.label,p.editor_fiber_id,p.direction,p.asset_id,a.site_id,a.mount_id,
                                  parent.mount_id AS mount_parent
                           FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
                           LEFT JOIN noc.asset parent ON parent.id=a.mount_id
                           WHERE p.editor_fiber_id=ANY(%s)""", (ids,)).fetchall()
    by_fiber = {}
    for p in virtual:
        by_fiber.setdefault(p["editor_fiber_id"], []).append(p)
    ports = {p["id"]: p for p in db.execute(
        """SELECT p.id,p.asset_id,a.site_id,a.mount_id,parent.mount_id AS mount_parent,a.deleted_at
           FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
           LEFT JOIN noc.asset parent ON parent.id=a.mount_id
           WHERE p.id IN (SELECT upstream_port_id FROM noc.optical_edge WHERE fiber_id=ANY(%s)
                         UNION SELECT downstream_port_id FROM noc.optical_edge WHERE fiber_id=ANY(%s))""", (ids,ids)).fetchall()}
    occupied_virtual = {p["id"] for p in db.execute(
        """SELECT DISTINCT p.id FROM noc.port p JOIN noc.optical_edge e ON p.id IN (e.upstream_port_id,e.downstream_port_id)
           WHERE p.editor_fiber_id=ANY(%s) AND NOT e.continuous""", (ids,)).fetchall()}
    for row in rows:
        if row["strand"] in cuts and (row["edge_id"] or row["inventory_state"] != "free" or
                any(p["id"] in occupied_virtual for p in by_fiber.get(row["id"], ()))):
            fail(f"FO {row['strand']} já está ligada, reservada ou em manutenção; não será interrompida.", 409)
        forward = True
        if row["edge_id"]:
            up, down = ports[row["upstream_port_id"]], ports[row["downstream_port_id"]]
            if up["deleted_at"] or down["deleted_at"] or request.box_id in (up["asset_id"],down["asset_id"],up["mount_id"],down["mount_id"]):
                fail("Há uma terminação incompatível ou arquivada nesta fibra.", 409)
            forward = orientation(cable, up, down)
        move = []
        signals = []
        for p in by_fiber.get(row["id"], ()):
            if p["asset_id"] == request.box_id:
                fail("O cabo já possui terminação nesta caixa.", 409)
            # For an existing edge, its actual ports take precedence over
            # endpoint declarations; disconnected virtual ports must be clear.
            if row["edge_id"] and p["id"] in (row["upstream_port_id"],row["downstream_port_id"]):
                on_z = p["id"] == (row["downstream_port_id"] if forward else row["upstream_port_id"])
            else:
                is_a = side_matches(p,cable["origin_asset_id"],cable["origin_site_id"])
                is_z = side_matches(p,cable["destination_asset_id"],cable["destination_site_id"])
                if (is_a is True) == (is_z is True):
                    fail("Há uma terminação virtual sem ponta A/Z inequívoca. Revise antes da sangria.",409)
                on_z = is_z is True
            if on_z:
                move.append(p)
            signals.append(p["direction"] == ("in" if on_z else "out"))
        if not row["edge_id"] and signals:
            if len(set(signals)) != 1:
                fail("As terminações virtuais têm sentidos conflitantes.",409)
            forward = signals[0]
        row.update(forward=forward, move=move)

    poles = db.execute("""SELECT cp.pole_id,cp.position,ST_LineLocatePoint(c.geom,a.geom) AS fraction
                         FROM noc.cable_pole cp JOIN noc.asset a ON a.id=cp.pole_id JOIN noc.cable c ON c.id=cp.cable_id
                         WHERE cp.cable_id=%s ORDER BY cp.position""",(cable_id,)).fetchall()
    fractions = [p["fraction"] for p in poles]
    if fractions != sorted(fractions):
        fail("A sequência de postes do cabo não acompanha o sentido A→Z; revise o traçado.",409)
    poles_a = [p["pole_id"] for p in poles if p["fraction"] <= geo["fraction"] + 1e-9]
    poles_z = [p["pole_id"] for p in poles if p["fraction"] >= geo["fraction"] - 1e-9]
    rev = db.execute("SELECT COALESCE(max(id),0) AS revision FROM noc.inventory_revision").fetchone()["revision"]
    public = {"cable_id": cable_id,"cable_code":cable["code"], "box_id":box["id"],"box_code":box["code"],
              "continuation_code":request.continuation_code,"strands":len(rows),"cut_strands":sorted(cuts),
              "continuous_count":len(rows)-len(cuts),"connected_preserved":sum(bool(r["edge_id"]) for r in rows),
              "length_a":round(geo["length_a"],2),"length_z":round(geo["length_z"],2),"offset_m":round(geo["offset_m"],2),
              "reserve_a":reserve_a,"reserve_z":round(reserve-reserve_a,2),
              "measured_a":measured_a,"measured_z":round(measured-measured_a,2) if measured is not None else None}
    token = sha256(json.dumps([rev, request.model_dump(exclude={"token"}), public, geo, poles_a,poles_z],
                             sort_keys=True,default=str).encode()).hexdigest()
    return cable, geo, rows, poles_a,poles_z,public,token


@router.post("/{cable_id}/sangria/preview")
def preview(cable_id: Key, request: Sangria, db: Database):
    lock_topology(db)  # serializes preview with inventory topology writers
    *_, public, token = plan(db,cable_id,request)
    return {**public,"token":token}


def local_port(db, box, fiber, direction):
    return db.execute("""INSERT INTO noc.port(asset_id,label,kind,direction,editor_fiber_id)
                         VALUES (%s,%s,'optical',%s,%s) RETURNING id""",
                      (box,f"Fibra {fiber} · {direction}",direction,fiber)).fetchone()["id"]


@router.post("/{cable_id}/sangria", status_code=201)
def apply(cable_id: Key, request: Sangria, db: Database):
    lock_topology(db)
    cable, geo, rows, poles_a,poles_z,public,token = plan(db,cable_id,request)
    if token != request.token:
        fail("O inventário mudou. Gere uma nova prévia antes de confirmar.",409)
    group = cable["physical_cable_code"] or cable["code"]
    z = db.execute(
        """INSERT INTO noc.cable(code,name,geom,notes,template_id,project_id,map_color,vendor,model,construction,tube_count,
                      measured_m,reserve_m,origin_asset_id,destination_asset_id,origin_site_id,destination_site_id,physical_cable_code)
           VALUES(%s,%s,ST_GeomFromGeoJSON(%s),%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,NULL,%s,%s) RETURNING id""",
        (request.continuation_code,cable["name"],json.dumps(geo["geo_z"]),cable["notes"],cable["template_id"],cable["project_id"],
         cable["map_color"],cable["vendor"],cable["model"],cable["construction"],cable["tube_count"],public["measured_z"],
         public["reserve_z"],request.box_id,cable["destination_asset_id"],cable["destination_site_id"],group),
    ).fetchone()["id"]
    db.execute("""UPDATE noc.cable SET geom=ST_GeomFromGeoJSON(%s),destination_asset_id=%s,destination_site_id=NULL,
                  measured_m=%s,reserve_m=%s,physical_cable_code=%s WHERE id=%s""",
               (json.dumps(geo["geo_a"]),request.box_id,public["measured_a"],public["reserve_a"],group,cable_id))
    db.execute("DELETE FROM noc.cable_pole WHERE cable_id=%s",(cable_id,))
    for cid, poles in ((cable_id,poles_a),(z,poles_z)):
        if poles:
            db.execute("""INSERT INTO noc.cable_pole(cable_id,pole_id,position)
                          SELECT %s,id,position FROM unnest(%s::bigint[]) WITH ORDINALITY AS v(id,position)""",(cid,poles))
    cuts = set(request.cut_strands)
    for row in rows:
        old = row["id"]
        new = db.execute("INSERT INTO noc.fiber(cable_id,strand,inventory_state) VALUES(%s,%s,%s) RETURNING id",
                         (z,row["strand"],row["inventory_state"])).fetchone()["id"]
        for port in row["move"]:
            label = f"Fibra {new} · {port['direction']}" if port["label"] == f"Fibra {old} · {port['direction']}" else port["label"]
            db.execute("UPDATE noc.port SET editor_fiber_id=%s,label=%s WHERE id=%s",(new,label,port["id"]))
        if row["strand"] in cuts:
            continue  # both halves free; operator connects the desired ramal
        forward = row["forward"]
        pa = local_port(db,request.box_id,old,"in" if forward else "out")
        pz = local_port(db,request.box_id,new,"out" if forward else "in")
        if row["edge_id"]:
            edge = row["edge_id"]
            if forward:
                db.execute("UPDATE noc.optical_edge SET downstream_port_id=%s WHERE id=%s",(pa,edge))
                new_edge = db.execute("""INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind,fiber_id,notes)
                                         VALUES(%s,%s,'fiber',%s,%s) RETURNING id""",
                                      (pz,row["downstream_port_id"],new,row["edge_notes"])).fetchone()["id"]
                db.execute("UPDATE noc.optical_edge SET splice_in_edge_id=%s WHERE splice_in_edge_id=%s",(new_edge,edge))
            else:
                db.execute("UPDATE noc.optical_edge SET upstream_port_id=%s WHERE id=%s",(pa,edge))
                new_edge = db.execute("""INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind,fiber_id,notes)
                                         VALUES(%s,%s,'fiber',%s,%s) RETURNING id""",
                                      (row["upstream_port_id"],pz,new,row["edge_notes"])).fetchone()["id"]
                db.execute("UPDATE noc.optical_edge SET splice_out_edge_id=%s WHERE splice_out_edge_id=%s",(new_edge,edge))
        up,down=(pa,pz) if forward else (pz,pa)
        db.execute("""INSERT INTO noc.optical_edge(upstream_port_id,downstream_port_id,kind,continuous,notes)
                      VALUES(%s,%s,'patch',true,'Sangria: fibra contínua, sem corte ou fusão')""",(up,down))
    return {**public,"continuation_id":z,"physical_cable_code":group}
