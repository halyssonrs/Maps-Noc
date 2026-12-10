from fastapi import HTTPException
from psycopg import sql


TERMINALS = {"olt", "ont", "dio", "splice", "cto", "odf", "splitter", "pole"}
DETAILS = ("vendor", "model", "construction", "tube_count", "measured_m", "origin_asset_id", "destination_asset_id",
           "origin_site_id", "destination_site_id")


def validate_uniform_tubes(strands, tube_count):
    if tube_count is not None:
        per_tube, remainder = divmod(strands, tube_count)
        if remainder or not 1 <= per_tube <= 24:
            raise HTTPException(422, "Informe tubos uniformes, com até 24 fibras em cada tubo.")


def validate_cable_details(db, record):
    origin, destination = record["origin_asset_id"], record["destination_asset_id"]
    origin_site, destination_site = record["origin_site_id"], record["destination_site_id"]
    if (origin and origin_site) or (destination and destination_site):
        raise HTTPException(422, "Selecione um equipamento ou um POP por extremidade.")
    sites = [value for value in (origin_site, destination_site) if value is not None]
    if len(sites) != len(set(sites)):
        raise HTTPException(422, "Origem e destino devem ser distintos.")
    if sites and len(db.execute("SELECT id FROM noc.site WHERE id = ANY(%s) AND deleted_at IS NULL", (sites,)).fetchall()) != len(sites):
        raise HTTPException(422, "POP da extremidade não encontrado.")
    terminals = [value for value in (origin, destination) if value is not None]
    if len(terminals) != len(set(terminals)):
        raise HTTPException(422, "Origem e destino devem ser distintos.")
    if terminals:
        assets = db.execute("SELECT id, kind FROM noc.asset WHERE id = ANY(%s) AND deleted_at IS NULL", (terminals,)).fetchall()
        if len(assets) != len(terminals) or any(row["kind"] not in TERMINALS for row in assets):
            raise HTTPException(422, "Selecione DIO, caixa de emenda, CTO, splitter, ODF, OLT, ONU ou poste como terminação.")
        terminals = [row["id"] for row in assets if row["kind"] != "pole"]
    validate_uniform_tubes(record["strands"], record["tube_count"])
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
    changed_end = any(
        field.endswith(("_asset_id", "_site_id")) and row[field] != getattr(data, field)
        for field in fields
    )
    row.update({field: getattr(data, field) for field in fields})
    terminals = validate_cable_details(db, row)
    if changed_end and terminals and db.execute(
        """SELECT 1 FROM noc.fiber f JOIN noc.optical_edge e ON e.fiber_id = f.id
           JOIN noc.port u ON u.id = e.upstream_port_id JOIN noc.port d ON d.id = e.downstream_port_id
           JOIN noc.asset ua ON ua.id = u.asset_id JOIN noc.asset da ON da.id = d.asset_id
           WHERE f.cable_id = %s AND EXISTS (
               SELECT FROM noc.asset a WHERE a.id = ANY(%s::bigint[])
                 AND a.id NOT IN (u.asset_id, d.asset_id)
                 AND NOT (a.kind IN ('cto', 'splice') AND a.id IN (COALESCE(ua.mount_id, 0), COALESCE(da.mount_id, 0)))
           ) LIMIT 1""",
        (record_id, terminals),
    ).fetchone():
        raise HTTPException(409, "A alteração conflita com fibras já conectadas. Confira as terminações no editor de fusões.")
    for name in fields:
        changes.append(sql.SQL("{} = %s").format(sql.Identifier(name)))
        params.append(row[name])


def validate_fiber_endpoints(db, fiber_id, upstream_port_id, downstream_port_id, enclosure_id=None):
    fiber = db.execute("SELECT inventory_state FROM noc.fiber WHERE id = %s", (fiber_id,)).fetchone()
    if not fiber:
        raise HTTPException(404, "Fibra não encontrada.")
    if fiber["inventory_state"] != "free":
        raise HTTPException(409, "Libere a fibra reservada ou em manutenção antes de conectar.")
    invalid = db.execute(
        """SELECT 1 FROM noc.fiber f JOIN noc.cable c ON c.id = f.cable_id
           JOIN noc.port u ON u.id = %s JOIN noc.port d ON d.id = %s
           JOIN noc.asset ua ON ua.id = u.asset_id JOIN noc.asset da ON da.id = d.asset_id
           WHERE f.id = %s AND EXISTS (SELECT FROM noc.asset a
               WHERE a.id IN (c.origin_asset_id, c.destination_asset_id) AND a.kind <> 'pole'
                 AND a.id NOT IN (u.asset_id, d.asset_id)
                 AND NOT (a.id IS NOT DISTINCT FROM %s::bigint AND (a.id = COALESCE(ua.mount_id, 0) OR a.id = COALESCE(da.mount_id, 0))))""",
        (upstream_port_id, downstream_port_id, fiber_id, enclosure_id),
    ).fetchone()
    if invalid:
        raise HTTPException(422, "As portas não correspondem às terminações cadastradas para este cabo.")
