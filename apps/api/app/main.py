from .cabling import endpoint as cabling_endpoint, model_profile as cabling_model_profile
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import Connection, IntegrityError, sql
from psycopg.types.json import Jsonb

from .backbone_optics import router as backbone_optics_router
from .backbone_topology import router as backbone_topology_router
from .cable_details import DETAILS, edit_cable_details, validate_cable_details, validate_fiber_endpoints, validate_uniform_tubes
from .correlation import router as correlation_router
from .onu_import import router as onu_import_router
from .customer_locations import router as customer_locations_router
from .deletion import router as deletion_router
from .dio_panel import router as dio_router
from .db import database, line_json, point_json
from .hardware_ports import PROFILES, apply_port_plan
from .port_compatibility import supports_port_kind
from .topology_audit import router as topology_audit_router
from .gis import check_project
from .gis import router as gis_router
from .geogrid_import import router as geogrid_router
from .splice_editor import catalog_profile, router as splice_editor_router
from .cable_sangria import router as cable_sangria_router
from .monitoring_assistant import router as monitoring_assistant_router
from .monitoring import router as monitoring_router
from .integration_center import router as integration_center_router
from .netbox_routes import router as netbox_router
from .preventive_optics import router as preventive_router
from .noc_dashboard import router as noc_router
from .work_orders import router as work_orders_router
from .management_reports import router as management_reports_router
from .incident_heatmap import router as incident_heatmap_router
from .operations import observe
from .operations import router as operations_router
from .optical_port import router as optical_port_router
from .optical_sandbox import router as optical_sandbox_router
from .bidirectional_budget import router as bidirectional_budget_router
from .radius import router as radius_router
from .schemas import (
    AssetCreate,
    supports_marker_style,
    CableCreate,
    CatalogKind,
    CatalogTypeCodeUpdate,
    CableSpecification,
    CableTemplateCreate,
    CustomerCreate,
    EquipmentTemplateCreate,
    EquipmentTemplateUpdate,
    CableTemplateUpdate,
    FiberSpliceCreate,
    FiberStateChange,
    FiberInitialization,
    Key,
    LinkCreate,
    PopCreate,
    QUICK_ASSET_PREFIXES,
    PortCreate,
    RecordEdit,
    decode_catalog_image,
    ServiceCreate,
)
from .request_limits import RequestLimits
from .security import enabled
from .security import router as auth_router
from .security_center import router as security_center_router
from .user_admin import router as user_admin_router
from .topology import (
    CTO_OCCUPANCY,
    lock_topology,
    output_count,
    read_port,
    trace_customer,
    validate_link,
)

app = FastAPI(
    title="SOUL Maps NOC",
    version="0.3.0",
    openapi_url=None if enabled() else "/openapi.json",
)
app.add_middleware(RequestLimits)
app.middleware("http")(observe)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, error: RequestValidationError):
    if enabled() or request.url.path.startswith("/api/v1/correlation/onu-imports"):
        return JSONResponse(
            {"detail": "Dados da solicitação inválidos."}, status_code=422
        )
    return await request_validation_exception_handler(request, error)


inventory = APIRouter(prefix="/api/v1/inventory", tags=["Inventário"])
Database = Annotated[Connection, Depends(database, scope="function")]

