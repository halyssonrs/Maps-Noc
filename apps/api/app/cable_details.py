from fastapi import HTTPException
from psycopg import sql


TERMINALS = {"olt", "ont", "dio", "splice", "cto", "odf", "splitter"}
DETAILS = ("vendor", "model", "construction", "tube_count", "measured_m", "origin_asset_id", "destination_asset_id")


def validate_cable_details(db, record):
    origin, destination = record["origin_asset_id"], record["destination_asset_id"]
    terminals = [value for value in (origin, destination) if value is not None]
    if len(terminals) != len(set(terminals)):
        raise HTTPException(422, "Origem e destino devem ser distintos.")
    if terminals:
        assets = db.execute("SELECT kind FROM noc.asset WHERE id = ANY(%s)", (terminals,)).fetchall()
        if len(assets) != len(terminals) or any(row["kind"] not in TERMINALS for row in assets):
            raise HTTPException(422, "Selecione DIO, caixa de emenda, CTO, splitter, ODF, OLT ou ONU como terminação.")
    tube_count = record["tube_count"]
    if tube_count is not None:
        per_tube, remainder = divmod(record["strands"], tube_count)
        if remainder or not 1 <= per_tube <= 24:
            raise HTTPException(422, "Informe tubos uniformes, com até 24 fibras em cada tubo.")
    template_id = record["template_id"]
    if template_id is not None and any(record[key] is not None for key in ("vendor", "model", "construction", "tube_count")):
        raise HTTPException(422, "Os dados de fabricação e tubos vêm do modelo do catálogo selecionado.")
    return terminals


def edit_cable_details(db, record_id, data, changes, params):
    fields = [name for name in DETAILS if name in data.model_fields_set]
    if not fields:
        return
    row = db.execute(
        """SELECT c.*, (SELECT count(*) FROM noc.fiber f WHERE f.cable_id = c.id) AS strands
           FROM noc.cable c WHERE c.id = %s""", (record_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Cabo não encontrado.")
    row.update({field: getattr(data, field) for field in fields})
    terminals = validate_cable_details(db, row)
    if terminals and db.execute(
        """SELECT 1 FROM noc.fiber f JOIN noc.optical_edge e ON e.fiber_id = f.id
           JOIN noc.port u ON u.id = e.upstream_port_id JOIN noc.port d ON d.id = e.downstream_port_id
           WHERE f.cable_id = %s AND NOT (%s::bigint[] <@ ARRAY[u.asset_id, d.asset_id]) LIMIT 1""",
        (record_id, terminals),
    ).fetchone():
        raise HTTPException(409, "As terminações informadas conflitam com fibras já conectadas.")
    for name in fields:
        changes.append(sql.SQL("{} = %s").format(sql.Identifier(name)))
        params.append(row[name])


def validate_fiber_endpoints(db, fiber_id, upstream_port_id, downstream_port_id):
    fiber = db.execute("SELECT inventory_state FROM noc.fiber WHERE id = %s", (fiber_id,)).fetchone()
    if not fiber:
        raise HTTPException(404, "Fibra não encontrada.")
    if fiber["inventory_state"] != "free":
        raise HTTPException(409, "Libere a fibra reservada ou em manutenção antes de conectar.")
    invalid = db.execute(
        """SELECT 1 FROM noc.fiber f JOIN noc.cable c ON c.id = f.cable_id
           JOIN noc.port u ON u.id = %s JOIN noc.port d ON d.id = %s
           WHERE f.id = %s AND NOT (array_remove(ARRAY[c.origin_asset_id, c.destination_asset_id], NULL)
                                   <@ ARRAY[u.asset_id, d.asset_id])""",
        (upstream_port_id, downstream_port_id, fiber_id),
    ).fetchone()
    if invalid:
        raise HTTPException(422, "As portas não correspondem às terminações cadastradas para este cabo.")
