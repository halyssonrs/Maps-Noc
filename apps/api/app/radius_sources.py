"""Read-only Accounting sources. Each source must be scoped to PPPoE subscribers."""
import json
import os
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import monotonic
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

import psycopg


FIELDS = ("id", "username", "nas", "started", "stopped", "updated", "seconds")
COLUMNS = "acctuniqueid, username, nasipaddress, acctstarttime, acctstoptime, acctupdatetime, acctsessiontime"


def secret(name):
    return (Path(os.getenv("SOUL_RADIUS_SECRET_DIR", "/run/soul-radius")) / name).read_text(encoding="utf-8-sig").strip()


def select_sessions(query, size, cutoff, *, mysql_dialect=False):
    filters = ["acctstarttime IS NOT NULL"]
    params = []
    if query.username:
        filters.append("username = BINARY %s" if mysql_dialect else "username = %s")
        params.append(query.username)
    if query.active:
        filters.extend(["acctstoptime IS NULL", "COALESCE(acctupdatetime, acctstarttime) >= %s"])
        params.append(cutoff)
    statement = (f"SELECT {COLUMNS} FROM radacct WHERE " + " AND ".join(filters)
                 + " ORDER BY acctstarttime DESC, acctuniqueid DESC LIMIT %s OFFSET %s")
    return statement, (*params, size, query.offset)


def postgres(query, size, cutoff):
    statement, params = select_sessions(query, size, cutoff)
    with psycopg.connect(secret("postgres_dsn"), connect_timeout=5,
                         options="-c default_transaction_read_only=on -c statement_timeout=6000 -c timezone=UTC") as db:
        with db.cursor() as cursor:
            cursor.execute(statement, params)
            return [dict(zip(FIELDS, row, strict=True)) for row in cursor.fetchall()]


def mysql(query, size, cutoff):
    import pymysql
    options = json.loads(secret("mysql.json"))
    statement, params = select_sessions(query, size, cutoff.replace(tzinfo=None), mysql_dialect=True)
    with closing(pymysql.connect(**options, connect_timeout=5, read_timeout=7)) as db, db.cursor() as cursor:
        cursor.execute("SET time_zone = '+00:00'")
        cursor.execute("START TRANSACTION READ ONLY")
        cursor.execute(statement, params)
        return [dict(zip(FIELDS, row, strict=True)) for row in cursor.fetchall()]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def rest(query, size, cutoff):
    return rest_page(json.loads(secret("rest.json")), query, size, cutoff)


def rest_origin(url):
    endpoint = urlsplit(url)
    if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username is not None
            or endpoint.password is not None or endpoint.query or endpoint.fragment):
        raise ValueError("Endpoint HTTPS inválido")
    return endpoint.hostname, endpoint.port or 443


def rest_page(config, query, size, cutoff):
    rest_origin(config["url"])
    params = {"limit": size, "offset": query.offset}
    if query.username:
        params["username"] = query.username
    if query.active:
        params.update(active="true", updated_since=cutoff.isoformat())
    headers = {"Accept": "application/json"}
    if config.get("token"):
        headers["Authorization"] = "Bearer " + config["token"]
    request = Request(config["url"] + "?" + urlencode(params), headers=headers)
    with build_opener(NoRedirect()).open(request, timeout=7) as response:
        payload = response.read(2_000_001)
    if len(payload) > 2_000_000:
        raise ValueError("Resposta excede o limite")
    rows = json.loads(payload)
    if isinstance(rows, dict):
        rows = rows[config.get("collection", "sessions")]
    if not isinstance(rows, list) or len(rows) > size:
        raise ValueError("Página inválida")
    fields = config.get("fields", {})
    return [{field: row[fields.get(field, field)] for field in FIELDS} for row in rows]


DEMO_START = datetime.now(UTC).replace(microsecond=0)


