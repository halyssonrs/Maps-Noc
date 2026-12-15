import hashlib
import os
import re
import secrets
import time
from typing import Annotated
from urllib.parse import quote, urlencode
from uuid import uuid4

import psycopg
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints
from starlette.concurrency import run_in_threadpool

from . import mfa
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


Password = Annotated[str, Field(min_length=1, max_length=256)]
Otp = Annotated[str, Field(min_length=1, max_length=24)]


class Login(BaseModel):
    username: Username
    password: Password
    otp: Otp | None = None


class MfaSetup(BaseModel):
    password: Password


class MfaConfirm(MfaSetup):
    setup_token: Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{43}$")]
    otp: Annotated[str, StringConstraints(pattern=r"^[0-9]{6}$")]


def throttle(db, username, address, *, purpose="login"):
    period = int(time.time()) // 300
    db.execute("DELETE FROM noc.login_attempt WHERE period < %s", (period - 1,))
    allowed = True
    # Lock buckets in the same order for every request.
    for bucket, limit in ((f"ip:{address}", 15), (f"user:{username}", 8), ("global", 150)):
        row = db.execute(
            """INSERT INTO noc.login_attempt (bucket, period) VALUES (%s, %s)
               ON CONFLICT (period, bucket) DO UPDATE SET attempts = noc.login_attempt.attempts + 1
               RETURNING attempts""", (digest(bucket if purpose == "login" else f"{purpose}:{bucket}"), period),
        ).fetchone()
        allowed = allowed and row["attempts"] <= limit
    return allowed


def client_address(request):
    return request.headers.get("X-Soul-Client", "")[:64] or (request.client.host if request.client else "local")


def issue_session(db, request, account_id, *, factor_verified=False):
    token = secrets.token_urlsafe(32)
    db.execute("DELETE FROM noc.operator_session WHERE expires_at <= now()")
    prior = request.cookies.get(cookie_name)
    if prior:
        db.execute("DELETE FROM noc.operator_session WHERE token_hash = %s", (digest(prior),))
    db.execute(
        """INSERT INTO noc.operator_session (token_hash, account_id, expires_at, mfa_verified_at)
           VALUES (%s, %s, now() + interval '8 hours', CASE WHEN %s THEN now() END)""",
        (digest(token), account_id, factor_verified),
    )
    return token


def set_session_cookie(response, token):
    response.set_cookie(cookie_name, token, max_age=session_hours * 3600, secure=True, httponly=True, samesite="strict")


@router.post("/login")
def login(data: Login, request: Request, response: Response):
    if not enabled():
        raise HTTPException(404)
    request_id = request.state.request_id
    address = client_address(request)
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
                if not current or not current["active"] or current["password_hash"] != account["password_hash"]:
                    account = None
                else:
                    account = current
            token = None
            detail = "Credenciais inválidas."
            status = 401
            if account and account["active"]:
                mfa.lock_factor(db, account["id"])
                has_factor = mfa.enrolled(db, account["id"])
                if has_factor and not mfa.verify_factor(db, account["id"], data.otp):
                    detail = {"code": "mfa_required", "message": "Informe um código válido do autenticador ou de recuperação."}
                elif not has_factor and account["role"] == "admin" and mfa.required():
                    status = 403
                    detail = {"code": "mfa_enrollment_required", "message": "2FA não cadastrado. Solicite a configuração pelo responsável da instalação."}
                else:
                    token = issue_session(db, request, account["id"], factor_verified=has_factor)
                    status = 200
            audit(db, account["id"] if account and account["active"] else None, "login", status, request_id)
    except (psycopg.Error, OSError):
        raise HTTPException(503, "Autenticação indisponível.") from None
    if not token:
        raise HTTPException(status, detail)
    set_session_cookie(response, token)
    return {"username": data.username, "role": account["role"]}


def check_enrollment_password(request, password):
    actor = request.state.account
    with connect_database() as db:
        allowed = throttle(db, actor["username"], client_address(request), purpose="mfa-enrollment")
    if not allowed:
        raise HTTPException(429, "Muitas tentativas. Aguarde alguns minutos.")
    with connect_database() as db:
        account = db.execute(
            "SELECT password_hash FROM noc.operator_account WHERE id = %s AND active AND role = 'admin'",
            (actor["id"],),
        ).fetchone()
    try:
        hasher.verify(account["password_hash"] if account else dummy_hash, password)
    except VerifyMismatchError:
        account = None
    if not account:
        raise HTTPException(401, "Senha inválida.")
    return account["password_hash"]