SNAPSHOT_QUERIES = {
    "projects": "SELECT * FROM noc.gis_project ORDER BY archived, city, region, code",
    "pending_ctos": """SELECT id, batch_id, code, name, ST_AsGeoJSON(geom, 15)::jsonb AS geometry
                       FROM noc.geogrid_pending_cto WHERE resolved_at IS NULL ORDER BY code, id""",
    "catalog_type_codes": "SELECT kind, code FROM noc.catalog_type_code ORDER BY kind",
    "sites": """SELECT s.id, s.code, s.name, s.notes, s.city, ST_AsGeoJSON(s.geom, 9)::jsonb AS geometry,
                       t.code AS catalog_code
                FROM noc.site s LEFT JOIN noc.catalog_type_code t ON t.kind = 'pop'
                WHERE s.deleted_at IS NULL ORDER BY s.code""",
    "assets": """SELECT a.id, a.code, COALESCE(a.name, a.code) AS name, a.kind, a.site_id, a.mount_id, a.vendor,
                        a.model, a.template_id, a.serial_number, host(a.ip_address) AS ip_address, a.splitter_profile,
                        a.cto_capacity, a.capacity, a.slot_count, a.slot, a.rack_height_u, a.notes, a.project_id, a.marker_color, a.marker_style,
                        ST_AsGeoJSON(a.geom, 9)::jsonb AS geometry, noc.resolve_catalog_code(m.code, t.code) AS catalog_code
                 FROM noc.asset a LEFT JOIN noc.equipment_template m ON m.id = a.template_id
                 LEFT JOIN noc.catalog_type_code t ON t.kind = a.kind
                 WHERE a.deleted_at IS NULL ORDER BY a.code""",
    "ports": """SELECT p.id, p.asset_id, p.label, p.kind, p.direction, p.notes, p.technology, p.media, p.connector,
                       p.tx_class, p.editor_fiber_id, p.tx_power_dbm, p.rx_power_dbm, p.min_rx_dbm, p.max_loss_db,
                       p.zabbix_item_key, p.zabbix_metric_role, p.zabbix_rx_key, p.zabbix_tx_key, p.zabbix_max_age_seconds, p.revision, p.updated_at,
                       p.module_profile_code, p.module_form_factor, p.module_part_number,
                       m.label AS module_profile_label, t.code AS catalog_code
                FROM noc.port p LEFT JOIN noc.catalog_type_code t ON t.kind = p.kind
                LEFT JOIN noc.transceiver_profile m ON m.code = p.module_profile_code ORDER BY p.asset_id, p.label""",
    "cables": """SELECT c.id, c.code, COALESCE(c.name, c.code) AS name, c.notes, c.template_id, c.project_id, c.map_color, c.physical_cable_code,
                        c.reserve_m::float8 AS reserve_m, ST_Length(c.geom::geography, false) AS route_m,
                        c.measured_m::float8 AS measured_m, c.origin_asset_id, c.destination_asset_id,
                        c.origin_site_id, c.destination_site_id,
                        COALESCE(c.vendor, m.vendor) AS vendor, COALESCE(c.model, m.model) AS model,
                        COALESCE(c.construction, m.construction) AS construction,
                        COALESCE(c.tube_count, (m.strand_count + m.fibers_per_tube - 1) / m.fibers_per_tube) AS tube_count,
                        ST_AsGeoJSON(c.geom, 9)::jsonb AS geometry, noc.resolve_catalog_code(m.code, t.code) AS catalog_code,
                        ARRAY(SELECT pole_id FROM noc.cable_pole WHERE cable_id = c.id ORDER BY position) AS pole_ids
                 FROM noc.cable c LEFT JOIN noc.cable_template m ON m.id = c.template_id
                 LEFT JOIN noc.catalog_type_code t ON t.kind = 'cable' WHERE c.deleted_at IS NULL ORDER BY c.code""",
    "fibers": """WITH layout AS (
                      SELECT f.id, f.cable_id, f.strand, f.inventory_state,
                             COALESCE(m.fibers_per_tube,
                                 (count(*) OVER (PARTITION BY f.cable_id) + c.tube_count - 1) / c.tube_count) AS per_tube
                      FROM noc.fiber f JOIN noc.cable c ON c.id = f.cable_id
                      LEFT JOIN noc.cable_template m ON m.id = c.template_id
                  )
                  SELECT f.id, f.cable_id, f.strand, f.inventory_state,
                         (f.strand - 1) / f.per_tube + 1 AS tube_number,
                         (f.strand - 1) % f.per_tube + 1 AS position_in_tube,
                         CASE WHEN f.inventory_state = 'maintenance' THEN 'maintenance'
                              WHEN e.id IS NOT NULL THEN 'occupied' ELSE f.inventory_state END AS status
                  FROM layout f LEFT JOIN noc.optical_edge e ON e.fiber_id = f.id
                  ORDER BY f.cable_id, f.strand""",
    "backbone_ports": "SELECT port_a_id AS id FROM noc.backbone_link UNION SELECT port_z_id AS id FROM noc.backbone_link ORDER BY id",
    "backbone": """SELECT b.id, b.code, b.capacity_bps, ST_AsGeoJSON(b.geom, 9)::jsonb AS geometry, t.code AS catalog_code
                   FROM noc.backbone_link b LEFT JOIN noc.catalog_type_code t ON t.kind = 'backbone'
                   WHERE b.geom IS NOT NULL ORDER BY b.code""",
    "customers": """SELECT c.id, c.code, c.name, c.notes, c.project_id, ST_AsGeoJSON(c.geom, 9)::jsonb AS geometry,
                           t.code AS catalog_code
                    FROM noc.customer c LEFT JOIN noc.catalog_type_code t ON t.kind = 'customer'
                    WHERE c.deleted_at IS NULL ORDER BY c.code""",
    "services": """SELECT s.id, s.code, s.customer_id, s.ont_port_id, s.active, t.code AS catalog_code
                    FROM noc.access_service s LEFT JOIN noc.catalog_type_code t ON t.kind = 'service'
                    WHERE s.customer_id IS NOT NULL ORDER BY s.code""",
    "links": """SELECT e.id, e.upstream_port_id, e.downstream_port_id, e.kind, e.fiber_id, e.notes,
                        e.splice_in_edge_id, e.splice_out_edge_id, e.continuous, e.cord_template_id, e.secondary_dio_port_id, cord.name AS cord_model_name
                 FROM noc.optical_edge e
                 LEFT JOIN noc.equipment_template cord ON cord.id = e.cord_template_id
                 JOIN noc.port up ON up.id = e.upstream_port_id
                 JOIN noc.port down ON down.id = e.downstream_port_id
                 JOIN noc.asset ua ON ua.id = up.asset_id AND ua.deleted_at IS NULL
                 JOIN noc.asset da ON da.id = down.asset_id AND da.deleted_at IS NULL
                 ORDER BY e.id""",
    "rack_layouts": """SELECT r.rack_id, r.start_unit, r.descending FROM noc.netbox_rack_layout r
                       JOIN noc.asset a ON a.id = r.rack_id AND a.deleted_at IS NULL""",
    "rack_placements": """SELECT p.asset_id, p.rack_id, p.unit::float8 AS unit, p.height::float8 AS height, p.face, p.full_depth
                          FROM noc.netbox_rack_placement p JOIN noc.asset a ON a.id = p.asset_id AND a.deleted_at IS NULL
                          JOIN noc.asset r ON r.id = p.rack_id AND r.deleted_at IS NULL AND r.site_id = a.site_id""",
    "ctos": CTO_OCCUPANCY,
    "equipment_templates": "SELECT id, code, name, kind, vendor, model, cto_capacity, capacity, slot_count, ports, splitter_catalog, dimensions_mm, rack_height_u, (image_data IS NOT NULL) AS has_image FROM noc.equipment_template WHERE deleted_at IS NULL ORDER BY name",
    "cable_templates": """SELECT id, code, name, construction, vendor, model, strand_count, fibers_per_tube,
                                (strand_count + fibers_per_tube - 1) / fibers_per_tube AS tube_count,
                                dimensions_mm, fiber_colors, tube_colors, color_standard, fiber_marks, tube_marks,
                                fiber_type, attenuation_db_km, (image_data IS NOT NULL) AS has_image
                         FROM noc.cable_template WHERE deleted_at IS NULL ORDER BY name""",
}


@app.get("/api/v1/health")
def health(db: Database):
    db.execute("SELECT id FROM noc.customer LIMIT 1")
    return {"status": "ok"}


@inventory.get("")
def snapshot(db: Database):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    data = {key: db.execute(query).fetchall() for key, query in SNAPSHOT_QUERIES.items()}
    for port in data["ports"]:
        port["cabling"] = cabling_endpoint(port)
    for model in data["equipment_templates"]:
        if model["kind"] == "patch_cord":
            model["cabling"] = cabling_model_profile(model)
    return data


