"""Run with python -m app.zabbix_worker."""

import hashlib
import logging
import os
import time

import psycopg

from .db import connect_database
from .preventive_optics import capture_preventive
from .pon_availability import capture_live
from .zabbix_client import ZabbixClient, ZabbixError, group_ids_from_env
from .zabbix_demo import demo_snapshot, initialize_demo
from .zabbix_sync import collect, save_snapshot


logger = logging.getLogger("soul.zabbix")


def namespace(snapshot, endpoint):
    prefix = "live:" + hashlib.sha256(endpoint.encode()).hexdigest()[:16] + ":"
    for group in snapshot.groups:
        group["id"] = prefix + group["id"]
    for host in snapshot.hosts:
        host["id"] = prefix + host["id"]
        host["group_ids"] = [prefix + group for group in host["group_ids"]]
    for record in [*snapshot.items, *snapshot.problems]:
        record["id"] = prefix + record["id"]
        record["host_id"] = prefix + record["host_id"]
    return snapshot


def sync_once(mode, connection=connect_database, clock=time.time):
    started = int(clock())
    try:
        if mode == "demo":
            snapshot = demo_snapshot(started)
        else:
            scoped = os.getenv("SOUL_ZABBIX_REQUIRE_GROUPS") == "true"
            groups = group_ids_from_env(required=scoped)
            client = ZabbixClient.from_env()
            snapshot = namespace(collect(client, started, groups, require_scope=scoped), client.endpoint)
        with connection() as db:
            observed_at = int(clock())
            previous = save_snapshot(db, snapshot, mode, started, observed_at)
            if mode == "demo":
                initialize_demo(db)
            # A new history schema or maintenance error must never prevent the
            # normal monitoring snapshot from being stored.
            try:
                with db.transaction():
                    db.execute("SET LOCAL statement_timeout='8s'")
                    capture_preventive(db, mode, int(clock()))
            except psycopg.Error:
                logger.warning("Histórico preventivo indisponível; coleta principal preservada.")
            if mode == "live" and previous is not None:
                try:
                    with db.transaction():
                        db.execute("SET LOCAL statement_timeout='8s'")
                        capture_live(db, observed_at, interrupted=previous["mode"] != "live" or bool(previous["failure"]))
                except psycopg.Error:
                    logger.warning("Histórico de disponibilidade indisponível; coleta principal preservada.")
        logger.info("Coleta Zabbix concluída (%s).", mode)
    except (ZabbixError, OSError, ValueError, psycopg.Error) as error:
        message = str(error) if isinstance(error, ZabbixError) else "Falha na configuração ou no armazenamento da coleta Zabbix."
        with connection() as db:
            db.execute("UPDATE noc.zabbix_sync SET last_attempt = %s, failure = %s WHERE last_attempt IS NULL OR last_attempt <= %s",
                       (started, message, started))
        logger.warning("%s", message)


def run(mode, interval):
    next_due = 0.0
    while True:
        try:
            with connect_database() as db:
                claimed = db.execute(
                    "UPDATE noc.zabbix_sync SET refresh_requested = false WHERE refresh_requested RETURNING singleton"
                ).fetchone()
            if claimed or time.monotonic() >= next_due:
                sync_once(mode)
                next_due = time.monotonic() + interval
        except (OSError, psycopg.Error):
            logger.warning("Banco do coletor Zabbix indisponível. Nova tentativa em instantes.")
        time.sleep(5)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    configured_mode = os.getenv("SOUL_ZABBIX_MODE", "live")
    if configured_mode not in ("demo", "live"):
        raise SystemExit("SOUL_ZABBIX_MODE deve ser demo ou live.")
    run(configured_mode, max(15, int(os.getenv("ZABBIX_INTERVAL_SECONDS", "60"))))
