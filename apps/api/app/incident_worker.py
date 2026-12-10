"""Run independently of NOC browsers. Never send notifications from demo data."""
import logging
import os
from time import sleep, time

import httpx
import psycopg

from .db import connect_database
from .incident_store import persist
from .incident_telegram import Telegram, deliver_once
from .noc_snapshot import collect_details


logger = logging.getLogger("soul.incidents")


def run_once(mode, config, client, connection=connect_database):
    data, paths, readings, alarms = collect_details(connection)
    now = int(time())
    with connection() as db:
        persist(db, data, paths, readings, alarms, mode=mode, now=now,
                destination=config.key if config else None)
    if config and mode == "live" and data["localization"]["mode"] == "live":
        # Deliver a bounded batch; unavailable inputs do not mutate incident state.
        for _ in range(4):
            if not deliver_once(connection, client, config, int(time())):
                break


def main():
    logging.basicConfig(level=logging.INFO)
    # HTTP URL contains the bot token. Do not enable transport-level logging.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    mode = os.getenv("SOUL_INCIDENTS_MODE", "live")
    if mode not in ("live", "demo"):
        raise SystemExit("SOUL_INCIDENTS_MODE deve ser live ou demo.")
    try:
        config = Telegram.from_env() if mode == "live" else None
        interval = max(15, min(300, int(os.getenv("SOUL_INCIDENTS_INTERVAL_SECONDS", "30"))))
    except (OSError, ValueError, KeyError):
        raise SystemExit("Configuração inválida para o coletor de incidentes/Telegram.") from None
    with httpx.Client(timeout=8, follow_redirects=False, trust_env=False) as client:
        while True:
            try:
                run_once(mode, config, client)
            except (psycopg.Error, OSError, ValueError) as error:
                logger.warning("Coleta de incidentes indisponível (%s).", type(error).__name__)
            sleep(interval)


if __name__ == "__main__":
    main()