def demo(query, size, cutoff):
    now = datetime.now(UTC)
    rows = []
    for number, subscriber, begin, end, updated in [
        (1, 1, -180, None, None), (2, 2, -600, None, -240),
        (3, 1, -1800, -600, -600), (4, 3, -2700, -400, -400),
    ]:
        start = DEMO_START + timedelta(minutes=begin)
        stop = DEMO_START + timedelta(minutes=end) if end is not None else None
        last = DEMO_START + timedelta(minutes=updated) if updated is not None else now
        username = f"demo{subscriber:02}@example.test"
        if query.username and query.username != username or query.active and (stop or last < cutoff):
            continue
        rows.append(dict(zip(FIELDS, (str(number), username, f"NAS-DEMO-{subscriber:02}", start, stop, last,
                                      int(((stop or last) - start).total_seconds())), strict=True)))
    return rows[query.offset:query.offset + size]


SOURCES = {"demo": demo, "postgres": postgres, "mysql": mysql, "rest": rest}


def summary_statement(usernames, *, mysql_dialect=False):
    # Prioritize any open record. An old unclosed record is ambiguous and cannot confirm offline.
    predicate = "username = ANY(%s)"
    partition = "username"
    params = (list(usernames),)
    if mysql_dialect:
        predicate = "BINARY username IN (" + ", ".join(["%s"] * len(usernames)) + ")"
        partition = "BINARY username"
        params = tuple(usernames)
    query = f"""SELECT {COLUMNS} FROM (
        SELECT {COLUMNS}, row_number() OVER (
            PARTITION BY {partition}
            ORDER BY (acctstoptime IS NULL) DESC,
                     COALESCE(acctstoptime, acctupdatetime, acctstarttime) DESC, acctuniqueid DESC
        ) AS position
        FROM radacct WHERE acctstarttime IS NOT NULL AND {predicate}
    ) AS ranked WHERE position = 1"""
    return query, params


def postgres_summary(usernames):
    query, params = summary_statement(usernames)
    with psycopg.connect(secret("postgres_dsn"), connect_timeout=5,
                         options="-c default_transaction_read_only=on -c statement_timeout=6000 -c timezone=UTC") as db:
        return [dict(zip(FIELDS, row, strict=True)) for row in db.execute(query, params).fetchall()]


def mysql_summary(usernames):
    import pymysql
    options = json.loads(secret("mysql.json"))
    users = list(usernames)
    rows = []
    with closing(pymysql.connect(**options, connect_timeout=5, read_timeout=7)) as db, db.cursor() as cursor:
        cursor.execute("SET time_zone = '+00:00'")
        cursor.execute("START TRANSACTION READ ONLY")
        for offset in range(0, len(users), 2000):
            cursor.execute(*summary_statement(users[offset:offset + 2000], mysql_dialect=True))
            rows.extend(dict(zip(FIELDS, row, strict=True)) for row in cursor.fetchall())
    return rows


def rest_summary(usernames):
    from types import SimpleNamespace
    config = json.loads(secret("rest.json"))
    # The optional endpoint supplies exactly one prioritized row per username.
    if rest_origin(config["url"]) != rest_origin(config["summary_url"]):
        raise ValueError("Endpoint resumido deve ter a mesma origem HTTPS autorizada.")
    summary = {**config, "url": config["summary_url"]}
    results = {}
    seen = set()
    deadline = monotonic() + 12
    for offset in range(0, 50_001, 1000):
        if monotonic() > deadline:
            raise TimeoutError("Consulta resumida excedeu o tempo limite")
        rows = rest_page(summary, SimpleNamespace(offset=offset, username=None, active=False), 1000, None)
        for row in rows:
            if row["username"] in seen:
                raise ValueError("Resposta resumida contém duplicidade")
            seen.add(row["username"])
            if row["username"] in usernames:
                results[row["username"]] = row
        if len(rows) < 1000 or len(results) == len(usernames):
            return list(results.values())
    raise ValueError("Resposta resumida excedeu o limite")


def demo_summary(usernames):
    from types import SimpleNamespace
    query = SimpleNamespace(offset=0, username=None, active=False)
    rows = demo(query, 100, None)
    results = {}
    for row in rows:
        if row["username"] in usernames:
            results.setdefault(row["username"], row)
    return list(results.values())


SUMMARIES = {"demo": demo_summary, "postgres": postgres_summary, "mysql": mysql_summary, "rest": rest_summary}
