from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse
from psycopg import Connection, sql
from psycopg.types.json import Jsonb

from .correlation import router as correlation_router
from .gis import check_project, router as gis_router
from .db import database, line_json, point_json
from .radius import router as radius_router
from .monitoring import router as monitoring_router
from .noc_dashboard import router as noc_router
from .optical_sandbox import router as optical_sandbox_router
from .operations import observe, router as operations_router
from .optical_port import router as optical_port_router
from .security import enabled, router as auth_router
from .schemas import (
    AssetCreate, CableCreate, CableTemplateCreate, CustomerCreate, EquipmentTemplateCreate, Key, LinkCreate,
    PopCreate, PortCreate, RecordEdit, ServiceCreate,
)
from .topology import CTO_OCCUPANCY, lock_topology, output_count, read_port, trace_customer, validate_link


app = FastAPI(title="SOUL Maps NOC", version="0.3.0", openapi_url=None if enabled() else "/openapi.json")
app.middleware("http")(observe)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, error: RequestValidationError):
    if enabled():
        return JSONResponse({"detail": "Dados da solicitação inválidos."}, status_code=422)
    return await request_validation_exception_handler(request, error)
inventory = APIRouter(prefix="/api/v1/inventory", tags=["Inventário"])
Database = Annotated[Connection, Depends(database, scope="function")]

SNAPSHOT_QUERIES = {
    "projects": "SELECT * FROM noc.gis_project ORDER BY archived, city, region, code",
    "sites": "SELECT id, code, name, notes, city, ST_AsGeoJSON(geom, 9)::jsonb AS geometry FROM noc.site ORDER BY code",
    "assets": """SELECT id, code, COALESCE(name, code) AS name, kind, site_id, mount_id, vendor, model, template_id, serial_number,
                        cto_capacity, notes, project_id, ST_AsGeoJSON(geom, 9)::jsonb AS geometry FROM noc.asset ORDER BY code""",
    "ports": """SELECT id, asset_id, label, kind, direction, notes, technology, media, connector, tx_class,
                        tx_power_dbm, rx_power_dbm, min_rx_dbm, max_loss_db, zabbix_item_key,
                        zabbix_metric_role, zabbix_max_age_seconds, revision, updated_at
                 FROM noc.port ORDER BY asset_id, label""",
    "cables": """SELECT c.id, c.code, COALESCE(c.name, c.code) AS name, c.notes, c.template_id, c.project_id,
                        c.reserve_m::float8 AS reserve_m, ST_Length(c.geom::geography, false) AS route_m,
                        ST_AsGeoJSON(c.geom, 9)::jsonb AS geometry,
                        ARRAY(SELECT pole_id FROM noc.cable_pole WHERE cable_id = c.id ORDER BY position) AS pole_ids
                 FROM noc.cable c ORDER BY c.code""",
    "fibers": "SELECT id, cable_id, strand FROM noc.fiber ORDER BY cable_id, strand",
    "backbone": """SELECT id, code, capacity_bps, ST_AsGeoJSON(geom, 9)::jsonb AS geometry
                   FROM noc.backbone_link WHERE geom IS NOT NULL ORDER BY code""",
    "customers": "SELECT id, code, name, notes, project_id, ST_AsGeoJSON(geom, 9)::jsonb AS geometry FROM noc.customer ORDER BY code",
    "services": "SELECT id, code, customer_id, ont_port_id, active FROM noc.access_service WHERE customer_id IS NOT NULL ORDER BY code",
    "links": "SELECT id, upstream_port_id, downstream_port_id, kind, fiber_id, notes FROM noc.optical_edge ORDER BY id",
    "ctos": CTO_OCCUPANCY,
    "equipment_templates": "SELECT id, name, kind, vendor, model, cto_capacity, ports FROM noc.equipment_template ORDER BY name",
    "cable_templates": "SELECT id, name, construction, vendor, model, strand_count, fibers_per_tube FROM noc.cable_template ORDER BY name",
}


@app.get("/api/v1/health")
def health(db: Database):
    db.execute("SELECT id FROM noc.customer LIMIT 1")
    return {"status": "ok"}


