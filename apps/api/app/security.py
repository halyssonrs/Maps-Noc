import hashlib
import os
import re
import secrets
import time
from typing import Annotated
from uuid import uuid4

import psycopg
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints
from starlette.concurrency import run_in_threadpool

from .db import connect_database, database


router = APIRouter(prefix="/api/v1/auth", tags=["Autenticação"])
cookie_name = "__Host-soul_session"
session_hours = 8
hasher = PasswordHasher(time_cost=3, memory_cost=65536, parallelism=2)
Username = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9._-]{2,63}$")]
dummy_hash = hasher.hash(secrets.token_hex(32))
Database = Annotated[psycopg.Connection, Depends(database, scope="function")]


def enabled():
    return os.getenv("SOUL_AUTH_REQUIRED") == "true"


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def audit(db, actor, action, outcome, request_id):
    db.execute(
        "INSERT INTO noc.audit_event (actor_id, action, outcome, request_id) VALUES (%s, %s, %s, %s)",
        (actor, action, str(outcome), request_id),
    )


def audit_operation(db, actor, action, outcome, request_id, entity_type=None, entity_id=None, details=None):
    """Audita uma operação de inventário com o registro e o contexto da decisão."""
    db.execute(
        """INSERT INTO noc.audit_event
               (actor_id, action, outcome, request_id, entity_type, entity_id, details)
           VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb)""",
        (actor, action, str(outcome), request_id, entity_type, entity_id, Jsonb(details)),
    )


class Login(BaseModel):
    username: Username
    password: Annotated[str, Field(min_length=1, max_length=256)]


def throttle(db, username, address):
    period = int(time.time()) // 300
    db.execute("DELETE FROM noc.login_attempt WHERE period < %s", (period - 1,))
    allowed = True
    # Lock buckets in the same order for every request.
    for bucket, limit in ((f"ip:{address}", 15), (f"user:{username}", 8), ("global", 150)):
        row = db.execute(
            """INSERT INTO noc.login_attempt (bucket, period) VALUES (%s, %s)
               ON CONFLICT (period, bucket) DO UPDATE SET attempts = noc.login_attempt.attempts + 1
               RETURNING attempts""", (digest(bucket), period),
        ).fetchone()
        allowed = allowed and row["attempts"] <= limit
    return allowed


@router.post("/login")
def login(data: Login, request: Request, response: Response):
    if not enabled():
        raise HTTPException(404)
    request_id = request.state.request_id
    address = request.headers.get("X-Soul-Client", "")[:64] or (request.client.host if request.client else "local")
    try:
        with connect_database() as db:
            allowed = throttle(db, data.username, address)
            account = db.execute(
                "SELECT id, password_hash, role, active FROM noc.operator_account WHERE username = %s",
                (data.username,),
            ).fetchone()
        if not allowed:
            with connect_database() as db:
                audit(db, None, "login", 429, request_id)
            raise HTTPException(429, "Muitas tentativas. Aguarde alguns minutos.")
        try:
            hasher.verify(account["password_hash"] if account else dummy_hash, data.password)
        except VerifyMismatchError:
            account = None
        with connect_database() as db:
            if account and account["active"]:
                # Coordinate session creation with the account management command.
                db.execute("SELECT pg_advisory_xact_lock_shared(821006)")
                current = db.execute("SELECT * FROM noc.operator_account WHERE id = %s", (account["id"],)).fetchone()
                if not current["active"] or current["password_hash"] != account["password_hash"]:
                    account = None
                else:
                    account = current
            if account and account["active"]:
                token = secrets.token_urlsafe(32)
                db.execute("DELETE FROM noc.operator_session WHERE expires_at <= now()")
                prior = request.cookies.get(cookie_name)
                if prior:
                    db.execute("DELETE FROM noc.operator_session WHERE token_hash = %s", (digest(prior),))
                db.execute(
                    "INSERT INTO noc.operator_session VALUES (%s, %s, now() + interval '8 hours')",
                    (digest(token), account["id"]),
                )
                audit(db, account["id"], "login", 200, request_id)
            else:
                token = None
                audit(db, None, "login", 401, request_id)
    except (psycopg.Error, OSError):
        raise HTTPException(503, "Autenticação indisponível.") from None
    if not token:
        raise HTTPException(401, "Credenciais inválidas.")
    response.set_cookie(cookie_name, token, max_age=session_hours * 3600, secure=True, httponly=True, samesite="strict")
    return {"username": data.username, "role": account["role"]}


@router.get("/session")
def session(request: Request):
    return request.state.account


@router.post("/logout", status_code=204)
def logout(request: Request, db: Database):
    if not enabled():
        raise HTTPException(404)
    db.execute("DELETE FROM noc.operator_session WHERE token_hash = %s",
               (digest(request.cookies[cookie_name]),))
    audit(db, request.state.account["id"], "logout", 204, request.state.request_id)
    response = Response(status_code=204)
    response.delete_cookie(cookie_name, secure=True, httponly=True, samesite="strict")
    return response


