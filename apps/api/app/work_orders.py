"""Independent service workflow for persisted live NOC incidents."""
import base64
import binascii
import io
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import Field, StrictBool, StringConstraints, model_validator

from .schemas import InventoryModel
from .security import Database, audit_operation

router = APIRouter(prefix="/api/v1/noc/work-orders", tags=["Ordens de serviço"])

Key = Annotated[int, Field(gt=0, le=2**63 - 1)]
Revision = Annotated[int, Field(strict=True, gt=0, le=2**31 - 1)]
Status = Literal["new", "acknowledged", "in_progress", "resolved", "cancelled"]
Team = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=4, max_length=160)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
MAX_IMAGE_INPUT = 500_000
MAX_IMAGE_OUTPUT = 750_000
MAX_PIXELS = 12_000_000
MAX_PHOTOS = 5
MAX_EVIDENCE = 200
TERMINAL = {"resolved", "cancelled"}
TRANSITIONS = {
    "new": {"acknowledged", "cancelled"},
    "acknowledged": {"in_progress", "cancelled"},
    "in_progress": {"resolved", "cancelled"},
}

ORDER_COLUMNS = """w.id, w.incident_id, w.title, w.team, w.status, w.revision,
    w.created_at, w.updated_at, w.acknowledged_at,w.started_at,w.closed_at,
    i.opened_at AS incident_opened_at, i.resolved_at AS telemetry_resolved_at,
    i.olt_id, i.pon_id, i.details->>'olt' AS olt_label, i.details->>'pon' AS pon_label,
    i.details->>'site_code' AS site_code, i.details->>'area' AS area"""
ORDERS = "noc.work_order w JOIN noc.optical_incident i ON i.id=w.incident_id"


class CreateOrder(InventoryModel):
    incident_id: Key
    title: Title
    team: Team | None = None
    note: Note | None = None


class Assign(InventoryModel):
    revision: Revision
    team: Team


class Transition(InventoryModel):
    revision: Revision
    status: Literal["acknowledged", "in_progress", "resolved", "cancelled"]
    note: Note | None = None
    confirmed: StrictBool = False