def lock_enrollment_session(db, request, expected_password_hash):
    account_id = request.state.account["id"]
    db.execute("SELECT pg_advisory_xact_lock_shared(821006)")
    mfa.lock_factor(db, account_id)
    session_hash = digest(request.cookies.get(cookie_name, ""))
    row = db.execute(
        """SELECT a.password_hash FROM noc.operator_session s
           JOIN noc.operator_account a ON a.id = s.account_id
           WHERE s.token_hash = %s AND a.id = %s AND s.expires_at > now() AND a.active AND a.role = 'admin'
           FOR UPDATE OF s""",
        (session_hash, account_id),
    ).fetchone()
    if not row or row["password_hash"] != expected_password_hash:
        raise HTTPException(401, "Entre novamente para configurar o 2FA.")
    if mfa.enrolled(db, account_id):
        raise HTTPException(409, "O 2FA já está configurado para esta conta.")
    if mfa.required():
        raise HTTPException(403, "O cadastro de 2FA deve ser concluído antes de ativar a obrigatoriedade.")
    return account_id, session_hash


@router.get("/mfa/status")
def mfa_status(request: Request, db: Database):
    return {
        "available": mfa.available(),
        "enrolled": mfa.enrolled(db, request.state.account["id"]),
        "required": mfa.required(),
    }


@router.post("/mfa/setup")
def mfa_setup(data: MfaSetup, request: Request, db: Database):
    password_hash = check_enrollment_password(request, data.password)
    account_id, session_hash = lock_enrollment_session(db, request, password_hash)
    secret = mfa.generate_secret()
    setup_token = secrets.token_urlsafe(32)
    db.execute(
        """INSERT INTO noc.operator_mfa_pending (account_id, encrypted_secret, setup_hash, session_hash, expires_at)
           VALUES (%s, %s, %s, %s, now() + interval '10 minutes')
           ON CONFLICT (account_id) DO UPDATE SET encrypted_secret = EXCLUDED.encrypted_secret,
             setup_hash = EXCLUDED.setup_hash, session_hash = EXCLUDED.session_hash, expires_at = EXCLUDED.expires_at""",
        (account_id, mfa.encrypt_secret(secret), digest(setup_token), session_hash),
    )
    issuer = "Maps NOC"
    label = f"{quote(issuer, safe='')}:{quote(request.state.account['username'], safe='')}"
    query = urlencode({"secret": secret, "issuer": issuer, "algorithm": "SHA1", "digits": 6, "period": 30})
    return {"secret": secret, "setup_token": setup_token, "otpauth_uri": f"otpauth://totp/{label}?{query}"}


@router.post("/mfa/confirm")
def mfa_confirm(data: MfaConfirm, request: Request, response: Response, db: Database):
    password_hash = check_enrollment_password(request, data.password)
    account_id, session_hash = lock_enrollment_session(db, request, password_hash)
    pending = db.execute(
        """SELECT encrypted_secret FROM noc.operator_mfa_pending
           WHERE account_id = %s AND session_hash = %s AND setup_hash = %s AND expires_at > now()""",
        (account_id, session_hash, digest(data.setup_token)),
    ).fetchone()
    if not pending:
        raise HTTPException(409, "Configuração expirada. Gere uma nova chave.")
    step = mfa.current_step(mfa.decrypt_secret(pending["encrypted_secret"]), data.otp)
    if step is None:
        raise HTTPException(401, "Código do autenticador inválido.")
    codes = mfa.install_factor(db, account_id, pending["encrypted_secret"], step, replace=False)
    token = issue_session(db, request, account_id, factor_verified=True)
    audit(db, account_id, "mfa_enrolled", 200, request.state.request_id)
    set_session_cookie(response, token)
    return {"recovery_codes": codes}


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
    if section == "noc" and method in ("GET", "POST") and (path == "/api/v1/noc/work-orders" or path.startswith("/api/v1/noc/work-orders/")):
        return True
    if section == "noc" and method == "GET" and path == "/api/v1/noc/reports/management":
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
               WHERE s.token_hash = %s AND s.expires_at > now() AND a.active
                 AND (s.mfa_verified_at IS NOT NULL OR (NOT (%s AND a.role = 'admin')
                     AND NOT EXISTS (SELECT 1 FROM noc.operator_mfa m WHERE m.account_id = a.id)))""",
            (digest(token), mfa.required()),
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
