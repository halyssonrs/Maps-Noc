from hashlib import sha256
import json
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg import Connection
from psycopg.errors import ForeignKeyViolation, RaiseException
from psycopg.types.json import Jsonb
from pydantic import StringConstraints

from .db import database
from .geogrid_kml import MAX_UPLOAD, read_placemarks
from .geogrid_plan import plan_rows, table_for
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
        """SELECT id, code, name, 'pop' AS kind, ST_AsGeoJSON(geom, 15)::jsonb AS geometry, deleted_at IS NULL AS active FROM noc.site
           UNION ALL SELECT id, code, coalesce(name, code), kind, ST_AsGeoJSON(geom, 15)::jsonb, deleted_at IS NULL FROM noc.asset
           UNION ALL SELECT id, code, coalesce(name, code), 'cable', ST_AsGeoJSON(geom, 15)::jsonb, deleted_at IS NULL FROM noc.cable"""
    ).fetchall()
    settings = options.model_dump(exclude={"token"})
    accepted, reports = plan_rows(rows, existing, settings)
    if sum(data.get("strands") or 0 for data in accepted.values()) > 30_000:
        raise HTTPException(422, "Divida a importação em lotes com até 30.000 fibras declaradas.")
    token = sha256(upload + json.dumps([settings, accepted, reports], sort_keys=True).encode()).hexdigest()
    return rows, accepted, reports, token


def counts(reports):
    return {status: sum(row["status"] == status for row in reports) for status in ("ready", "imported", "duplicate", "rejected")}


@router.post("/preview")
def preview(upload: Upload, options: Options, db: Database):
    rows, _, reports, token = load_plan(upload, options, db)
    fields = sorted({field for row in rows for field in row.attributes if len(field) <= 300})
    return {"token": token, "rows": reports, "fields": fields, "counts": counts(reports)}


def store_element(db, data, imported):
    def ref(field, kind=None):
        target = data["references"].get(field)
        if not target or (kind is not None and (target[0] == "pop") != (kind == "site")):
            return None
        return target[2] if target[1] == "existing" else imported[target[2]]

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
    imported = {}
    sources = {row.number: row for row in rows}
    for number, data in accepted.items():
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
        result.append(row)
    summary = {"rows": result, "counts": counts(result)}
    batch = db.execute(
        """INSERT INTO noc.geogrid_import (filename, revision_end, report)
           VALUES (%s, (SELECT COALESCE(max(id), 0) FROM noc.inventory_revision), %s) RETURNING id, filename, created_at, undone_at""",
        (options.filename, Jsonb(summary)),
    ).fetchone()
    members = [{"entity": table_for(data["kind"]), "record_id": imported[number], "source": {
        "placemark_id": sources[number].source_id, "folders": sources[number].folders,
        "attributes": sources[number].attributes, "extended_xml": sources[number].extended_xml,
        "coordinates": sources[number].coordinates_text, "style": sources[number].style,
    }} for number, data in accepted.items()]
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
    try:
        status = db.execute("SELECT noc.undo_geogrid_import(%s) AS status", (batch_id,)).fetchone()["status"]
    except (ForeignKeyViolation, RaiseException) as error:
        raise HTTPException(409, "Desfazer bloqueado: há vínculos posteriores com elementos do lote.") from error
    if status == "missing":
        raise HTTPException(404, "Importação não encontrada.")
    if status == "changed":
        raise HTTPException(409, "Desfazer bloqueado: há elementos do lote alterados após a importação.")
    return import_report(batch_id, db)
