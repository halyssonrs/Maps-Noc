"""Import customer WGS84 locations from a reviewed, read-only external export."""
import csv
import hashlib
import io
import json
from collections import Counter, defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg import Connection
from pydantic import Field, ValidationError

from .db import database
from .schemas import Code, InventoryModel, Latitude, Longitude
from .security import audit_operation
from .topology import lock_topology

router = APIRouter(prefix="/api/v1/inventory/customer-locations", tags=["Inventário"])
Database = Annotated[Connection, Depends(database, scope="function")]


class Location(InventoryModel):
    username: Annotated[str, Field(min_length=1, max_length=253)]
    customer_code: Code | None = None
    longitude: Longitude
    latitude: Latitude


class ImportFile(InventoryModel):
    format: Literal["csv", "json"]
    content: Annotated[str, Field(min_length=1, max_length=2_500_000)]
    source: Literal["radius", "erp", "field", "other"]


class ApplyFile(ImportFile):
    preview_token: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    confirmed: bool = False


def parse(data):
    raw = data.content.lstrip("\ufeff")
    try:
        if data.format == "json":
            rows = json.loads(raw)
        else:
            header = raw.splitlines()[0]
            delimiter = ";" if ";" in header else ","
            reader = csv.DictReader(io.StringIO(raw), delimiter=delimiter, strict=True)
            fields = reader.fieldnames or []
            allowed = {"username", "customer_code", "longitude", "latitude"}
            if len(fields) != len(set(fields)) or not {"username", "longitude", "latitude"} <= set(fields) <= allowed:
                raise ValueError
            rows = list(reader)
            for row in rows:
                if row.get("customer_code") == "":
                    row.pop("customer_code")
        if not isinstance(rows, list) or not 1 <= len(rows) <= 250:
            raise ValueError
    except (ValueError, csv.Error, IndexError, RecursionError) as error:
        raise HTTPException(422, "Use CSV ou JSON com 1 a 250 linhas e os campos username, longitude, latitude; customer_code é opcional.") from error
    return rows


def plan(db, data, *, lock=False):
    rows = parse(data)
    valid = []
    result = []
    for i, raw in enumerate(rows, 1):
        item = {"row": i, "action": "blocked", "issues": []}
        result.append(item)
        try:
            # bool (JSON) is not a coordinate; 0,0 is often a missing GPS placeholder.
            if not isinstance(raw, dict) or any(isinstance(raw.get(k), bool) for k in ("longitude", "latitude")):
                raise ValueError
            loc = Location.model_validate(raw)
            if loc.longitude == loc.latitude == 0:
                raise ValueError
        except (ValidationError, ValueError):
            item["issues"].append("Login ou coordenadas inválidas. Use graus decimais WGS84; 0,0 não é aceito.")
            valid.append(None)
            continue
        valid.append(loc)

    matches = defaultdict(list)
    usernames = sorted({loc.username for loc in valid if loc})
    if usernames:
        query = """SELECT s.id AS service_id, s.pppoe_login AS username, c.id, c.code,
                          ST_X(c.geom) AS longitude, ST_Y(c.geom) AS latitude
                   FROM noc.access_service s JOIN noc.customer c ON c.id = s.customer_id
                   WHERE s.active AND c.deleted_at IS NULL AND s.pppoe_login = ANY(%s)
                   ORDER BY c.id, s.id"""
        if lock:
            query += " FOR UPDATE OF c, s"
        for row in db.execute(query, (usernames,)).fetchall():
            matches[row["username"]].append(row)

    counts = Counter()
    records = []
    for loc, item in zip(valid, result):
        if not loc:
            records.append(None)
            continue
        found = matches[loc.username]
        if len(found) != 1 or (loc.customer_code is not None and found[0]["code"] != loc.customer_code):
            item["issues"].append("O login exato não corresponde a um único cliente ativo com este código.")
            records.append(None)
            continue
        row = found[0]
        counts[row["id"]] += 1
        before = [row["longitude"], row["latitude"]]
        after = [loc.longitude, loc.latitude]
        item.update(customer_code=row["code"], before=before, after=after,
                    action="unchanged" if before == after else "update")
        records.append({"customer_id": row["id"], "service_id": row["service_id"], "username": loc.username,
                        "before": before, "after": after})
    for record, item in zip(records, result):
        if record and counts[record["customer_id"]] > 1:
            item["action"] = "blocked"
            item["issues"].append("O mesmo cliente aparece mais de uma vez no lote.")
    token = None
    if all(not item["issues"] for item in result):
        token = hashlib.sha256(json.dumps([data.source, records], sort_keys=True, allow_nan=False).encode()).hexdigest()
    return {"rows": result, "preview_token": token}, records


@router.post("/preview")
def preview(data: ImportFile, db: Database, response: Response):
    # The dependency already initializes transaction-local audit variables, so
    # this statement performs reads only but need not change isolation level.
    response.headers["Cache-Control"] = "no-store"
    return plan(db, data)[0]


@router.post("/apply")
def apply(data: ApplyFile, db: Database, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    if not data.confirmed:
        raise HTTPException(422, "Confirme a prévia antes de atualizar as coordenadas.")
    lock_topology(db)
    result, records = plan(db, data, lock=True)
    if result["preview_token"] != data.preview_token:
        raise HTTPException(409, "O lote ou o inventário mudou. Gere outra prévia.")
    changed = 0
    for record in records:
        if record["before"] == record["after"]:
            continue
        db.execute("UPDATE noc.customer SET geom = ST_SetSRID(ST_MakePoint(%s, %s), 4326) WHERE id = %s",
                   (*record["after"], record["customer_id"]))
        changed += 1
    account = getattr(request.state, "account", {})
    audit_operation(db, account.get("id"), "customer_location_import", "200", request.state.request_id,
                    "customer", None, {"source": data.source, "updated": changed, "unchanged": len(records) - changed})
    return {"updated": changed, "unchanged": len(records) - changed}
