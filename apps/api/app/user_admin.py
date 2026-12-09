"""Cadastro web de contas locais, restrito ao administrador autenticado."""

from typing import Annotated, Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .security import Database, Username, cookie_name, digest, enabled, hasher


class PrivateValidationRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def private_handler(request):
            try:
                return await handler(request)
            except RequestValidationError:
                raise HTTPException(422, "Confira os dados do cadastro.") from None

        return private_handler


router = APIRouter(prefix="/api/v1/auth/users", tags=["Usuários"], route_class=PrivateValidationRoute)


def require_admin(request: Request) -> str:
    if not enabled():
        raise HTTPException(404, "Rota indisponível.")
    account = getattr(request.state, "account", None)
    token = request.cookies.get(cookie_name, "")
    if not account or "id" not in account or len(token) != 43:
        raise HTTPException(401, "Entre novamente para continuar.")
    if account["role"] != "admin":
        raise HTTPException(403, "Apenas administradores podem gerenciar usuários.")
    return digest(token)


AdminSession = Annotated[str, Depends(require_admin)]


class NewUser(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: Username
    password: Annotated[SecretStr, Field(min_length=14, max_length=256)]
    role: Literal["admin", "viewer"]


@router.get("")
def list_users(
    session_hash: AdminSession,
    db: Database,
    after: Annotated[int, Query(ge=0, le=2**63 - 1)] = 0,
):
    # Revalida a sessão na mesma consulta que lê os dados de cadastro.
    rows = db.execute(
        """SELECT target.id, target.username, target.role, target.active
           FROM noc.operator_account target
           WHERE target.id > %s AND EXISTS (
               SELECT 1 FROM noc.operator_session session
               JOIN noc.operator_account actor ON actor.id = session.account_id
               WHERE session.token_hash = %s AND session.expires_at > now()
                 AND actor.active AND actor.role = 'admin'
           )
           ORDER BY target.id LIMIT 51""",
        (after, session_hash),
    ).fetchall()
    return {"users": rows[:50], "next": rows[49]["id"] if len(rows) > 50 else None}


@router.post("", status_code=201)
def create_user(data: NewUser, request: Request, session_hash: AdminSession, db: Database):
    try:
        row = db.execute(
            "SELECT noc.create_web_account(%s, %s, %s, %s, %s) AS account_id",
            (session_hash, data.username, hasher.hash(data.password.get_secret_value()),
             data.role, request.state.request_id),
        ).fetchone()
    except psycopg.errors.InsufficientPrivilege:
        raise HTTPException(403, "A sessão não pertence a um administrador ativo.") from None
    except psycopg.errors.UndefinedFunction:
        raise HTTPException(503, "Atualize o esquema para habilitar o cadastro de usuários.") from None
    if row["account_id"] is None:
        raise HTTPException(409, "Esse nome de usuário já está em uso.")
    return {"id": row["account_id"], "username": data.username, "role": data.role, "active": True}