@inventory.get("")
def snapshot(db: Database):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    return {key: db.execute(query).fetchall() for key, query in SNAPSHOT_QUERIES.items()}


def find_asset(db, asset_id):
    asset = db.execute("SELECT id, kind, cto_capacity FROM noc.asset WHERE id = %s", (asset_id,)).fetchone()
    if not asset:
        raise HTTPException(404, "Equipamento não encontrado.")
    return asset


def validate_port_type(kind, data):
    if data.kind == "pon":
        if kind != "olt" or data.direction != "out":
            raise HTTPException(422, "Uma porta PON deve ser uma saída da OLT.")
    elif kind not in ("cto", "splitter", "splice", "ont", "odf") or (kind == "ont" and data.direction != "in"):
        raise HTTPException(422, "Essa categoria de equipamento não aceita a porta óptica indicada.")


@inventory.post("/equipment-templates", status_code=201)
def create_equipment_template(data: EquipmentTemplateCreate, db: Database):
    for port in data.ports:
        validate_port_type(data.kind, port)
    return db.execute(
        """INSERT INTO noc.equipment_template (name, kind, vendor, model, cto_capacity, ports)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""",
        (data.name, data.kind, data.vendor, data.model, data.cto_capacity,
         Jsonb([port.model_dump() for port in data.ports])),
    ).fetchone()


@inventory.post("/cable-templates", status_code=201)
def create_cable_template(data: CableTemplateCreate, db: Database):
    return db.execute(
        """INSERT INTO noc.cable_template (name, construction, vendor, model, strand_count, fibers_per_tube)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""",
        (data.name, data.construction, data.vendor, data.model, data.strand_count, data.fibers_per_tube),
    ).fetchone()


@inventory.post("/sites", status_code=201)
def create_site(data: PopCreate, db: Database):
    return db.execute(
        "INSERT INTO noc.site (code, name, geom, notes, city) VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s) RETURNING id",
        (data.code, data.name, point_json(data.point), data.notes, data.city),
    ).fetchone()


@inventory.post("/assets", status_code=201)
def create_asset(data: AssetCreate, db: Database):
    project = check_project(db, data.project_id) if data.project_id is not None else None
    site_id = data.site_id if data.site_id is not None or not project else project["site_id"]
    if data.serial_number is not None:
        lock_topology(db)
    if data.mount_id is not None:
        mount_kind = find_asset(db, data.mount_id)["kind"]
        if not ((mount_kind == "pole" and data.kind != "pole") or (mount_kind == "cto" and data.kind == "splitter")):
            raise HTTPException(422, "Escolha um poste de suporte ou uma CTO para alojar o splitter.")
    template = None
    if data.template_id is not None:
        template = db.execute(
            "SELECT kind, vendor, model, cto_capacity, ports FROM noc.equipment_template WHERE id = %s",
            (data.template_id,),
        ).fetchone()
        if not template:
            raise HTTPException(404, "Modelo de equipamento não encontrado.")
        if template["kind"] != data.kind:
            raise HTTPException(422, "O modelo selecionado pertence a outra categoria de equipamento.")
        if data.cto_capacity is not None and data.cto_capacity != template["cto_capacity"]:
            raise HTTPException(422, "A capacidade deve corresponder ao modelo selecionado.")
    asset = db.execute(
        """INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, cto_capacity, geom, notes, template_id, serial_number, project_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s) RETURNING id""",
        (data.code, data.name, data.kind, site_id, data.mount_id,
         data.vendor or (template and template["vendor"]), data.model or (template and template["model"]),
         template["cto_capacity"] if template else data.cto_capacity, point_json(data.point), data.notes,
         data.template_id, data.serial_number, data.project_id),
    ).fetchone()
    if template and template["ports"]:
        db.execute(
            """INSERT INTO noc.port (asset_id, label, kind, direction)
               SELECT %s, p.label, p.kind, p.direction
               FROM jsonb_to_recordset(%s) AS p(label text, kind text, direction text)""",
            (asset["id"], Jsonb(template["ports"])),
        )
        if data.kind == "splitter" and sum(port["direction"] == "in" for port in template["ports"]) == 1:
            db.execute(
                """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind)
                   SELECT entrance.id, exit.id, 'split' FROM noc.port AS entrance
                   JOIN noc.port AS exit ON exit.asset_id = entrance.asset_id AND exit.direction = 'out'
                   WHERE entrance.asset_id = %s AND entrance.direction = 'in'""",
                (asset["id"],),
            )
    return asset


