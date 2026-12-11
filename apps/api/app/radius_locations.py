"""Optional, read-only installation coordinates from the authorized Accounting source.

The source owner exposes a dedicated view or HTTPS endpoint. The adapter never
updates those systems or stores their coordinates in the incident history.
"""
import json
import os
from contextlib import closing
from math import isfinite
from time import monotonic
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

import psycopg

from .radius_sources import NoRedirect, secret


def valid_point(lon, lat):
    try:
        if isinstance(lon, bool) or isinstance(lat, bool):
            return None
        lon, lat = float(lon), float(lat)
        if isfinite(lon) and isfinite(lat) and -180 <= lon <= 180 and -90 <= lat <= 90 and (lon, lat) != (0, 0):
            return lon, lat
    except (TypeError, ValueError, OverflowError):
        pass
    return None


def postgres_locations(users):
    with psycopg.connect(secret("postgres_dsn"), connect_timeout=5,
                         options="-c default_transaction_read_only=on -c statement_timeout=6000") as db:
        return db.execute("SELECT username, longitude, latitude FROM pppoe_locations WHERE username = ANY(%s)",
                          (sorted(users),)).fetchall()


def mysql_locations(users):
    import pymysql
    options = json.loads(secret("mysql.json"))
    users = sorted(users)
    records = []
    with closing(pymysql.connect(**options, connect_timeout=5, read_timeout=7)) as db, db.cursor() as cursor:
        cursor.execute("START TRANSACTION READ ONLY")
        for offset in range(0, len(users), 1000):
            batch = users[offset:offset + 1000]
            marks = ", ".join(["%s"] * len(batch))
            cursor.execute(f"SELECT username, longitude, latitude FROM pppoe_locations WHERE BINARY username IN ({marks})", batch)
            records.extend(cursor.fetchall())
    return records


def rest_locations(users):
    config = json.loads(secret("rest.json"))
    endpoint = urlsplit(config["locations_url"])
    base = urlsplit(config["url"])
    if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username is not None
            or endpoint.password is not None or endpoint.query or endpoint.fragment
            or (endpoint.hostname, endpoint.port or 443) != (base.hostname, base.port or 443)
            or base.scheme != "https"):
        raise ValueError("Endpoint de coordenadas deve ter a mesma origem HTTPS autorizada.")
    headers = {"Accept": "application/json"}
    if config.get("token"):
        headers["Authorization"] = "Bearer " + config["token"]
    fields = config.get("location_fields", {})
    records = []
    deadline = monotonic() + 12
    # Exact-user query only: do not fetch unrelated customers. Implement a
    # read-only bulk endpoint with repeated username parameters (max 100/page).
    users = sorted(users)
    for offset in range(0, len(users), 100):
        if monotonic() > deadline:
            raise TimeoutError("Consulta de coordenadas excedeu o prazo.")
        batch = users[offset:offset + 100]
        request = Request(config["locations_url"] + "?" + urlencode({"username": batch}, doseq=True), headers=headers)
        with build_opener(NoRedirect()).open(request, timeout=7) as response:
            payload = response.read(1_000_001)
        if len(payload) > 1_000_000:
            raise ValueError("Resposta excede o limite.")
        rows = json.loads(payload)
        if isinstance(rows, dict):
            rows = rows[config.get("locations_collection", "locations")]
        if not isinstance(rows, list) or len(rows) > len(batch):
            raise ValueError("Resposta de coordenadas inválida.")
        for row in rows:
            record = tuple(row[fields.get(key, key)] for key in ("username", "longitude", "latitude"))
            if record[0] not in batch:
                raise ValueError("A fonte não aplicou o filtro.")
            records.append(record)
    return records


SOURCES = {"postgres": postgres_locations, "mysql": mysql_locations, "rest": rest_locations}


def lookup(users):
    """Return only valid, unambiguous locations for requested exact logins."""
    if not users:
        return {}, "ok"
    try:
        rows = SOURCES[os.getenv("SOUL_RADIUS_SOURCE", "disabled")](users)
        result, conflicts = {}, set()
        for username, lon, lat in rows:
            if username not in users:
                raise ValueError("A fonte não aplicou o filtro.")
            point = valid_point(lon, lat)
            if point is None or username in result and result[username] != point:
                conflicts.add(username)
            elif username not in conflicts:
                result[username] = point
        return {user: point for user, point in result.items() if user not in conflicts}, "ok"
    except Exception:
        # No source exceptions, secrets, logins, or raw points in incident output.
        return {}, "unavailable"
