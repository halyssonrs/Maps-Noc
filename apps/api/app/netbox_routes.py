"""Rotas da integração NetBox: consulta, prévia e aplicação controlada.

Toda operação no NetBox é GET. A única escrita ocorre no inventário local, e
após confirmação da prévia; a rota de sincronização periódica só consulta
o último resultado do worker opt-in.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi import status as http_status
from pydantic import BaseModel, Field, PositiveInt, StringConstraints, field_validator
from psycopg import Connection
from psycopg import errors as psycopg_errors

from .db import database
from .netbox_client import NetBoxAuthError, NetBoxClient, NetBoxError, NetBoxNotFoundError
from .netbox_service import check_remote_preview, create_preview, get_netbox_client, site_overview
from .netbox_review import STATES
from .netbox_periodic import status as periodic_status
from .netbox_reset import reset_sites, plan_reset, apply_reset
from .netbox_sync import (
    OBJECT_ACTIONS,
    OBJECT_TYPES,
    PREVIEW_TYPES,
    apply_preview,
    get_preview,
    json_value,
    list_objects,
    list_previews,
)

router = APIRouter(prefix="/api/v1/netbox", tags=["Integração NetBox"])
Database = Annotated[Connection, Depends(database, scope="function")]
NetBox = Annotated[NetBoxClient, Depends(get_netbox_client)]
Token = Annotated[str, StringConstraints(strip_whitespace=True, min_length=32, max_length=128)]


class PreviewRequest(BaseModel):
    site_ids: list[int] = Field(default_factory=list, max_length=2000)
    include_racks: bool = True
    include_device_types: bool = True
    include_ips: bool = True
    include_prefixes: bool = True
    include_vlans: bool = True
    include_connections: bool = True

    @field_validator("site_ids")
    @classmethod
    def positive_site_ids(cls, value: list[int]) -> list[int]:
        cleaned = sorted({int(site) for site in value if int(site) > 0})
        if len(cleaned) > 2000:
            raise ValueError("Máximo de 2000 POPs por análise.")
        return cleaned


class ApplyRequest(BaseModel):
    token: Token


def _netbox_error(error: NetBoxError) -> HTTPException:
    if isinstance(error, NetBoxAuthError):
        return HTTPException(http_status.HTTP_401_UNAUTHORIZED,
                            "Token do NetBox inválido ou sem permissão de leitura.")
    if isinstance(error, NetBoxNotFoundError):
        return HTTPException(http_status.HTTP_502_BAD_GATEWAY,
                            "Base NetBox não encontrada. Verifique NETBOX_URL.")
    return HTTPException(http_status.HTTP_502_BAD_GATEWAY, str(error))


@router.get("/status")
def status(client: NetBox) -> dict[str, Any]:
    """Estado da fonte. Falhas vão com 200 para o painel exibir o motivo."""
    try:
        info = client.status()
    except NetBoxError as error:
        return {
            "configured": True,
            "reachable": False,
            "read_only": True,
            "tls_verified": True,
            "host": client.host,
            "version": None,
            "error": str(error),
        }
    return {
        "configured": True,
        "reachable": True,
        "read_only": True,
        "tls_verified": True,
        "host": client.host,
        "version": info.get("netbox_version"),
        "error": None,
    }


class ResetRequest(BaseModel):
    site_ids: list[PositiveInt] = Field(min_length=1,max_length=20)


class ResetApplyRequest(ResetRequest):
    token: Token
    confirmation: str = Field(min_length=6,max_length=6)


def require_reset_admin(request: Request):
    account = getattr(request.state,"account",{})
    if account.get("role")!="admin":
        raise HTTPException(403,"Apenas administradores podem limpar uma importação.")
    return account.get("id")


@router.get("/reset/sites")
def reset_site_list(request:Request,db:Database):
    require_reset_admin(request)
    return {"items":reset_sites(db)}


@router.post("/reset/preview")
def reset_preview(body:ResetRequest,request:Request,db:Database):
    require_reset_admin(request)
    try:
        return plan_reset(db,body.site_ids)
    except RuntimeError as error:
        raise HTTPException(409,str(error)) from None


@router.post("/reset/apply")
def reset_apply(body:ResetApplyRequest,request:Request,db:Database):
    actor=require_reset_admin(request)
    if body.confirmation!="LIMPAR":
        raise HTTPException(422,"Confirme digitando LIMPAR.")
    try:
        with db.transaction():
            return apply_reset(db,body.site_ids,body.token,actor,request.state.request_id)
    except RuntimeError as error:
        raise HTTPException(409,str(error)) from None
    except psycopg_errors.DatabaseError:
        raise HTTPException(409,"A limpeza não foi aplicada. Confira os vínculos e gere nova prévia.") from None


@router.get("/periodic")
def periodic(db: Database) -> dict[str, Any]:
    """Read the persistent checkpoint; never trigger the collector from HTTP."""
    return periodic_status(db)


@router.get("/sites")
def sites(client: NetBox) -> dict[str, Any]:
    try:
        return {"items": site_overview(client)}
    except NetBoxError as error:
        raise _netbox_error(error) from None


@router.post("/preview", status_code=http_status.HTTP_201_CREATED)
def create_preview_endpoint(body: PreviewRequest, client: NetBox, db: Database) -> dict[str, Any]:
    try:
        with db.transaction():
            return create_preview(
                db,
                client,
                site_ids=body.site_ids,
                include_racks=body.include_racks,
                include_device_types=body.include_device_types,
                include_ips=body.include_ips,
                include_prefixes=body.include_prefixes,
                include_vlans=body.include_vlans,
                include_connections=body.include_connections,
            )
    except NetBoxError as error:
        raise _netbox_error(error) from None
    except psycopg_errors.DatabaseError:
        raise HTTPException(http_status.HTTP_503_SERVICE_UNAVAILABLE,
                            "Falha ao salvar a prévia no banco local.") from None


@router.get("/previews")
def previews(db: Database, limit: Annotated[int, Query(ge=1, le=100)] = 20) -> dict[str, Any]:
    return {"items": list_previews(db, limit)}


@router.get("/previews/{preview_id}")
def preview_detail(
    preview_id: int,
    db: Database,
    object_type: str | None = None,
    action: str | None = None,
    review_state: str | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    if object_type and object_type not in PREVIEW_TYPES:
        raise HTTPException(422, "Tipo de objeto inválido.")
    if action and action not in OBJECT_ACTIONS:
        raise HTTPException(422, "Ação inválida.")
    if review_state and review_state not in STATES:
        raise HTTPException(422, "Estado de comparação inválido.")
    row = get_preview(db, preview_id)
    if row is None:
        raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Prévia não encontrada.")
    items = json_value(row["plan"])
    if not isinstance(items, list):
        items = []
    needle = (q or "").strip().lower()
    filtered = []
    for item in items:
        if object_type and item.get("object_type") != object_type:
            continue
        if action and item.get("action") != action:
            continue
        if review_state and (item.get("review") or {}).get("state") != review_state:
            continue
        if needle:
            haystack = f"{item.get('title', '')} {item.get('detail', '')} {item.get('object_type', '')}".lower()
            if needle not in haystack:
                continue
        filtered.append(item)
    return {
        "id": int(row["id"]),
        "token": row["token"],
        "parameters": json_value(row["parameters"]) or {},
        "counts": json_value(row["counts"]) or {},
        "review": (json_value(row["parameters"]) or {}).get("review"),
        "link_count": sum(bool(item.get("adopt_link")) for item in items),
        "created_at": row["created_at"],
        "applied_at": row["applied_at"],
        "total": len(filtered),
        "items": filtered[offset:offset + limit],
    }


@router.post("/previews/{preview_id}/apply")
def apply_preview_endpoint(preview_id: int, body: ApplyRequest, db: Database, client: NetBox) -> dict[str, Any]:
    try:
        with db.transaction():
            result = apply_preview(db, preview_id, body.token,
                                   remote_recheck=lambda parameters: check_remote_preview(client, parameters))
    except NetBoxError as error:
        raise _netbox_error(error) from None
    except LookupError:
        raise HTTPException(http_status.HTTP_404_NOT_FOUND, "Prévia não encontrada.") from None
    except PermissionError:
        raise HTTPException(http_status.HTTP_400_BAD_REQUEST,
                            "Token de confirmação não corresponde à prévia.") from None
    except RuntimeError as error:
        raise HTTPException(http_status.HTTP_409_CONFLICT, str(error)) from None
    except (psycopg_errors.LockNotAvailable, psycopg_errors.DeadlockDetected):
        raise HTTPException(http_status.HTTP_409_CONFLICT,
                            "O inventário está sendo modificado. Gere uma nova prévia e tente novamente.") from None
    except psycopg_errors.UniqueViolation:
        raise HTTPException(http_status.HTTP_409_CONFLICT,
                            "O registro já existe no inventário local. Atualize a prévia e tente novamente.") from None
    except psycopg_errors.CheckViolation:
        raise HTTPException(422,
                            "Os dados da importação violam uma regra do inventário.") from None
    except psycopg_errors.IntegrityError:
        raise HTTPException(http_status.HTTP_409_CONFLICT,
                            "A importação conflita com o inventário local.") from None
    except psycopg_errors.DatabaseError:
        raise HTTPException(http_status.HTTP_503_SERVICE_UNAVAILABLE,
                            "Falha ao aplicar a prévia no banco local.") from None
    return {"preview_id": int(preview_id), **result}


@router.get("/objects")
def objects(
    db: Database,
    object_type: str | None = None,
    action: str | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    if object_type and object_type not in OBJECT_TYPES:
        raise HTTPException(422, "Tipo de objeto inválido.")
    if action and action not in OBJECT_ACTIONS:
        raise HTTPException(422, "Ação inválida.")
    return list_objects(db, object_type, action, limit, offset)