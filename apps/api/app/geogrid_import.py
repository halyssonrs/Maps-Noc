from hashlib import sha256
import json
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from psycopg.errors import ForeignKeyViolation, RaiseException
from psycopg.types.json import Jsonb
from pydantic import StringConstraints

from .db import database
from .geogrid_kml import MAX_UPLOAD, read_placemarks
from .geogrid_plan import plan_rows, table_for
from .geogrid_support import PolePlanner, annotate, INFERRED_NOTE
from .schemas import InventoryModel, Key


router = APIRouter(prefix="/api/v1/inventory/geogrid", tags=["Migração GeoGrid"])
Database = Annotated[Connection, Depends(database, scope="function")]
FieldName = Annotated[str, StringConstraints(min_length=1, max_length=300)]


class ImportOptions(InventoryModel):
    filename: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    type_field: FieldName | None = None
    code_field: FieldName | None = None
    origin_field: FieldName | None = None
    destination_field: FieldName | None = None
    pole_field: FieldName | None = None
    allow_pending_ctos: bool | None = None
    auto_supports: bool | None = None
    profile: Literal["manual", "maps_noc"] = "manual"
    pop_field: FieldName | None = None
    strands_field: FieldName | None = None
    token: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None


async def read_upload(request: Request):
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_UPLOAD:
            raise HTTPException(413, "Envie um arquivo com até 2,5 MB.")
        payload.extend(chunk)
    return bytes(payload)


Upload = Annotated[bytes, Depends(read_upload)]
Options = Annotated[ImportOptions, Query()]


def load_plan(upload, options, db, locking=False):
    try:
        rows = read_placemarks(upload, options.filename)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if locking:
        db.execute("SELECT noc.lock_geogrid_inventory()")
    if len({field for row in rows for field in row.attributes}) > 512:
        raise HTTPException(422, "Divida a importação em lotes com até 512 campos distintos.")
    existing = db.execute(
        """SELECT id, code, name, 'pop' AS kind, ST_AsGeoJSON(geom, 15)::jsonb AS geometry, deleted_at IS NULL AS active, NULL::bigint AS site_id FROM noc.site
           UNION ALL SELECT id, code, coalesce(name, code), kind, ST_AsGeoJSON(geom, 15)::jsonb, deleted_at IS NULL, site_id FROM noc.asset
           UNION ALL SELECT id, code, coalesce(name, code), 'cable', ST_AsGeoJSON(geom, 15)::jsonb, deleted_at IS NULL, NULL::bigint FROM noc.cable
           UNION ALL SELECT id, code, name, 'cto', ST_AsGeoJSON(geom, 15)::jsonb, false, site_id
             FROM noc.geogrid_pending_cto WHERE resolved_at IS NULL"""
    ).fetchall()
    settings = options.model_dump(exclude={"token"})
    catalog = {}
    if options.profile == "maps_noc":
        if locking:
            db.execute("SELECT pg_advisory_xact_lock(821014)")
        catalog = {row["kind"]: row["code"] for row in db.execute(
            "SELECT kind, code FROM noc.catalog_type_code"
        ).fetchall()}
    accepted, reports = plan_rows(rows, existing, settings, catalog)
    if any(data["kind"] == "splice" for data in accepted.values()):
        if not db.execute("SELECT 1 FROM noc.schema_migration WHERE version=37").fetchone():
            raise HTTPException(503, "Atualize o esquema do inventário (migração 037) para importar caixas de emenda.")
    if sum(data.get("strands") or 0 for data in accepted.values()) > 30_000:
        raise HTTPException(422, "Divida a importação em lotes com até 30.000 fibras declaradas.")
    token = sha256(upload + json.dumps([settings, accepted, reports], sort_keys=True).encode()).hexdigest()
    return rows, accepted, reports, token


def counts(reports):
    return {status: sum(row["status"] == status for row in reports) for status in ("ready", "imported", "duplicate", "rejected", "pending")}


@router.post("/preview")
def preview(upload: Upload, options: Options, db: Database):
    rows, _, reports, token = load_plan(upload, options, db)
    fields = sorted({field for row in rows for field in row.attributes if len(field) <= 300})
    return {"token": token, "rows": reports, "fields": fields, "counts": counts(reports)}


def resolve_ref(data, imported, field, kind=None):
    target = data["references"].get(field)
    if not target or (kind is not None and (target[0] == "pop") != (kind == "site")):
        return None
    return target[2] if target[1] == "existing" else imported[target[2]]


def source_metadata(row):
    return {"placemark_id": row.source_id, "folders": row.folders,
            "attributes": row.attributes, "extended_xml": row.extended_xml,
            "coordinates": row.coordinates_text, "style": row.style}


