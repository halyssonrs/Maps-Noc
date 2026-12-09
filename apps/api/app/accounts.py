"""Account management runs with the database administrator role, outside the web API."""
import argparse
from getpass import getpass
from uuid import uuid4

import psycopg
from pydantic import TypeAdapter, ValidationError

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


def main():
    parser = argparse.ArgumentParser(description="Gerencia contas locais do SOUL Maps NOC.")
    subs = parser.add_subparsers(dest="action", required=True)
    for action in ("create", "password", "role", "enable", "disable"):
        sub = subs.add_parser(action)
        sub.add_argument("username")
        if action in ("create", "role"):
            sub.add_argument("role", choices=("admin", "operator", "viewer"))
    args = parser.parse_args()
    try:
        username = TypeAdapter(Username).validate_python(args.username)
    except ValidationError:
        parser.error("Use 3 a 64 caracteres minúsculos, números, ponto, hífen ou sublinhado.")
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