@inventory.post("/ports", status_code=201)
def create_port(data: PortCreate, db: Database):
    lock_topology(db)
    asset = find_asset(db, data.asset_id)
    kind = asset["kind"]
    validate_port_type(kind, data)
    if kind == "cto" and data.direction == "out":
        if asset["cto_capacity"] is None or output_count(db, data.asset_id) >= asset["cto_capacity"]:
            raise HTTPException(409, "O cadastro de saídas atingiu a capacidade da CTO. Revise a capacidade cadastrada.")
    return db.execute(
        "INSERT INTO noc.port (asset_id, label, kind, direction, notes) VALUES (%s, %s, %s, %s, %s) RETURNING id",
        (data.asset_id, data.label, data.kind, data.direction, data.notes),
    ).fetchone()


@inventory.post("/cables", status_code=201)
def create_cable(data: CableCreate, db: Database):
    if data.project_id is not None:
        check_project(db, data.project_id)
    strand_count = data.strand_count
    if data.template_id is not None:
        template = db.execute("SELECT strand_count FROM noc.cable_template WHERE id = %s", (data.template_id,)).fetchone()
        if not template:
            raise HTTPException(404, "Modelo de cabo não encontrado.")
        if strand_count is not None and strand_count != template["strand_count"]:
            raise HTTPException(422, "A quantidade de fibras deve corresponder ao modelo selecionado.")
        strand_count = template["strand_count"]
    if data.pole_ids:
        poles = db.execute("SELECT id FROM noc.asset WHERE kind = 'pole' AND id = ANY(%s)", (data.pole_ids,)).fetchall()
        if len(poles) != len(data.pole_ids):
            raise HTTPException(422, "Selecione apenas postes cadastrados e sem repetição.")
    cable = db.execute(
        """INSERT INTO noc.cable (code, name, geom, notes, template_id, reserve_m, project_id)
           VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s) RETURNING id""",
        (data.code, data.name, line_json(data.line), data.notes, data.template_id, data.reserve_m, data.project_id),
    ).fetchone()
    db.execute(
        "INSERT INTO noc.fiber (cable_id, strand) SELECT %s, s FROM generate_series(1, %s) AS s",
        (cable["id"], strand_count),
    )
    if data.pole_ids:
        db.execute(
            """INSERT INTO noc.cable_pole (cable_id, pole_id, position)
               SELECT %s, id, position FROM unnest(%s::bigint[]) WITH ORDINALITY AS links(id, position)""",
            (cable["id"], data.pole_ids),
        )
    return cable


def register_service(db, customer_id, data):
    port = read_port(db, data.ont_port_id)
    if port["asset_kind"] != "ont" or port["kind"] != "optical" or port["direction"] != "in":
        raise HTTPException(422, "Vincule o serviço a uma porta óptica de entrada de uma ONU.")
    return db.execute(
        "INSERT INTO noc.access_service (code, pppoe_login, ont_port_id, customer_id) VALUES (%s, %s, %s, %s) RETURNING id",
        (data.code, data.pppoe_login, data.ont_port_id, customer_id),
    ).fetchone()


@inventory.post("/customers", status_code=201)
def create_customer(data: CustomerCreate, db: Database):
    if data.project_id is not None:
        check_project(db, data.project_id)
    customer = db.execute(
        "INSERT INTO noc.customer (code, name, geom, notes, project_id) VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s) RETURNING id",
        (data.code, data.name, point_json(data.point), data.notes, data.project_id),
    ).fetchone()
    if data.service:
        register_service(db, customer["id"], data.service)
    return customer


@inventory.post("/customers/{customer_id}/services", status_code=201)
def create_customer_service(customer_id: Key, data: ServiceCreate, db: Database):
    if not db.execute("SELECT id FROM noc.customer WHERE id = %s", (customer_id,)).fetchone():
        raise HTTPException(404, "Cliente não encontrado.")
    return register_service(db, customer_id, data)