@inventory.put("/catalog/type-codes/{kind}")
def update_catalog_type_code(kind: CatalogKind, data: CatalogTypeCodeUpdate, db: Database):
    if data.code is None:
        db.execute("DELETE FROM noc.catalog_type_code WHERE kind = %s", (kind,))
        return {"kind": kind, "code": None}
    return db.execute(
        """INSERT INTO noc.catalog_type_code (kind, code) VALUES (%s, %s)
           ON CONFLICT (kind) DO UPDATE SET code = EXCLUDED.code RETURNING kind, code""",
        (kind, data.code.upper()),
    ).fetchone()


def find_asset(db, asset_id):
    asset = db.execute(
        "SELECT id, code, kind, cto_capacity, capacity, slot_count, slot FROM noc.asset WHERE id = %s",
        (asset_id,),
    ).fetchone()
    if not asset:
        raise HTTPException(404, "Equipamento não encontrado.")
    return asset


def validate_port_type(kind, data):
    if data.kind == "pon":
        if kind != "olt" or data.direction != "out":
            raise HTTPException(422, "Uma porta PON deve ser uma saída da OLT.")
    elif data.kind == "ethernet":
        if not supports_port_kind(kind, "ethernet"):
            raise HTTPException(
                422, "Essa categoria de equipamento não aceita interfaces Ethernet."
            )
    elif data.kind == "optical":
        if not supports_port_kind(kind, "optical"):
            raise HTTPException(
                422, "Essa categoria de equipamento não aceita portas ópticas."
            )
        if kind == "ont" and data.direction != "in":
            raise HTTPException(422, "A ONU deve receber a porta óptica de entrada.")
    else:
        raise HTTPException(422, "Tipo de porta inválido.")


@inventory.post("/equipment-templates", status_code=201)
def create_equipment_template(data: EquipmentTemplateCreate, db: Database):
    for port in data.ports:
        validate_port_type(data.kind, port)
    return db.execute(
        """INSERT INTO noc.equipment_template (name, kind, vendor, model, cto_capacity, capacity, slot_count, ports, code, dimensions_mm, image_data, rack_height_u)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, code""",
        (
            data.name,
            data.kind,
            data.vendor,
            data.model,
            data.cto_capacity,
            data.capacity,
            data.slot_count,
            Jsonb([port.model_dump() for port in data.ports]),
            data.code,
            Jsonb(data.dimensions_mm.model_dump(exclude_none=True)) if data.dimensions_mm else None,
            data.image_data,
            data.rack_height_u,
        ),
    ).fetchone()


@inventory.post("/cable-templates", status_code=201)
def create_cable_template(data: CableTemplateCreate, db: Database):
    return db.execute(
        """INSERT INTO noc.cable_template (name, construction, vendor, model, strand_count, fibers_per_tube,
                  code, dimensions_mm, image_data, fiber_colors, tube_colors, color_standard,
                  fiber_marks, tube_marks, fiber_type, attenuation_db_km)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id, code""",
        (
            data.name,
            data.construction,
            data.vendor,
            data.model,
            data.strand_count,
            data.fibers_per_tube,
            data.code,
            Jsonb(data.dimensions_mm.model_dump(exclude_none=True)) if data.dimensions_mm else None,
            data.image_data,
            data.fiber_colors,
            data.tube_colors,
            data.color_standard,
            data.fiber_marks,
            data.tube_marks,
            data.fiber_type,
            Jsonb(data.attenuation_db_km),
        ),
    ).fetchone()