class Evidence(InventoryModel):
    revision: Revision
    kind: Literal["note", "measurement", "photo"]
    note: Note
    measured_dbm: Annotated[float, Field(ge=-100, le=30, allow_inf_nan=False)] | None = None
    wavelength_nm: Literal[1270, 1310, 1490, 1550, 1577, 1625, 1650] | None = None
    photo_base64: Annotated[str, StringConstraints(max_length=4 * ((MAX_IMAGE_INPUT + 2) // 3))] | None = None

    @model_validator(mode="after")
    def consistent(self):
        if ((self.measured_dbm is not None) != (self.kind == "measurement") or
                (self.wavelength_nm is not None) != (self.kind == "measurement") or
                (self.photo_base64 is not None) != (self.kind == "photo")):
            raise ValueError("Evidência incompatível com o tipo informado.")
        return self


def actor(request):
    account = getattr(request.state, "account", {})
    if account.get("role") not in {"operator", "admin"}:
        raise HTTPException(403, "Seu perfil não pode acessar ordens de serviço.")
    return account.get("id")


def one_order(db, order_id):
    row = db.execute(f"SELECT {ORDER_COLUMNS} FROM {ORDERS} WHERE w.id=%s", (order_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Ordem de serviço não encontrada.")
    return row


def event(db, request, account, order_id, kind, *, note=None, status=None, team=None,
          measured_dbm=None, wavelength_nm=None, photo_jpeg=None):
    row = db.execute(
        """INSERT INTO noc.work_order_event
           (order_id,actor_id,kind,note,status,team,measured_dbm,wavelength_nm,photo_jpeg)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id""",
        (order_id,account,kind,note,status,team,measured_dbm,wavelength_nm,photo_jpeg),
    ).fetchone()
    audit_operation(db, account, "work_order_" + kind, 201 if kind == "created" else 200,
                    request.state.request_id, "work_order", order_id,
                    {"event_id": row["id"], **({"status": status} if status else {})})


def lock_open(db, order_id, revision):
    row = db.execute(
        "SELECT status,team,revision FROM noc.work_order WHERE id=%s FOR UPDATE", (order_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Ordem de serviço não encontrada.")
    if row["revision"] != revision:
        raise HTTPException(409, "A ordem mudou em outra sessão. Atualize antes de continuar.")
    if row["status"] in TERMINAL:
        raise HTTPException(409, "A ordem já está encerrada.")
    return row


def safe_photo(encoded):
    try:
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > MAX_IMAGE_INPUT:
            raise ValueError("Imagem excede limite.")
        with Image.open(io.BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as image:
            if (getattr(image, "n_frames", 1) != 1 or image.width < 1 or image.height < 1 or
                    image.width * image.height > MAX_PIXELS):
                raise ValueError("Imagem excede limite.")
            clean = ImageOps.exif_transpose(image).convert("RGB")
            clean.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
            # Re-encode only pixels; no original EXIF, URL, filename or other metadata.
            clean.info.clear()
            output = io.BytesIO()
            clean.save(output, format="JPEG", quality=83)
            result = output.getvalue()
            if len(result) > MAX_IMAGE_OUTPUT:
                raise ValueError("Imagem excede limite.")
            return result
    except (ValueError, TypeError, binascii.Error, OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(422, "Envie foto JPEG, PNG ou WebP válida, sem animação, até 500 kB e 12 MP.") from None


@router.get("")
def list_orders(
    request: Request, db: Database,
    status: Status | None = None, incident_id: Key | None = None,
    before: Annotated[int | None, Query(gt=0, le=2**63-1)] = None,
):
    actor(request)
    clauses, params = [], []
    for condition, value in (("w.status=%s", status), ("w.incident_id=%s", incident_id), ("w.id<%s", before)):
        if value is not None:
            clauses.append(condition)
            params.append(value)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    rows = db.execute(f"SELECT {ORDER_COLUMNS} FROM {ORDERS}{where} ORDER BY w.id DESC LIMIT 31", params).fetchall()
    return {"rows": rows[:30], "next_before": rows[29]["id"] if len(rows) > 30 else None}


@router.post("", status_code=201)
def create_order(data: CreateOrder, request: Request, db: Database):
    account = actor(request)
    if not db.execute(
        "SELECT 1 FROM noc.optical_incident WHERE id=%s AND source_mode='live'", (data.incident_id,),
    ).fetchone():
        raise HTTPException(404, "Incidente real não encontrado. Incidentes de demonstração não geram ordens.")
    row = db.execute(
        """INSERT INTO noc.work_order (incident_id,title,team,created_by) VALUES (%s,%s,%s,%s)
           ON CONFLICT (incident_id) DO NOTHING RETURNING id""",
        (data.incident_id,data.title,data.team,account),
    ).fetchone()
    if not row:
        raise HTTPException(409, "Já existe ordem de serviço para este incidente. Atualize a lista.")
    event(db, request, account, row["id"], "created", note=data.note, team=data.team, status="new")
    return one_order(db, row["id"])


@router.get("/{order_id}")
def order_detail(order_id: Key, request: Request, db: Database,
                 before: Annotated[int | None, Query(gt=0, le=2**63-1)] = None):
    actor(request)
    order = one_order(db, order_id)
    events = db.execute(
        """SELECT e.id,e.kind,e.happened_at,e.note,e.status,e.team,e.measured_dbm::float8 AS measured_dbm,
                  e.wavelength_nm,e.photo_jpeg IS NOT NULL AS has_photo,a.username AS actor
           FROM noc.work_order_event e LEFT JOIN noc.operator_account a ON a.id=e.actor_id
           WHERE e.order_id=%s AND (%s::bigint IS NULL OR e.id<%s) ORDER BY e.id DESC LIMIT 51""",
        (order_id,before,before),
    ).fetchall()
    return {"order": order, "events": events[:50], "next_before": events[49]["id"] if len(events) > 50 else None}


@router.post("/{order_id}/assign")
def assign_order(order_id: Key, data: Assign, request: Request, db: Database):
    account = actor(request)
    prior = lock_open(db, order_id, data.revision)
    if prior["team"] == data.team:
        return one_order(db, order_id)
    db.execute(
        """UPDATE noc.work_order SET team=%s,revision=revision+1,updated_at=greatest(updated_at,clock_timestamp())
           WHERE id=%s""", (data.team,order_id),
    )
    event(db, request, account, order_id, "assignment", team=data.team)
    return one_order(db, order_id)


@router.post("/{order_id}/transition")
def transition_order(order_id: Key, data: Transition, request: Request, db: Database):
    account = actor(request)
    prior = lock_open(db, order_id, data.revision)
    if data.status not in TRANSITIONS[prior["status"]]:
        raise HTTPException(409, "Transição inválida: reconheça e inicie o atendimento antes de concluir.")
    if data.status == "in_progress" and not prior["team"]:
        raise HTTPException(422, "Atribua uma equipe antes de iniciar o atendimento.")
    if data.status in TERMINAL and not (data.confirmed and data.note and len(data.note) >= 4):
        raise HTTPException(422, "Informe o motivo/solução e confirme o encerramento.")
    db.execute(
        """WITH t AS (SELECT greatest(updated_at,clock_timestamp()) AS stamp FROM noc.work_order WHERE id=%s)
           UPDATE noc.work_order SET status=%s,revision=revision+1,updated_at=t.stamp,
             acknowledged_at=CASE WHEN %s='acknowledged' THEN t.stamp ELSE acknowledged_at END,
             started_at=CASE WHEN %s='in_progress' THEN t.stamp ELSE started_at END,
             closed_at=CASE WHEN %s IN ('resolved','cancelled') THEN t.stamp ELSE closed_at END
           FROM t WHERE id=%s""",
        (order_id,data.status,data.status,data.status,data.status,order_id),
    )
    event(db, request, account, order_id, "transition", note=data.note, status=data.status)
    return one_order(db, order_id)


@router.post("/{order_id}/evidence")
def add_evidence(order_id: Key, data: Evidence, request: Request, db: Database):
    account = actor(request)
    photo = safe_photo(data.photo_base64) if data.photo_base64 is not None else None
    lock_open(db, order_id, data.revision)
    counts = db.execute(
        """SELECT count(*) AS total,count(*) FILTER (WHERE kind='photo') AS photos
           FROM noc.work_order_event WHERE order_id=%s AND kind IN ('note','measurement','photo')""", (order_id,),
    ).fetchone()
    if counts["total"] >= MAX_EVIDENCE or (photo and counts["photos"] >= MAX_PHOTOS):
        raise HTTPException(409, "Limite de evidências da ordem atingido (até cinco fotos e 200 evidências).")
    db.execute(
        "UPDATE noc.work_order SET revision=revision+1,updated_at=greatest(updated_at,clock_timestamp()) WHERE id=%s",
        (order_id,),
    )
    event(db, request, account, order_id, data.kind, note=data.note, measured_dbm=data.measured_dbm,
          wavelength_nm=data.wavelength_nm, photo_jpeg=photo)
    return one_order(db, order_id)


@router.get("/{order_id}/photos/{event_id}")
def view_photo(order_id: Key, event_id: Key, request: Request, db: Database):
    actor(request)
    row = db.execute(
        "SELECT photo_jpeg FROM noc.work_order_event WHERE id=%s AND order_id=%s AND photo_jpeg IS NOT NULL",
        (event_id,order_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Foto não encontrada.")
    return Response(content=row["photo_jpeg"], media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
    })
