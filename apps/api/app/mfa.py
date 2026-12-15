"""Authenticator factors, encrypted at rest and consumed transactionally."""
from base64 import b32decode, b32encode
from hashlib import sha1, sha256
import hmac
import os
from pathlib import Path
import re
import secrets
import struct
import time

from cryptography.fernet import Fernet, InvalidToken


def required():
    return os.getenv("SOUL_MFA_ADMIN_REQUIRED") == "true"


def cipher():
    path = os.getenv("SOUL_MFA_KEY_FILE")
    if not path:
        raise OSError("Chave de 2FA não configurada.")
    try:
        with Path(path).open("rb") as stream:
            key = stream.read(128).strip()
        return Fernet(key)
    except (ValueError, TypeError):
        raise OSError("Chave de 2FA inválida.") from None


def available():
    try:
        cipher()
    except OSError:
        return False
    return True


def lock_factor(db, account_id):
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended('soul-mfa:' || %s::text, 0))", (account_id,))


def enrolled(db, account_id):
    return db.execute("SELECT 1 FROM noc.operator_mfa WHERE account_id = %s", (account_id,)).fetchone() is not None


def generate_secret():
    return b32encode(secrets.token_bytes(20)).decode("ascii")


def encrypt_secret(secret):
    return cipher().encrypt(secret.encode("ascii")).decode("ascii")


def decrypt_secret(encrypted):
    try:
        return cipher().decrypt(encrypted.encode("ascii")).decode("ascii")
    except (InvalidToken, UnicodeError):
        raise OSError("Credencial de 2FA não pode ser lida.") from None


def totp_code(secret, step):
    key = b32decode(secret)
    payload = hmac.new(key, struct.pack(">Q", step), sha1).digest()
    offset = payload[-1] & 15
    number = (int.from_bytes(payload[offset:offset + 4], "big") & 0x7FFFFFFF) % 1_000_000
    return f"{number:06d}"


def current_step(secret, otp, last_step=-1, *, now=None):
    if not re.fullmatch(r"[0-9]{6}", otp):
        return None
    step = int(time.time() if now is None else now) // 30
    # Prefer the current time window; tolerate a single period of clock skew.
    for candidate in (step, step - 1, step + 1):
        if candidate >= 0 and candidate > last_step and hmac.compare_digest(totp_code(secret, candidate), otp):
            return candidate
    return None


def recovery_hash(code):
    return sha256(code.encode("ascii")).hexdigest()


def generate_recovery_codes():
    return [secrets.token_urlsafe(18) for _ in range(10)]


def install_factor(db, account_id, encrypted_secret, step, *, replace):
    """Replace a confirmed factor and revoke every prior session for this account."""
    if replace:
        db.execute("DELETE FROM noc.operator_mfa_recovery WHERE account_id = %s", (account_id,))
    query = "INSERT INTO noc.operator_mfa (account_id, encrypted_secret, last_step) VALUES (%s, %s, %s)"
    if replace:
        query += """ ON CONFLICT (account_id) DO UPDATE SET encrypted_secret = EXCLUDED.encrypted_secret,
                     last_step = EXCLUDED.last_step, enrolled_at = now()"""
    db.execute(query, (account_id, encrypted_secret, step))
    codes = generate_recovery_codes()
    with db.cursor() as cursor:
        cursor.executemany(
            "INSERT INTO noc.operator_mfa_recovery (account_id, code_hash) VALUES (%s, %s)",
            [(account_id, recovery_hash(code)) for code in codes],
        )
    db.execute("DELETE FROM noc.operator_mfa_pending WHERE account_id = %s", (account_id,))
    db.execute("DELETE FROM noc.operator_session WHERE account_id = %s", (account_id,))
    return codes


def verify_factor(db, account_id, otp, *, allow_recovery=True):
    """Consume a factor in the caller's transaction; false for invalid, absent or replayed."""
    if not otp:
        return False
    lock_factor(db, account_id)
    factor = db.execute(
        "SELECT encrypted_secret, last_step FROM noc.operator_mfa WHERE account_id = %s",
        (account_id,),
    ).fetchone()
    if not factor:
        return False
    if allow_recovery and re.fullmatch(r"[a-zA-Z0-9_-]{24}", otp):
        return db.execute(
            """DELETE FROM noc.operator_mfa_recovery WHERE account_id = %s AND code_hash = %s
               RETURNING account_id""",
            (account_id, recovery_hash(otp)),
        ).fetchone() is not None
    step = current_step(decrypt_secret(factor["encrypted_secret"]), otp, factor["last_step"])
    if step is None:
        return False
    db.execute("UPDATE noc.operator_mfa SET last_step = %s WHERE account_id = %s", (step, account_id))
    return True