def store_element(db, data, imported):
    def ref(field, kind=None):
        return resolve_ref(data, imported, field, kind)

    geometry = json.dumps(data["geometry"])
    common = (data["code"], data["name"], geometry, data["notes"])
    kind = data["kind"]
    if kind == "pop":
        row = db.execute(
            "INSERT INTO noc.site (code, name, geom, notes, city) VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s) RETURNING id",
            (*common, data["city"]), prepare=False,
        ).fetchone()
    elif kind == "cable":
        row = db.execute(
            """INSERT INTO noc.cable (code, name, geom, notes, origin_asset_id, destination_asset_id,
                         origin_site_id, destination_site_id, vendor, model, construction, measured_m, reserve_m)
               VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s, %s, %s, %s, %s, %s, COALESCE(%s, 0)) RETURNING id""",
            (*common, ref("origin", "asset"), ref("destination", "asset"), ref("origin", "site"), ref("destination", "site"),
             data["vendor"], data["model"], data["construction"], data["measured"], data["reserve"]), prepare=False,
        ).fetchone()
    else:
        row = db.execute(
            """INSERT INTO noc.asset (code, name, geom, notes, kind, site_id, mount_id, cto_capacity, vendor, model)
               VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s, %s, %s, %s, %s) RETURNING id""",
            (*common, kind, ref("pop"), ref("pole"), data.get("capacity"), data.get("vendor"), data.get("model")), prepare=False,
        ).fetchone()
    return row["id"]


@router.post("/imports", status_code=201)
def create_import(upload: Upload, options: Options, db: Database):
    rows, accepted, reports, token = load_plan(upload, options, db, locking=True)
    if token != options.token:
        raise HTTPException(409, "A prévia mudou. Revise novamente antes de confirmar.")
    if not accepted:
        raise HTTPException(422, "O lote não possui registros aptos para importar.")

    batch = db.execute(
        """INSERT INTO noc.geogrid_import (filename, revision_end, report)
           VALUES (%s, 0, '{}'::jsonb) RETURNING id, filename, created_at, undone_at""",
        (options.filename,),
    ).fetchone()
    imported, pending = {}, {}
    sources = {row.number: row for row in rows}
    for number, data in accepted.items():
        if data.get("pending_support"):
            details = {key: data.get(key) for key in ("notes", "capacity", "vendor", "model")}
            if data.get("support_review_required"):
                details["support_review_required"] = data["support_review_required"]
            pending[number] = db.execute(
                """INSERT INTO noc.geogrid_pending_cto (batch_id, code, name, geom, details, source, site_id)
                   VALUES (%s, %s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s) RETURNING id""",
                (batch["id"], data["code"], data["name"], json.dumps(data["geometry"]),
                 Jsonb(details), Jsonb(source_metadata(sources[number])), resolve_ref(data, imported, "pop")),
            ).fetchone()["id"]
            continue
        imported[number] = store_element(db, data, imported)
        strand_count = data.get("strands")
        if strand_count:
            db.execute("INSERT INTO noc.fiber (cable_id, strand) SELECT %s, s FROM generate_series(1, %s) AS s",
                       (imported[number], strand_count), prepare=False)
    result = []
    for report in reports:
        number = report["row"]
        row = {key: value for key, value in report.items() if key != "geometry"}
        if number in imported:
            row.update(status="imported", record_id=imported[number])
        if number in pending:
            row.update(pending_id=pending[number])
        result.append(row)
    summary = {"rows": result, "counts": counts(result)}
    db.execute(
        """UPDATE noc.geogrid_import SET revision_end = (SELECT COALESCE(max(id), 0) FROM noc.inventory_revision),
                 report = %s WHERE id = %s""", (Jsonb(summary), batch["id"]),
    )
    def provenance(number):
        data = accepted[number]
        if data.get("generated_support"):
            return {"generated_support": True, "method": "box_coordinates",
                    "derived_from_boxes": data["derived_from_boxes"], "geometry": data["geometry"]}
        source = source_metadata(sources[number])
        if data.get("support_assignment"):
            source["support_assignment"] = data["support_assignment"]
        return source

    members = [{"entity": table_for(accepted[number]["kind"]), "record_id": record_id,
                "source": provenance(number)} for number, record_id in imported.items()]
    db.execute(
        """INSERT INTO noc.geogrid_import_record (batch_id, entity, record_id, source)
           SELECT %s, entity, record_id, source
           FROM jsonb_to_recordset(%s) AS records(entity text, record_id bigint, source jsonb)""",
        (batch["id"], Jsonb(members)),
    )
    db.execute(
        """INSERT INTO noc.geogrid_import_record (batch_id, entity, record_id)
           SELECT %s, 'fiber', f.id FROM noc.fiber f JOIN noc.geogrid_import_record i ON i.record_id = f.cable_id
           WHERE i.batch_id = %s AND i.entity = 'cable'""", (batch["id"], batch["id"]),
    )
    return {**batch, **summary}