@router.get("/audit")
def audit_log(db: Database, before: Annotated[int, Query(gt=0)] = 2**63 - 1):
    rows = db.execute(
        """SELECT e.id, e.happened_at, a.username, e.action, e.outcome, e.request_id,
               e.entity_type, e.entity_id, e.details
           FROM noc.audit_event e LEFT JOIN noc.operator_account a ON a.id = e.actor_id
           WHERE e.id < %s ORDER BY e.id DESC LIMIT 101""", (min(before, 2**63 - 1),),
    ).fetchall()
    return {"events": rows[:100], "next": rows[99]["id"] if len(rows) > 100 else None}


def category(path):
    for name in ("inventory", "ports", "monitoring", "radius", "correlation", "noc", "optical-sandbox", "netbox", "integrations", "auth"):
        root = "/api/v1/" + name
        if path == root or path.startswith(root + "/"):
            return name
    return "api"


def can_access(role, method, path):
    if (method, path) in {("GET", "/api/v1/auth/session"), ("POST", "/api/v1/auth/logout"),
                         ("GET", "/api/v1/auth/overview")}:
        return True
    if role == "admin":
        return True
    if role == "viewer":
        return False
    section = category(path)
    if section == "noc" and method == "GET" and (path.startswith("/api/v1/noc/incidents/") or
            path in ("/api/v1/noc/service-health", "/api/v1/noc/maintenance")):
        return True
    if section == "ports":
        return (method=="GET" and bool(re.fullmatch(r"/api/v1/ports/[1-9][0-9]*/detail",path))) or (
            method=="PATCH" and bool(re.fullmatch(r"/api/v1/ports/[1-9][0-9]*/optical",path)))
    if section == "integrations":
        return method == "GET" or (method == "POST" and path.endswith("/test"))
    if section in ("inventory", "radius", "correlation", "optical-sandbox", "netbox"):
        return True
    return section == "monitoring" and method == "GET" and path != "/api/v1/monitoring/config"


def session_account(db, token):
    return db.execute(
            """SELECT a.id, a.username, a.role
               FROM noc.operator_session s JOIN noc.operator_account a ON a.id = s.account_id
               WHERE s.token_hash = %s AND s.expires_at > now() AND a.active""", (digest(token),),
        ).fetchone()


def authorize(token, method, path, request_id):
    with connect_database() as db:
        account = session_account(db, token)
        if not account:
            return None, 401
        allowed = can_access(account["role"], method, path)
        if path not in ("/api/v1/auth/session", "/api/v1/auth/overview", "/api/v1/monitoring/status"):
            audit(db, account["id"], f"{method} {category(path)}", "started" if allowed else 403, request_id)
        return account, 200 if allowed else 403


def audit_result(actor, action, outcome, request_id):
    with connect_database() as db:
        audit(db, actor, action, outcome, request_id)


async def access_control(request, call_next):
    path = request.url.path
    if not path.startswith("/api/v1/"):
        return await call_next(request)
    request_id = uuid4()
    request.state.request_id = request_id
    method = request.method
    account = None
    action = f"{method} {category(path)}"
    try:
        if not enabled():
            if path.startswith("/api/v1/auth/") and path != "/api/v1/auth/session":
                response = JSONResponse({"detail": "Rota indisponível."}, 404)
            else:
                request.state.account = {"username": "local", "role": "admin"}
                response = await call_next(request)
        elif method not in ("GET", "HEAD", "OPTIONS") and request.headers.get("origin", "") != os.getenv("SOUL_PUBLIC_ORIGIN", "unconfigured"):
            response = JSONResponse({"detail": "Origem da solicitação inválida."}, 403)
        elif (method, path) in {("POST", "/api/v1/auth/login"), ("GET", "/api/v1/health")}:
            response = await call_next(request)
        else:
            token = request.cookies.get(cookie_name, "")
            if not token or len(token) != 43:
                account, status = None, 401
            else:
                account, status = await run_in_threadpool(authorize, token, method, path, request_id)
            if status == 200:
                request.state.account = account
                response = await call_next(request)
                if path not in ("/api/v1/auth/session", "/api/v1/auth/logout", "/api/v1/auth/overview", "/api/v1/monitoring/status"):
                    route = request.scope.get("route")
                    name = getattr(route, "name", None) or action
                    try:
                        await run_in_threadpool(audit_result, account["id"], name, response.status_code, request_id)
                    except (psycopg.Error, OSError):
                        # The initial audit event has already been committed.
                        request.state.audit_error = True
            else:
                detail = "Sua sessão expirou. Entre novamente." if status == 401 else "Seu perfil não permite esta operação."
                response = JSONResponse({"detail": detail}, status)
    except (psycopg.Error, OSError):
        response = JSONResponse({"detail": "Serviço indisponível."}, 503)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Request-ID"] = str(request_id)
    return response
