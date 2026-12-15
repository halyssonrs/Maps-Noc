"""Authenticated admin security dashboard and one-use sensitive-operation verification."""
from typing import Annotated
from uuid import UUID

from argon2.exceptions import VerificationError
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .db import connect_database
from .mfa import enrolled, lock_factor, verify_factor
from .security import Database, audit, client_address, enabled, hasher, throttle
from .user_admin import require_admin

router = APIRouter(prefix="/api/v1/auth/security", tags=["Segurança"])


class Reauthentication(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: Annotated[SecretStr, Field(min_length=1, max_length=256)]
    otp: Annotated[SecretStr, Field(min_length=1, max_length=128)] | None = None


def active_admin(db, request):
    token_hash = require_admin(request)
    # Serialize against account/password changes and session revocation.
    db.execute("SELECT pg_advisory_xact_lock_shared(821006)")
    lock_factor(db, request.state.account["id"])
    row = db.execute(
        """SELECT a.id, a.username, a.password_hash, s.public_id
           FROM noc.operator_session s JOIN noc.operator_account a ON a.id=s.account_id
           WHERE s.token_hash=%s AND s.expires_at>now() AND a.active AND a.role='admin' AND a.id=%s
           FOR UPDATE OF s""", (token_hash, request.state.account["id"]),
    ).fetchone()
    if not row:
        raise HTTPException(401, "Entre novamente para continuar.")
    return token_hash, row


def require_recent_reauth(db, request):
    """Consume approval within the destructive transaction, not in the browser."""
    if not enabled():
        return  # Explicit local development mode remains unchanged.
    token_hash, account = active_admin(db, request)
    if not db.execute(
        """UPDATE noc.operator_session SET reauthenticated_at=NULL
           WHERE token_hash=%s AND reauthenticated_at > clock_timestamp() - interval '2 minutes'
           RETURNING public_id""", (token_hash,),
    ).fetchone():
        raise HTTPException(403, detail={"code": "reauth_required",
                                         "message": "Confirme sua senha e segundo fator para continuar."})
    return account


@router.get("")
def overview(request: Request, db: Database, after: UUID | None = None):
    token_hash, _ = active_admin(db, request)
    rows = db.execute(
        """SELECT s.public_id AS id, a.username, a.role, s.created_at, s.expires_at,
                  s.token_hash=%s AS current
           FROM noc.operator_session s JOIN noc.operator_account a ON a.id=s.account_id
           WHERE s.expires_at>now() AND a.active AND (%s::uuid IS NULL OR s.public_id>%s::uuid)
           ORDER BY s.public_id LIMIT 101""", (token_hash, after, after),
    ).fetchall()
    events = db.execute(
        """SELECT e.id,e.happened_at,a.username,e.action,e.outcome
           FROM noc.audit_event e LEFT JOIN noc.operator_account a ON a.id=e.actor_id
           WHERE e.action IN ('login','logout','security_reauth','security_revoke_session')
              OR left(e.action,8)='account_' OR left(e.action,4)='mfa_'
              OR e.outcome IN ('401','403','429')
           ORDER BY e.id DESC LIMIT 50"""
    ).fetchall()
    return {"sessions": rows[:100], "next": rows[99]["id"] if len(rows) > 100 else None,
            "events": events}


@router.post("/reauth")
def reauthenticate(data: Reauthentication, request: Request, db: Database):
    actor = getattr(request.state, "account", {})
    require_admin(request)
    # Commit throttling separately even if validation fails or another request revokes the session.
    address = client_address(request)
    with connect_database() as rate_db:
        allowed = throttle(rate_db, actor["username"], address, purpose="security-reauth")
    token_hash, account = active_admin(db, request)
    db.execute("UPDATE noc.operator_session SET reauthenticated_at=NULL WHERE token_hash=%s", (token_hash,))
    if not allowed:
        audit(db, account["id"], "security_reauth", 429, request.state.request_id)
        return JSONResponse({"detail": "Muitas tentativas. Aguarde alguns minutos."}, 429)
    try:
        hasher.verify(account["password_hash"], data.password.get_secret_value())
        valid = True
    except VerificationError:
        valid = False
    if valid and enrolled(db, account["id"]):
        valid = verify_factor(db, account["id"], data.otp.get_secret_value() if data.otp else "", allow_recovery=True)
    if not valid:
        audit(db, account["id"], "security_reauth", 401, request.state.request_id)
        return JSONResponse({"detail": "Senha ou código de verificação inválido."}, 401)
    db.execute("UPDATE noc.operator_session SET reauthenticated_at=clock_timestamp() WHERE token_hash=%s", (token_hash,))
    audit(db, account["id"], "security_reauth", 200, request.state.request_id)
    return {"verified": True, "expires_in": 120}


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: UUID, request: Request, db: Database):
    account = require_recent_reauth(db, request)
    if account["public_id"] == session_id:
        raise HTTPException(422, "Use Sair para encerrar a sessão atual.")
    deleted = db.execute(
        """DELETE FROM noc.operator_session WHERE public_id=%s AND expires_at>now()
           RETURNING account_id""", (session_id,),
    ).fetchone()
    if not deleted:
        raise HTTPException(404, "Sessão inexistente ou já encerrada.")
    audit(db, account["id"], "security_revoke_session", 200, request.state.request_id)
    return JSONResponse({"revoked": True})