class PendingCtoResolution(InventoryModel):
    pole_id: Key


@router.post("/pending-ctos/{pending_id}/resolve", status_code=201)
def resolve_pending_cto(pending_id: Key, resolution: PendingCtoResolution, db: Database):
    db.execute("SELECT noc.lock_geogrid_inventory()")
    pending = db.execute(
        """SELECT *, ST_AsGeoJSON(geom, 15)::jsonb AS geometry FROM noc.geogrid_pending_cto
           WHERE id = %s AND resolved_at IS NULL FOR UPDATE""", (pending_id,),
    ).fetchone()
    if not pending:
        raise HTTPException(404, "CTO pendente não encontrada.")
    pole = db.execute(
        "SELECT id, site_id FROM noc.asset WHERE id = %s AND kind = 'pole' AND deleted_at IS NULL",
        (resolution.pole_id,),
    ).fetchone()
    if not pole:
        raise HTTPException(422, "Selecione um poste ativo do inventário.")
    if db.execute("SELECT 1 FROM noc.asset WHERE lower(code) = lower(%s)", (pending["code"],)).fetchone():
        raise HTTPException(409, "O código desta CTO já existe no inventário.")
    site_id = pending["site_id"] or pole["site_id"]
    references = {"pole": ("pole", "existing", pole["id"])}
    if site_id:
        if not db.execute("SELECT 1 FROM noc.site WHERE id = %s AND deleted_at IS NULL", (site_id,)).fetchone():
            raise HTTPException(409, "O POP desta CTO não está ativo.")
        references["pop"] = ("pop", "existing", site_id)
    asset_id = promote_pending(db, pending, references)
    return {"id": asset_id, "code": pending["code"], "mount_id": pole["id"]}


def promote_pending(db, pending, references, assignment=None):
    details = dict(pending["details"])
    source = dict(pending["source"])
    if assignment:
        details["notes"] = annotate(details.get("notes") or "", INFERRED_NOTE)
        source["support_assignment"] = assignment
    asset_id = store_element(db, {
        **details, "kind": "cto", "code": pending["code"], "name": pending["name"],
        "geometry": pending["geometry"], "references": references,
    }, {})
    db.execute(
        "INSERT INTO noc.geogrid_import_record (batch_id, entity, record_id, source) VALUES (%s, 'asset', %s, %s)",
        (pending["batch_id"], asset_id, Jsonb(source)),
    )
    db.execute("UPDATE noc.geogrid_pending_cto SET resolved_asset_id = %s, resolved_at = now() WHERE id = %s",
               (asset_id, pending["id"]))
    return asset_id


def plan_pending_supports(db, locking=False):
    if locking:
        db.execute("SELECT noc.lock_geogrid_inventory()")
    pending = db.execute(
        """SELECT id, batch_id, code, name, site_id, details, source,
                  ST_AsGeoJSON(geom, 15)::jsonb AS geometry
           FROM noc.geogrid_pending_cto WHERE resolved_at IS NULL ORDER BY id LIMIT 3001"""
    ).fetchall()
    if len(pending) > 3000:
        raise HTTPException(422, "Há mais de 3.000 pendências; divida a revisão em lotes menores.")
    assets = db.execute(
        """SELECT id, code, kind, site_id, deleted_at IS NULL AS active,
                  ST_AsGeoJSON(geom, 15)::jsonb AS geometry FROM noc.asset"""
    ).fetchall()
    sites = {row["id"] for row in db.execute("SELECT id FROM noc.site WHERE deleted_at IS NULL").fetchall()}
    asset_codes = {row["code"].casefold() for row in assets}
    reserved = {("asset", code) for code in asset_codes | {row["code"].casefold() for row in pending}}
    planner = PolePlanner(assets, reserved, 1)
    pole_sites = {row["id"]: row["site_id"] for row in assets if row["kind"] == "pole" and row["active"]}
    accepted, reports = [], []
    for row in pending:
        report = {"id": row["id"], "code": row["code"], "status": "review"}
        reports.append(report)
        try:
            if row["details"].get("support_review_required"):
                raise ValueError(row["details"]["support_review_required"])
            if row["code"].casefold() in asset_codes:
                raise ValueError("O código da CTO já existe.")
            if row["site_id"] and row["site_id"] not in sites:
                raise ValueError("POP da CTO não está ativo.")
            site = ("pop", "existing", row["site_id"]) if row["site_id"] else None
            target, assignment, _ = planner.choose(row["geometry"], site, row["code"])
            if target[1] == "existing" and pole_sites.get(target[2]) and pole_sites[target[2]] not in sites:
                raise ValueError("POP do poste coincidente não está ativo.")
        except ValueError as error:
            report["reason"] = str(error)
            continue
        accepted.append((row, target, assignment))
        report.update(status="ready", **assignment)
    token = sha256(json.dumps([accepted, planner.generated, reports], sort_keys=True, default=str).encode()).hexdigest()
    return accepted, planner.generated, reports, token


