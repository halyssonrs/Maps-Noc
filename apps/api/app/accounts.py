"""Account management runs with the database administrator role, outside the web API."""
import argparse
from getpass import getpass
from uuid import uuid4

import psycopg
from pydantic import TypeAdapter, ValidationError

from . import mfa
from .db import connect_database
from .security import Username, audit, hasher


ADMIN_ACCOUNT_LIMIT = 3
ADMIN_CAPACITY_CONSTRAINTS = {"operator_account_admin_capacity", "operator_account_admin_slot_key"}


def admin_capacity_error(error):
    return isinstance(error, (psycopg.errors.CheckViolation, psycopg.errors.UniqueViolation)) and (
        error.diag.constraint_name in ADMIN_CAPACITY_CONSTRAINTS
    )


def manage(db, username, action, role=None, password_hash=None):
    db.execute("SELECT pg_advisory_xact_lock(821006)")
    account = db.execute("SELECT * FROM noc.operator_account WHERE username = %s FOR UPDATE", (username,)).fetchone()
    if action == "create":
        if account:
            raise ValueError("A conta já existe.")
        account = db.execute(
            "INSERT INTO noc.operator_account (username, password_hash, role) VALUES (%s, %s, %s) RETURNING id",
            (username, password_hash, role),
        ).fetchone()
    elif not account:
        raise ValueError("Conta inexistente.")
    else:
        if account["active"] and account["role"] == "admin" and (
            action == "disable" or (action == "role" and role != "admin")
        ):
            other_admin = db.execute(
                "SELECT 1 FROM noc.operator_account WHERE active AND role = 'admin' AND id <> %s", (account["id"],),
            ).fetchone()
            if not other_admin:
                raise ValueError("Mantenha pelo menos um administrador ativo.")
        if action == "password":
            db.execute("UPDATE noc.operator_account SET password_hash = %s WHERE id = %s", (password_hash, account["id"]))
        elif action == "role":
            db.execute("UPDATE noc.operator_account SET role = %s WHERE id = %s", (role, account["id"]))
        else:
            db.execute("UPDATE noc.operator_account SET active = %s WHERE id = %s", (action == "enable", account["id"]))
        db.execute("DELETE FROM noc.operator_session WHERE account_id = %s", (account["id"],))
    audit(db, None, f"account_{action}", f"account_id={account['id']}", uuid4())


def enrollment_status(db):
    rows = db.execute(
        """SELECT a.username, m.encrypted_secret FROM noc.operator_account a
           LEFT JOIN noc.operator_mfa m ON m.account_id = a.id
           WHERE a.role = 'admin' AND a.active ORDER BY a.username"""
    ).fetchall()
    if not rows:
        raise ValueError("Nenhum administrador ativo.")
    key_ready = mfa.available()
    for row in rows:
        state = "pendente"
        if row["encrypted_secret"]:
            try:
                mfa.decrypt_secret(row["encrypted_secret"])
                state = "pronto"
            except OSError:
                state = "chave incompatível"
        print(f"{row['username']}: {state}")
        key_ready = key_ready and state == "pronto"
    if not key_ready:
        raise ValueError("Não habilite a exigência de 2FA até todos os administradores ativos estarem prontos.")


def enrollment_apply(db, username, encrypted_secret, step):
    db.execute("SELECT pg_advisory_xact_lock(821006)")
    account = db.execute(
        "SELECT id FROM noc.operator_account WHERE username = %s AND role = 'admin' AND active",
        (username,),
    ).fetchone()
    if not account:
        raise ValueError("Administrador ativo não encontrado.")
    account_id = account["id"]
    mfa.lock_factor(db, account_id)
    codes = mfa.install_factor(db, account_id, encrypted_secret, step, replace=True)
    audit(db, None, "account_mfa_enroll", f"account_id={account_id}", uuid4())
    return codes


def enroll_at_console(username):
    # Refuse redirection to log files or the compose logs. The seed and recovery codes are secrets.
    import sys

    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Use um terminal administrativo interativo, sem redirecionar a saída.")
    with connect_database() as db:
        if not db.execute(
            "SELECT 1 FROM noc.operator_account WHERE username = %s AND role = 'admin' AND active",
            (username,),
        ).fetchone():
            raise ValueError("Administrador ativo não encontrado.")
    if input(f"Digite {username} para cadastrar ou substituir o 2FA dessa conta: ") != username:
        raise ValueError("Operação cancelada.")
    secret = mfa.generate_secret()
    encrypted_secret = mfa.encrypt_secret(secret)
    print("Cadastre a chave manualmente no autenticador (TOTP, SHA1, seis dígitos, intervalo de 30 segundos).")
    print(f"Chave de 2FA: {secret}")
    otp = getpass("Código gerado: ")
    step = mfa.current_step(secret, otp)
    if step is None:
        raise ValueError("Código inválido; nenhum cadastro foi modificado.")
    with connect_database() as db:
        codes = enrollment_apply(db, username, encrypted_secret, step)
    print("Códigos de recuperação (uso único). Guarde-os em local seguro:")
    for code in codes:
        print(code)


def main():
    parser = argparse.ArgumentParser(description="Gerencia contas locais do SOUL Maps NOC.")
    subs = parser.add_subparsers(dest="action", required=True)
    subs.add_parser("mfa-status")
    for action in ("create", "password", "role", "enable", "disable", "mfa-enroll"):
        sub = subs.add_parser(action)
        sub.add_argument("username")
        if action in ("create", "role"):
            sub.add_argument("role", choices=("admin", "operator", "viewer"))
    args = parser.parse_args()
    if args.action == "mfa-status":
        try:
            with connect_database() as db:
                enrollment_status(db)
        except (OSError, ValueError) as error:
            parser.error(str(error))
        return
    try:
        username = TypeAdapter(Username).validate_python(args.username)
    except ValidationError:
        parser.error("Use 3 a 64 caracteres minúsculos, números, ponto, hífen ou sublinhado.")
    if args.action == "mfa-enroll":
        try:
            enroll_at_console(username)
        except (OSError, ValueError) as error:
            parser.error(str(error))
        return
    password_hash = None
    if args.action in ("create", "password"):
        password = getpass("Senha (14 a 256 caracteres): ")
        if not 14 <= len(password) <= 256 or password != getpass("Confirme a senha: "):
            parser.error("Confira o comprimento e a confirmação da senha.")
        password_hash = hasher.hash(password)
    try:
        with connect_database() as db:
            manage(db, username, args.action, getattr(args, "role", None), password_hash)
    except ValueError as error:
        parser.error(str(error))
    except psycopg.Error as error:
        if admin_capacity_error(error):
            parser.error("Limite de três contas de administrador atingido.")
        raise
    print("Conta atualizada.")


if __name__ == "__main__":
    main()