@inventory.post("/links", status_code=201)
def create_link(data: LinkCreate, db: Database):
    lock_topology(db)
    validate_link(db, data)
    return db.execute(
        """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id, notes)
           VALUES (%s, %s, %s, %s, %s) RETURNING id""",
        (data.upstream_port_id, data.downstream_port_id, data.kind, data.fiber_id, data.notes),
    ).fetchone()


@inventory.delete("/links/{link_id}", status_code=204)
def delete_link(link_id: Key, db: Database):
    lock_topology(db)
    if not db.execute("DELETE FROM noc.optical_edge WHERE id = %s RETURNING id", (link_id,)).fetchone():
        raise HTTPException(404, "Ligação não encontrada.")
    return Response(status_code=204)


@inventory.get("/customers/{customer_id}/trace")
def get_trace(customer_id: Key, db: Database, service_id: Key | None = None):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    return trace_customer(db, customer_id, service_id)


Editable = Literal["sites", "assets", "ports", "cables", "customers", "links"]
TABLES = {"sites": "site", "assets": "asset", "ports": "port", "cables": "cable", "customers": "customer", "links": "optical_edge"}


@inventory.patch("/{kind}/{record_id}")
def edit_record(kind: Editable, record_id: Key, data: RecordEdit, db: Database):
    if (kind == "customers" and data.point is not None) or (
        kind == "assets" and "serial_number" in data.model_fields_set
    ):
        lock_topology(db)
    changes = []
    if "city" in data.model_fields_set:
        if kind != "sites":
            raise HTTPException(422, "Cidade é aplicável a POPs.")
        changes.append(sql.SQL("city = %s"))
    params = [data.city] if "city" in data.model_fields_set else []
    if data.notes is not None:
        changes.append(sql.SQL("notes = %s"))
        params.append(data.notes)
    if data.point is not None:
        if kind not in ("sites", "assets", "customers"):
            raise HTTPException(422, "Este registro não tem geometria de ponto.")
        changes.append(sql.SQL("geom = ST_GeomFromGeoJSON(%s)"))
        params.append(point_json(data.point))
    if data.line is not None:
        if kind != "cables":
            raise HTTPException(422, "A edição de linha é aplicável a cabos ópticos.")
        changes.append(sql.SQL("geom = ST_GeomFromGeoJSON(%s)"))
        params.append(line_json(data.line))
    if data.cto_capacity is not None:
        lock_topology(db)
        if kind != "assets" or find_asset(db, record_id)["kind"] != "cto":
            raise HTTPException(422, "Capacidade é aplicável a CTOs.")
        if data.cto_capacity < output_count(db, record_id):
            raise HTTPException(409, "A capacidade não pode ficar abaixo do total de saídas cadastradas.")
        changes.append(sql.SQL("cto_capacity = %s"))
        params.append(data.cto_capacity)
    for column in ("vendor", "model", "serial_number"):
        if column in data.model_fields_set:
            if kind != "assets":
                raise HTTPException(422, "Fabricante, modelo e número de série são atributos de equipamentos.")
            changes.append(sql.SQL("{} = %s").format(sql.Identifier(column)))
            params.append(getattr(data, column))
    if data.reserve_m is not None:
        if kind != "cables":
            raise HTTPException(422, "A metragem de reserva é aplicável a cabos.")
        changes.append(sql.SQL("reserve_m = %s"))
        params.append(data.reserve_m)
    if not changes:
        raise HTTPException(422, "Informe ao menos um campo editável.")
    statement = sql.SQL("UPDATE noc.{} SET {} WHERE id = %s RETURNING id").format(
        sql.Identifier(TABLES[kind]), sql.SQL(", ").join(changes)
    )
    updated = db.execute(statement, (*params, record_id)).fetchone()
    if not updated:
        raise HTTPException(404, "Registro não encontrado.")
    return updated


app.include_router(optical_port_router)
app.include_router(inventory)
app.include_router(monitoring_router)
app.include_router(radius_router)
app.include_router(correlation_router)
app.include_router(operations_router)
app.include_router(auth_router)
app.include_router(noc_router)
app.include_router(optical_sandbox_router)
app.include_router(gis_router)
