"""Read-only activation checks for an existing Maps NOC VPN pilot."""

import argparse
import hashlib
import os
import time
from datetime import datetime, timezone

import psycopg

from .db import connect_database
from .integrations_check import CheckError, check_zabbix, require_https
from .operations import SCHEMA_REQUIRED, schema_status
from .zabbix_client import ZabbixClient, ZabbixError, endpoint_for, group_ids_from_env


def network_check():
    require_https("ZABBIX_URL")
    # apiinfo.version is unauthenticated: this sentinel is never transmitted.
    client = ZabbixClient(os.environ["ZABBIX_URL"], "unused-network-check",
                         os.getenv("ZABBIX_CA_FILE") or None)
    version = client.call("apiinfo.version")
    if not isinstance(version, str) or not all(x.isascii() and x.isdigit() for x in version.split(".")):
        raise CheckError("A resposta não contém uma versão reconhecida do Zabbix.")
    parts = version.split(".")
    if len(parts) < 2 or tuple(map(int, parts[:2])) < (6, 0):
        raise CheckError("Use Zabbix 6.0 ou posterior.")
    return f"Rede/API HTTPS OK: Zabbix {version}. Nenhum token enviado."


def check_schema(db):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    if not schema_status(db)["ready"]:
        raise CheckError(f"Atualize a instalação e aplique as migrações até {SCHEMA_REQUIRED} com backup verificado.")


def status(db, *, since=0, now=None):
    check_schema(db)
    now = int(time.time()) if now is None else now
    group_ids = group_ids_from_env(required=True)
    endpoint = endpoint_for(os.getenv("ZABBIX_URL", ""))
    prefix = "live:" + hashlib.sha256(endpoint.encode()).hexdigest()[:16] + ":"
    sync = db.execute("SELECT mode, last_success, last_attempt, failure FROM noc.zabbix_sync").fetchone()
    if (not sync or sync["mode"] != "live" or sync["failure"] or
            sync["last_success"] is None or sync["last_attempt"] is None or
            not since <= sync["last_attempt"] <= sync["last_success"] <= now or
            now - sync["last_success"] > 180):
        raise CheckError("Coleta real recente ainda não confirmada. Veja o estado e os logs do coletor.")
    groups = {row["id"] for row in db.execute("SELECT id FROM noc.zabbix_group").fetchall()}
    if groups != {prefix + group for group in group_ids}:
        raise CheckError("O cache não corresponde ao servidor e aos grupos piloto configurados.")
    counts = db.execute(
        """SELECT (SELECT count(*) FROM noc.zabbix_host WHERE monitored) AS hosts,
                  (SELECT count(*) FROM noc.zabbix_item i
                   JOIN noc.zabbix_host h ON h.id = i.host_id
                   WHERE h.monitored AND i.active AND i.supported) AS items,
                  (SELECT count(*) FROM noc.zabbix_item i
                   JOIN noc.zabbix_host h ON h.id = i.host_id
                   WHERE h.monitored AND i.active AND i.supported AND i.value IS NOT NULL
                   AND i.sample_at BETWEEN %s AND %s) AS recent,
                  (SELECT count(*) FROM noc.zabbix_problem) AS problems""",
        (now - 180, now),
    ).fetchone()
    if not counts["hosts"] or not counts["items"]:
        raise CheckError("Coleta sem host monitorado ou item ativo suportado; confira a fonte.")
    timestamp = datetime.fromtimestamp(sync["last_success"], tz=timezone.utc).isoformat()
    return (f"Coleta live OK em {timestamp}: {counts['hosts']} hosts monitorados, "
            f"{counts['items']} itens ativos/suportados, {counts['recent']} amostras numéricas nos últimos 180 s, "
            f"{counts['problems']} registros de problemas. Vínculos e métricas devem ser conferidos no painel.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("network", "check", "status"))
    parser.add_argument("--since", type=int, default=0)
    args = parser.parse_args()
    try:
        if args.action == "network":
            print(network_check())
        elif args.action == "check":
            with connect_database() as db:
                check_schema(db)
            print(check_zabbix(require_enabled_item=True))
        else:
            with connect_database() as db:
                print(status(db, since=args.since))
    except (CheckError, ZabbixError) as error:
        parser.exit(1, f"{error}\n")
    except (ValueError, OSError, psycopg.Error, TypeError, KeyError):
        parser.exit(1, "Verificação indisponível. Confira URL, CA, arquivos de segredo e banco local.\n")


if __name__ == "__main__":
    main()