def pending_support_summary(accepted, generated, reports, token):
    return {"token": token, "rows": reports, "ready": len(accepted), "generated_poles": len(generated),
            "review": len(reports) - len(accepted)}


class PendingSupportConfirmation(InventoryModel):
    token: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]


@router.post("/pending-ctos/auto-support/preview")
def preview_pending_supports(db: Database):
    return pending_support_summary(*plan_pending_supports(db))


@router.post("/pending-ctos/auto-support/confirm")
def confirm_pending_supports(data: PendingSupportConfirmation, db: Database):
    accepted, generated, reports, token = plan_pending_supports(db, locking=True)
    if data.token != token:
        raise HTTPException(409, "A prévia mudou. Revise as pendências novamente.")
    if not accepted:
        raise HTTPException(422, "Nenhuma CTO apta para vincular automaticamente.")
    imported = {}
    for number, pole in generated.items():
        pole_id = store_element(db, pole, {})
        imported[number] = pole_id
        first = next(row for row, target, _ in accepted if target[1] == "row" and target[2] == number)
        db.execute(
            "INSERT INTO noc.geogrid_import_record (batch_id, entity, record_id, source) VALUES (%s, 'asset', %s, %s)",
            (first["batch_id"], pole_id, Jsonb({"generated_support": True, "method": "pending_cto_coordinates",
                                              "derived_from_boxes": pole["derived_from_boxes"], "geometry": pole["geometry"]})),
        )
    for row, target, assignment in accepted:
        pole_id = target[2] if target[1] == "existing" else imported[target[2]]
        pole = db.execute("SELECT site_id FROM noc.asset WHERE id=%s", (pole_id,)).fetchone()
        references = {"pole": ("pole", "existing", pole_id)}
        site_id = row["site_id"] or pole["site_id"]
        if site_id:
            references["pop"] = ("pop", "existing", site_id)
        promote_pending(db, row, references, assignment)
    return pending_support_summary(accepted, generated, reports, token)



@router.get("/imports")
def list_imports(db: Database):
    return db.execute(
        """SELECT id, filename, created_at, undone_at, report->'counts' AS counts
           FROM noc.geogrid_import ORDER BY id DESC LIMIT 30"""
    ).fetchall()


@router.get("/imports/{batch_id}")
def import_report(batch_id: Key, db: Database):
    batch = db.execute("SELECT id, filename, created_at, undone_at, report FROM noc.geogrid_import WHERE id = %s", (batch_id,)).fetchone()
    if not batch:
        raise HTTPException(404, "Importação não encontrada.")
    report = batch.pop("report")
    return {**batch, **report}


@router.post("/imports/{batch_id}/undo")
def undo_import(batch_id: Key, request: Request, db: Database):
    if request.state.account.get("role") != "admin":
        raise HTTPException(403, "Apenas administradores podem desfazer um lote.")
    from .security_center import require_recent_reauth
    require_recent_reauth(db, request)
    db.execute("SELECT noc.lock_geogrid_inventory()")
    if db.execute(
        "SELECT 1 FROM noc.geogrid_pending_cto WHERE batch_id = %s AND resolved_at IS NOT NULL", (batch_id,),
    ).fetchone():
        raise HTTPException(409, "Desfazer bloqueado: há CTOs do lote já vinculadas a postes.")
    try:
        status = db.execute("SELECT noc.undo_geogrid_import(%s) AS status", (batch_id,)).fetchone()["status"]
    except (ForeignKeyViolation, RaiseException) as error:
        raise HTTPException(409, "Desfazer bloqueado: há vínculos posteriores com elementos do lote.") from error
    if status == "missing":
        raise HTTPException(404, "Importação não encontrada.")
    if status == "changed":
        raise HTTPException(409, "Desfazer bloqueado: há elementos do lote alterados após a importação.")
    db.execute("DELETE FROM noc.geogrid_pending_cto WHERE batch_id = %s AND resolved_at IS NULL", (batch_id,))
    return import_report(batch_id, db)