@inventory.patch("/cable-templates/{template_id}/colors")
@inventory.patch("/cable-templates/{template_id}/specification")
def update_cable_specification(template_id: Key, data: CableSpecification, db: Database):
    values = data.model_dump(exclude_unset=True)
    if "attenuation_db_km" in values:
        values["attenuation_db_km"] = Jsonb(values["attenuation_db_km"])
    if values:
        fields = sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(field)) for field in values)
        row = db.execute(sql.SQL("UPDATE noc.cable_template SET {} WHERE id = %s RETURNING id").format(fields),
                         (*values.values(), template_id)).fetchone()
    else:
        row = db.execute("SELECT id FROM noc.cable_template WHERE id = %s", (template_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Modelo de cabo não encontrado.")
    return row


@inventory.patch("/equipment-templates/{template_id}")
def update_equipment_template(template_id: Key, data: EquipmentTemplateUpdate, db: Database):
    current = db.execute("SELECT splitter_catalog, ports FROM noc.equipment_template WHERE id = %s",
                         (template_id,)).fetchone()
    if current and current["splitter_catalog"] and (
        data.kind != "splitter" or current["ports"] != [port.model_dump() for port in data.ports]
    ):
        raise HTTPException(422, "As portas do perfil de splitter são fixas. Crie um modelo próprio para outra configuração.")
    for port in data.ports:
        validate_port_type(data.kind, port)
    row = db.execute(
        """UPDATE noc.equipment_template
              SET name = %s, kind = %s, vendor = %s, model = %s, cto_capacity = %s,
                  capacity = %s, slot_count = %s, ports = %s,
                  code = COALESCE(%s, code),
                  dimensions_mm = COALESCE(%s, dimensions_mm),
                  image_data = COALESCE(%s, image_data),
                  rack_height_u = CASE WHEN %s THEN %s ELSE rack_height_u END
            WHERE id = %s RETURNING id, code""",
        (
            data.name,
            data.kind,
            data.vendor,
            data.model,
            data.cto_capacity,
            data.capacity,
            data.slot_count,
            Jsonb([port.model_dump() for port in data.ports]),
            data.code,
            Jsonb(data.dimensions_mm.model_dump(exclude_none=True)) if data.dimensions_mm else None,
            data.image_data,
            "rack_height_u" in data.model_fields_set, data.rack_height_u,
            template_id,
        ),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Modelo de equipamento não encontrado.")
    return row


@inventory.patch("/cable-templates/{template_id}")
def update_cable_template(template_id: Key, data: CableTemplateUpdate, db: Database):
    values = {
        "name": data.name,
        "construction": data.construction,
        "vendor": data.vendor,
        "model": data.model,
        "strand_count": data.strand_count,
        "fibers_per_tube": data.fibers_per_tube,
        "code": data.code,
        "dimensions_mm": Jsonb(data.dimensions_mm.model_dump(exclude_none=True)) if data.dimensions_mm else None,
        "image_data": data.image_data,
        "fiber_colors": data.fiber_colors,
        "tube_colors": data.tube_colors,
        "color_standard": data.color_standard,
        "fiber_marks": data.fiber_marks,
        "tube_marks": data.tube_marks,
        "fiber_type": data.fiber_type,
        "attenuation_db_km": Jsonb(data.attenuation_db_km),
    }
    fields = sql.SQL(", ").join(sql.SQL("{} = %s").format(sql.Identifier(field)) for field in values)
    row = db.execute(
        sql.SQL("UPDATE noc.cable_template SET {} WHERE id = %s RETURNING id, code").format(fields),
        (*values.values(), template_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Modelo de cabo não encontrado.")
    return row


@inventory.get("/catalog/{kind}/{record_id}/image")
def catalog_image(kind: Literal["equipment", "cable"], record_id: Key, db: Database):
    table = "equipment_template" if kind == "equipment" else "cable_template"
    row = db.execute(sql.SQL("SELECT image_data FROM noc.{} WHERE id = %s").format(sql.Identifier(table)),
                     (record_id,)).fetchone()
    if not row or not row["image_data"]:
        raise HTTPException(404, "Imagem do modelo não encontrada.")
    mime, image = decode_catalog_image(row["image_data"])
    return Response(image, media_type=mime, headers={"X-Content-Type-Options": "nosniff"})


def insert_with_inventory_code(db, statement, values, code, prefix, sequence="noc.quick_inventory_code_seq"):
    if code is not None:
        return db.execute(statement + " RETURNING id, code", (code, *values)).fetchone()
    for _ in range(100):
        number = db.execute("SELECT nextval(%s::regclass) AS number", (sequence,)).fetchone()["number"]
        generated = f"{prefix}-{number:06d}"
        row = db.execute(statement + " ON CONFLICT (code) DO NOTHING RETURNING id, code",
                         (generated, *values)).fetchone()
        if row is not None:
            return row
    raise HTTPException(503, "Não foi possível gerar um código. Tente novamente.")


@inventory.post("/sites", status_code=201)
def create_site(data: PopCreate, db: Database):
    return insert_with_inventory_code(
        db, "INSERT INTO noc.site (code, name, geom, notes, city) VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s)",
        (data.name, point_json(data.point), data.notes, data.city), data.code, "POP",
    )


@app.exception_handler(IntegrityError)
async def integrity_error(request: Request, exc: IntegrityError):
    return JSONResponse(
        {"detail": "A operação viola uma regra de integridade da topologia."},
        status_code=422,
    )


@inventory.get("/port-catalog")
def hardware_port_catalog():
    return PROFILES


@inventory.post("/assets", status_code=201)
def create_asset(data: AssetCreate, db: Database):
    project = (
        check_project(db, data.project_id) if data.project_id is not None else None
    )
    site_id = (
        data.site_id if data.site_id is not None or not project else project["site_id"]
    )
    if data.serial_number is not None or data.slot is not None:
        lock_topology(db)

    template = None
    if data.template_id is not None:
        template = db.execute(
            "SELECT kind, vendor, model, cto_capacity, capacity, slot_count, ports, splitter_catalog, rack_height_u FROM noc.equipment_template WHERE id = %s AND deleted_at IS NULL",
            (data.template_id,),
        ).fetchone()
        if not template:
            raise HTTPException(404, "Modelo de equipamento não encontrado.")
        if template["kind"] != data.kind:
            raise HTTPException(
                422, "O modelo selecionado pertence a outra categoria de equipamento."
            )
        if (
            data.cto_capacity is not None
            and data.cto_capacity != template["cto_capacity"]
        ):
            raise HTTPException(
                422, "A capacidade deve corresponder ao modelo selecionado."
            )
        if (
            template["capacity"] is not None
            and data.capacity is not None
            and data.capacity != template["capacity"]
        ):
            raise HTTPException(
                422, "A capacidade deve corresponder ao modelo selecionado."
            )
        if (
            template["slot_count"] is not None
            and data.slot_count is not None
            and data.slot_count != template["slot_count"]
        ):
            raise HTTPException(
                422, "O número de posições deve corresponder ao modelo selecionado."
            )

    aerial_label = (
        "CTO"
        if data.kind == "cto"
        else "Caixa de emenda"
        if data.kind == "splice"
        else None
    )
    if aerial_label and data.mount_id is None:
        raise HTTPException(
            422, f"{aerial_label} aérea deve ser apoiada em um poste existente."
        )

    if data.mount_id is not None:
        mount = find_asset(db, data.mount_id)
        mount_kind = mount["kind"]
        if aerial_label and mount_kind != "pole":
            raise HTTPException(
                422, f"{aerial_label} aérea deve ser apoiada em um poste existente."
            )
        if data.kind == "rack":
            raise HTTPException(
                422, "Um rack não pode ser montado em outro equipamento."
            )
        if mount_kind == "rack":
            if data.kind not in (
                "olt",
                "switch",
                "router",
                "server",
                "dio",
                "optical_module",
                "equipment",
            ):
                raise HTTPException(
                    422, "Este equipamento não pode ser alojado em rack."
                )
            if data.slot is None:
                raise HTTPException(422, "Informe a posição (slot) dentro do rack.")
            if mount["slot_count"] is None or data.slot > mount["slot_count"]:
                raise HTTPException(
                    422, "O slot informado excede a capacidade do rack."
                )
        elif mount_kind == "pole":
            if data.slot is not None:
                raise HTTPException(422, "Um poste não aceita posições de rack.")
        elif mount_kind in ("cto", "splice"):
            if data.kind != "splitter" and not (mount_kind == "cto" and data.kind == "dio"):
                raise HTTPException(
                    422, "Escolha um splitter para a caixa ou um splitter ou DIO para a CTO."
                )
            if data.slot is not None:
                raise HTTPException(422, "Uma caixa não aceita posições de rack.")
        else:
            raise HTTPException(
                422, "Escolha um rack, poste, CTO ou caixa de emenda como suporte."
            )

    capacity = (
        data.capacity
        if data.capacity is not None
        else (template["capacity"] if template else None)
    )
    slot_count = (
        data.slot_count
        if data.slot_count is not None
        else (template["slot_count"] if template else None)
    )
    if data.kind == "rack":
        if slot_count is None:
            raise HTTPException(422, "Informe o número de posições do rack (U).")
        capacity = slot_count if capacity is None else capacity
        if capacity != slot_count:
            raise HTTPException(
                422, "A capacidade do rack é igual ao número de posições."
            )
    elif (
        data.kind in ("dio", "server", "patch_cord", "optical_module")
        and capacity is None
    ):
        raise HTTPException(422, "Informe a capacidade deste equipamento.")
    if slot_count is not None and capacity is not None and slot_count > capacity:
        raise HTTPException(422, "O número de posições não pode exceder a capacidade.")
    if data.slot is not None and data.mount_id is None:
        raise HTTPException(422, "Informe o rack ao definir o slot.")

    if data.kind == "olt" and template:
        for field in ("vendor", "model"):
            supplied, expected = getattr(data, field), template[field]
            if supplied and expected and supplied.casefold() != expected.casefold():
                raise HTTPException(422, "Fabricante e modelo devem corresponder ao catálogo selecionado.")
    rack_height = template.get("rack_height_u") if template else None
    if rack_height is not None and data.rack_height_u is not None and rack_height != data.rack_height_u:
        raise HTTPException(422, "A altura em U deve corresponder ao modelo selecionado.")
    rack_height = rack_height or data.rack_height_u
    profile = catalog_profile(template["splitter_catalog"]) if template and template["splitter_catalog"] else None
    insert_asset = """INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model, cto_capacity, capacity, slot_count, slot, geom, notes, template_id, serial_number, project_id, ip_address, splitter_profile, marker_color, marker_style, rack_height_u)
                      VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s, %s, %s, %s, %s, %s)"""
    values = (
        data.name,
        data.kind,
        site_id,
        data.mount_id,
        data.vendor or (template and template["vendor"]),
        data.model or (template and template["model"]),
        template["cto_capacity"] if template else data.cto_capacity,
        capacity,
        slot_count,
        data.slot,
        point_json(data.point),
        data.notes,
        data.template_id,
        data.serial_number,
        data.project_id,
        data.ip_address,
        Jsonb(profile.stored()) if profile else None,
        data.marker_color,
        data.marker_style,
        rack_height,
    )
    asset = insert_with_inventory_code(
        db, insert_asset, values, data.code, QUICK_ASSET_PREFIXES.get(data.kind),
        "noc.pole_code_seq" if data.kind == "pole" else "noc.quick_inventory_code_seq",
    )
    if template and template["ports"]:
        db.execute(
            """INSERT INTO noc.port (asset_id, label, kind, direction)
               SELECT %s, p.label, p.kind, p.direction
               FROM jsonb_to_recordset(%s) AS p(label text, kind text, direction text)""",
            (asset["id"], Jsonb(template["ports"])),
        )
        if (
            data.kind == "splitter"
            and sum(port["direction"] == "in" for port in template["ports"]) == 1
        ):
            db.execute(
                """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind)
                   SELECT entrance.id, exit.id, 'split' FROM noc.port AS entrance
                   JOIN noc.port AS exit ON exit.asset_id = entrance.asset_id AND exit.direction = 'out'
                   WHERE entrance.asset_id = %s AND entrance.direction = 'in'""",
                (asset["id"],),
            )
    if data.port_plan is not None:
        apply_port_plan(db, asset["id"], data.port_plan, template_ports=template["ports"] if template else None)
    return asset


@inventory.post("/ports", status_code=201)
def create_port(data: PortCreate, db: Database):
    lock_topology(db)
    asset = find_asset(db, data.asset_id)
    kind = asset["kind"]
    validate_port_type(kind, data)
    if kind == "cto" and data.direction == "out" and asset["cto_capacity"] is None:
        raise HTTPException(409, "Informe a capacidade real da CTO na ficha antes de cadastrar saídas.")
    if kind == "cto" and data.direction == "out" and output_count(db, data.asset_id) >= asset["cto_capacity"]:
        raise HTTPException(
            409,
            "O cadastro de saídas atingiu a capacidade da CTO. Revise a capacidade cadastrada.",
        )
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
        template = db.execute(
            "SELECT strand_count FROM noc.cable_template WHERE id = %s",
            (data.template_id,),
        ).fetchone()
        if not template:
            raise HTTPException(404, "Modelo de cabo não encontrado.")
        if strand_count is not None and strand_count != template["strand_count"]:
            raise HTTPException(
                422, "A quantidade de fibras deve corresponder ao modelo selecionado."
            )
        strand_count = template["strand_count"]
    validate_cable_details(db, {**data.model_dump(), "strands": strand_count})
    if data.pole_ids:
        poles = db.execute(
            "SELECT id FROM noc.asset WHERE kind = 'pole' AND id = ANY(%s)",
            (data.pole_ids,),
        ).fetchall()
        if len(poles) != len(data.pole_ids):
            raise HTTPException(
                422, "Selecione apenas postes cadastrados e sem repetição."
            )
    cable = db.execute(
        """INSERT INTO noc.cable (code, name, geom, notes, template_id, reserve_m, project_id,
                                 vendor, model, construction, tube_count, measured_m, origin_asset_id, destination_asset_id,
                                 origin_site_id, destination_site_id, map_color)
           VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (
            data.code,
            data.name,
            line_json(data.line),
            data.notes,
            data.template_id,
            data.reserve_m,
            data.project_id,
            *(getattr(data, key) for key in DETAILS),
            data.map_color,
        ),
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



@inventory.post("/cables/{cable_id}/initialize-fibers", status_code=201)
def initialize_cable_fibers(cable_id: Key, data: FiberInitialization, db: Database):
    # Recovery is only for a registered route with zero fibers. Never resize or
    # replace a cable with existing fibers, even if all of them appear free.
    lock_topology(db)
    cable = db.execute(
        "SELECT id, template_id FROM noc.cable WHERE id = %s AND deleted_at IS NULL FOR UPDATE",
        (cable_id,),
    ).fetchone()
    if not cable:
        raise HTTPException(404, "Cabo não encontrado.")
    if db.execute("SELECT 1 FROM noc.fiber WHERE cable_id = %s LIMIT 1", (cable_id,)).fetchone():
        raise HTTPException(409, "Este cabo já possui fibras. Atualize o inventário; nenhuma fibra foi modificada.")
    if cable["template_id"] is not None:
        model = db.execute("SELECT strand_count FROM noc.cable_template WHERE id = %s FOR SHARE",
                           (cable["template_id"],)).fetchone()
        if not model or data.strand_count != model["strand_count"] or data.tube_count is not None:
            raise HTTPException(422, "As fibras e tubos devem corresponder ao modelo de cabo cadastrado.")
    else:
        validate_uniform_tubes(data.strand_count, data.tube_count)
        db.execute("UPDATE noc.cable SET tube_count = %s WHERE id = %s", (data.tube_count, cable_id))
    db.execute("INSERT INTO noc.fiber (cable_id, strand) SELECT %s, s FROM generate_series(1, %s) AS s",
               (cable_id, data.strand_count))
    return {"id": cable_id, "strand_count": data.strand_count}


def register_service(db, customer_id, data):
    port = read_port(db, data.ont_port_id)
    if (
        port["asset_kind"] != "ont"
        or port["kind"] != "optical"
        or port["direction"] != "in"
    ):
        raise HTTPException(
            422, "Vincule o serviço a uma porta óptica de entrada de uma ONU."
        )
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
    if not db.execute(
        "SELECT id FROM noc.customer WHERE id = %s", (customer_id,)
    ).fetchone():
        raise HTTPException(404, "Cliente não encontrado.")
    return register_service(db, customer_id, data)


@inventory.post("/links", status_code=201)
def create_link(data: LinkCreate, db: Database):
    return register_link(data, db)


@inventory.post("/rack-links", status_code=201)
def create_rack_link(data: LinkCreate, db: Database):
    return register_link(data, db, rack_patch=True)


def register_link(data: LinkCreate, db: Database, *, rack_patch=False):
    lock_topology(db)
    validate_link(db, data, rack_patch=rack_patch)
    if data.fiber_id is not None:
        validate_fiber_endpoints(db, data.fiber_id, data.upstream_port_id, data.downstream_port_id)
    return db.execute(
        """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id, notes, cord_template_id, secondary_dio_port_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id""",
        (
            data.upstream_port_id,
            data.downstream_port_id,
            data.kind,
            data.fiber_id,
            data.notes,
            data.cord_template_id,
            data.secondary_dio_port_id,
        ),
    ).fetchone()


@inventory.patch("/fibers/{fiber_id}/state")
def update_fiber_state(fiber_id: Key, data: FiberStateChange, db: Database):
    lock_topology(db)
    if data.inventory_state == "reserved" and db.execute(
        "SELECT 1 FROM noc.optical_edge WHERE fiber_id = %s", (fiber_id,),
    ).fetchone():
        raise HTTPException(409, "A fibra já está ocupada por uma ligação.")
    row = db.execute("UPDATE noc.fiber SET inventory_state = %s WHERE id = %s RETURNING id, inventory_state",
                     (data.inventory_state, fiber_id)).fetchone()
    if not row:
        raise HTTPException(404, "Fibra não encontrada.")
    return row


@inventory.post("/fiber-splices", status_code=201)
def create_fiber_splice(data: FiberSpliceCreate, db: Database):
    lock_topology(db)
    edges = {row["fiber_id"]: row for row in db.execute(
        """SELECT e.id, e.fiber_id, f.cable_id, f.inventory_state, e.upstream_port_id, e.downstream_port_id,
                  u.asset_id AS upstream_asset_id, d.asset_id AS downstream_asset_id
           FROM noc.optical_edge e JOIN noc.fiber f ON f.id = e.fiber_id
           JOIN noc.port u ON u.id = e.upstream_port_id JOIN noc.port d ON d.id = e.downstream_port_id
           WHERE e.fiber_id = ANY(%s)""", ([data.upstream_fiber_id, data.downstream_fiber_id],),
    ).fetchall()}
    upstream = edges.get(data.upstream_fiber_id)
    downstream = edges.get(data.downstream_fiber_id)
    if not upstream or not downstream:
        raise HTTPException(422, "Termine as duas fibras no equipamento antes de registrar a fusão.")
    if upstream["cable_id"] == downstream["cable_id"] or upstream["downstream_asset_id"] != downstream["upstream_asset_id"]:
        raise HTTPException(422, "Selecione cabos distintos terminados no mesmo equipamento, na ordem do caminho óptico.")
    if upstream["inventory_state"] != "free" or downstream["inventory_state"] != "free":
        raise HTTPException(409, "As fibras em manutenção precisam ser liberadas antes de registrar a fusão.")
    link = LinkCreate(kind="patch", upstream_port_id=upstream["downstream_port_id"],
                      downstream_port_id=downstream["upstream_port_id"], notes=data.notes)
    validate_link(db, link)
    return db.execute(
        """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, notes, splice_in_edge_id, splice_out_edge_id)
           VALUES (%s, %s, 'patch', %s, %s, %s) RETURNING id""",
        (link.upstream_port_id, link.downstream_port_id, link.notes, upstream["id"], downstream["id"]),
    ).fetchone()


@inventory.delete("/links/{link_id}", status_code=204)
def delete_link(link_id: Key, db: Database):
    lock_topology(db)
    if not db.execute(
        "DELETE FROM noc.optical_edge WHERE id = %s RETURNING id", (link_id,)
    ).fetchone():
        raise HTTPException(404, "Ligação não encontrada.")
    return Response(status_code=204)


@inventory.get("/customers/{customer_id}/trace")
def get_trace(customer_id: Key, db: Database, service_id: Key | None = None):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    return trace_customer(db, customer_id, service_id)


Editable = Literal["sites", "assets", "ports", "cables", "customers", "links"]
TABLES = {
    "sites": "site",
    "assets": "asset",
    "ports": "port",
    "cables": "cable",
    "customers": "customer",
    "links": "optical_edge",
}


@inventory.patch("/{kind}/{record_id}")
def edit_record(kind: Editable, record_id: Key, data: RecordEdit, db: Database):
    if (kind in ("customers", "sites") and data.point is not None) or (
        kind == "assets" and "serial_number" in data.model_fields_set
    ):
        lock_topology(db)
    changes = []
    params: list[object] = [data.city] if "city" in data.model_fields_set else []
    if "city" in data.model_fields_set:
        if kind != "sites":
            raise HTTPException(422, "Cidade é aplicável a POPs.")
        changes.append(sql.SQL("city = %s"))
    if data.name is not None:
        if kind not in ("sites", "assets", "customers", "cables"):
            raise HTTPException(422, "O nome é aplicável a POPs, equipamentos, clientes e cabos.")
        changes.append(sql.SQL("name = %s"))
        params.append(data.name)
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
    if "marker_color" in data.model_fields_set:
        if kind != "assets":
            raise HTTPException(422, "A cor do ícone é aplicável a equipamentos do inventário.")
        changes.append(sql.SQL("marker_color = %s"))
        params.append(data.marker_color)
    if "marker_style" in data.model_fields_set:
        if kind != "assets" or not supports_marker_style(find_asset(db, record_id)["kind"], data.marker_style):
            raise HTTPException(422, "O formato do ícone não é aplicável a este equipamento.")
        changes.append(sql.SQL("marker_style = %s"))
        params.append(data.marker_style)
    if "map_color" in data.model_fields_set:
        if kind != "cables":
            raise HTTPException(422, "A cor no mapa é aplicável a cabos ópticos.")
        changes.append(sql.SQL("map_color = %s"))
        params.append(data.map_color)
    if data.cto_capacity is not None:
        lock_topology(db)
        if kind != "assets" or find_asset(db, record_id)["kind"] != "cto":
            raise HTTPException(422, "Capacidade é aplicável a CTOs.")
        if data.cto_capacity < output_count(db, record_id):
            raise HTTPException(
                409,
                "A capacidade não pode ficar abaixo do total de saídas cadastradas.",
            )
        changes.append(sql.SQL("cto_capacity = %s"))
        params.append(data.cto_capacity)
    if kind == "cables" and set(DETAILS) & data.model_fields_set:
        lock_topology(db)
        edit_cable_details(db, record_id, data, changes, params)
    elif set(DETAILS[2:]) & data.model_fields_set:
        raise HTTPException(422, "Os detalhes informados são aplicáveis a cabos.")
    for column in (("serial_number",) if kind == "cables" else ("vendor", "model", "serial_number")):
        if column in data.model_fields_set:
            if kind != "assets":
                raise HTTPException(
                    422,
                    "Fabricante, modelo e número de série são atributos de equipamentos.",
                )
            changes.append(sql.SQL("{} = %s").format(sql.Identifier(column)))
            params.append(getattr(data, column))
    if data.reserve_m is not None:
        if kind != "cables":
            raise HTTPException(422, "A metragem de reserva é aplicável a cabos.")
        changes.append(sql.SQL("reserve_m = %s"))
        params.append(data.reserve_m)
    if "ip_address" in data.model_fields_set:
        if kind != "assets":
            raise HTTPException(422, "O endereço IP é aplicável a equipamentos.")
        changes.append(sql.SQL("ip_address = %s"))
        params.append(data.ip_address)
    layout_fields = {"capacity", "slot_count", "slot", "mount_id", "site_id", "rack_height_u"}
    if layout_fields & data.model_fields_set:
        if kind != "assets":
            raise HTTPException(
                422, "Configuração de equipamento é aplicável somente a equipamentos."
            )
        lock_topology(db)
        asset = find_asset(db, record_id)
        if (
            asset["kind"] == "rack"
            and "slot" in data.model_fields_set
            and data.slot is not None
        ):
            raise HTTPException(422, "Um rack não possui posições de slot.")
        if (
            asset["kind"] == "rack"
            and "mount_id" in data.model_fields_set
            and data.mount_id is not None
        ):
            raise HTTPException(
                422, "Um rack não pode ser montado em outro equipamento."
            )
        aerial_label = (
            "CTO"
            if asset["kind"] == "cto"
            else "Caixa de emenda"
            if asset["kind"] == "splice"
            else None
        )
        if (
            aerial_label
            and "mount_id" in data.model_fields_set
            and data.mount_id is None
        ):
            raise HTTPException(
                422, f"{aerial_label} aérea deve manter um poste de suporte."
            )
        if data.mount_id is not None and data.mount_id != record_id:
            mount = find_asset(db, data.mount_id)
            mount_kind = mount["kind"]
            if aerial_label and mount_kind != "pole":
                raise HTTPException(
                    422, f"{aerial_label} aérea deve ser apoiada em um poste existente."
                )
            if mount_kind == "rack":
                if asset["kind"] not in (
                    "olt",
                    "switch",
                    "router",
                    "server",
                    "dio",
                    "optical_module",
                    "equipment",
                ):
                    raise HTTPException(
                        422, "Este equipamento não pode ser alojado em rack."
                    )
                slot = (
                    data.slot
                    if "slot" in data.model_fields_set and data.slot is not None
                    else asset["slot"]
                )
                if slot is None:
                    raise HTTPException(422, "Informe a posição (slot) dentro do rack.")
                if mount["slot_count"] is None or slot > mount["slot_count"]:
                    raise HTTPException(
                        422, "O slot informado excede a capacidade do rack."
                    )
            elif mount_kind == "pole":
                if "slot" in data.model_fields_set and data.slot is not None:
                    raise HTTPException(422, "Um poste não aceita posições de rack.")
            elif mount_kind in ("cto", "splice"):
                if asset["kind"] != "splitter" and not (mount_kind == "cto" and asset["kind"] == "dio"):
                    raise HTTPException(
                        422, "Escolha um splitter para a caixa ou um splitter ou DIO para a CTO."
                    )
                if "slot" in data.model_fields_set and data.slot is not None:
                    raise HTTPException(422, "Uma caixa não aceita posições de rack.")
            else:
                raise HTTPException(
                    422, "Escolha um rack, poste, CTO ou caixa de emenda como suporte."
                )
            if (
                mount_kind != "rack"
                and "slot" not in data.model_fields_set
                and asset["slot"] is not None
            ):
                changes.append(sql.SQL("slot = %s"))
                params.append(None)
        if "mount_id" in data.model_fields_set and data.mount_id is None:
            next_slot = data.slot if "slot" in data.model_fields_set else asset["slot"]
            if asset["kind"] == "rack" or next_slot is not None:
                raise HTTPException(
                    422,
                    "Equipamento montado não pode ser desmontado sem remover o slot.",
                )
        if "slot" in data.model_fields_set and data.slot is not None:
            mount_id = (
                data.mount_id
                if "mount_id" in data.model_fields_set
                else asset["mount_id"]
            )
            mount = find_asset(db, mount_id) if mount_id is not None else None
            if (
                mount is None
                or mount["kind"] != "rack"
                or mount["slot_count"] is None
                or data.slot > mount["slot_count"]
            ):
                raise HTTPException(
                    422, "O slot informado excede a capacidade do rack."
                )
        if (
            "site_id" in data.model_fields_set
            and data.site_id is not None
            and not db.execute(
                "SELECT id FROM noc.site WHERE id = %s", (data.site_id,)
            ).fetchone()
        ):
            raise HTTPException(404, "POP não encontrado.")
        effective_capacity = (
            data.capacity
            if "capacity" in data.model_fields_set and data.capacity is not None
            else asset["capacity"]
        )
        effective_slot_count = (
            data.slot_count
            if "slot_count" in data.model_fields_set and data.slot_count is not None
            else asset["slot_count"]
        )
        if (
            data.capacity is not None
            and data.slot_count is not None
            and data.capacity < data.slot_count
        ):
            raise HTTPException(
                422, "O número de posições não pode exceder a capacidade."
            )
        if asset["kind"] == "rack":
            if (
                effective_slot_count is None
                or effective_capacity is None
                or effective_slot_count != effective_capacity
            ):
                raise HTTPException(
                    422, "A capacidade do rack é igual ao número de posições."
                )
        elif (
            effective_slot_count is not None
            and effective_capacity is not None
            and effective_slot_count > effective_capacity
        ):
            raise HTTPException(
                422, "O número de posições não pode exceder a capacidade."
            )
        if "site_id" in data.model_fields_set:
            changes.append(sql.SQL("site_id = %s"))
            params.append(data.site_id)
        if "mount_id" in data.model_fields_set:
            changes.append(sql.SQL("mount_id = %s"))
            params.append(data.mount_id)
        if "slot" in data.model_fields_set:
            changes.append(sql.SQL("slot = %s"))
            params.append(data.slot)
        if "slot_count" in data.model_fields_set:
            changes.append(sql.SQL("slot_count = %s"))
            params.append(data.slot_count)
        if "rack_height_u" in data.model_fields_set:
            if asset["kind"] == "rack" or db.execute(
                "SELECT 1 FROM noc.netbox_rack_placement WHERE asset_id=%s", (record_id,)
            ).fetchone():
                raise HTTPException(422, "A altura desta montagem é definida pelo rack ou pelo NetBox.")
            if data.rack_height_u is None:
                raise HTTPException(422, "Informe a altura real em U.")
            changes.append(sql.SQL("rack_height_u = %s"))
            params.append(data.rack_height_u)
        if "capacity" in data.model_fields_set:
            changes.append(sql.SQL("capacity = %s"))
            params.append(data.capacity)
    if data.port_plan is not None:
        if kind != "assets":
            raise HTTPException(422, "O perfil de portas se aplica apenas a equipamentos.")
        lock_topology(db)
        if not changes:
            apply_port_plan(db, record_id, data.port_plan)
            return {"id": record_id}
    if not changes:
        raise HTTPException(422, "Informe ao menos um campo editável.")
    statement = sql.SQL("UPDATE noc.{} SET {} WHERE id = %s RETURNING id").format(
        sql.Identifier(TABLES[kind]), sql.SQL(", ").join(changes)
    )
    updated = db.execute(statement, (*params, record_id)).fetchone()
    if not updated:
        raise HTTPException(404, "Registro não encontrado.")
    if data.port_plan is not None:
        apply_port_plan(db, record_id, data.port_plan)
    return updated


app.include_router(optical_port_router)
app.include_router(inventory)
app.include_router(topology_audit_router)
app.include_router(backbone_topology_router)
app.include_router(backbone_optics_router)
app.include_router(dio_router)
app.include_router(deletion_router)
app.include_router(monitoring_router)
app.include_router(monitoring_assistant_router)
app.include_router(preventive_router)
app.include_router(netbox_router)
app.include_router(integration_center_router)
app.include_router(radius_router)
app.include_router(correlation_router)
app.include_router(onu_import_router)
app.include_router(customer_locations_router)
app.include_router(operations_router)
app.include_router(auth_router)
app.include_router(security_center_router)
app.include_router(user_admin_router)
app.include_router(incident_heatmap_router)
app.include_router(noc_router)
app.include_router(work_orders_router)
app.include_router(management_reports_router)
app.include_router(optical_sandbox_router)
app.include_router(bidirectional_budget_router)
app.include_router(gis_router)
app.include_router(geogrid_router)
app.include_router(splice_editor_router)
app.include_router(cable_sangria_router)
