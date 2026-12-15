"""Write only verified, bounded live PON-state intervals from the local cache."""
from psycopg.types.json import Jsonb

from .monitoring import BINDINGS, all_rules, checkpoint
from .port_states import SYNC_MAX_AGE, cache_keys, compute_port_states

DAY = 86400
RETENTION_DAYS = 90
# Lock serializes accrual and the cursor; do not serialize remote collection.
CAPTURE_LOCK = 840053
SOURCE_LIMIT = 20000

INPUT = """SELECT * FROM jsonb_to_recordset(%s::jsonb) AS x(
    port_id bigint, olt_id bigint, site_id bigint, identity text,
    observed_at bigint, sample_at bigint, valid_until bigint, online boolean)"""

ACCRUE = f"""
WITH current_state AS ({INPUT}),
valid_interval AS (
    SELECT c.port_id,c.olt_id,c.site_id,c.online,l.observed_at AS start_at,c.sample_at AS end_at
    FROM current_state c JOIN noc.pon_availability_last l USING (port_id)
    WHERE (c.olt_id,c.site_id,c.identity,c.online)=(l.olt_id,l.site_id,l.identity,l.online)
      AND c.observed_at>l.observed_at AND c.observed_at<=l.valid_until
      AND c.sample_at>l.observed_at
), split AS (
    SELECT d.utc_day,v.port_id,v.olt_id,v.site_id,v.online,
           least(v.end_at,(d.utc_day+1)*86400)-greatest(v.start_at,d.utc_day*86400) AS seconds
    FROM valid_interval v CROSS JOIN LATERAL
         generate_series(v.start_at/86400,(v.end_at-1)/86400) d(utc_day)
)
INSERT INTO noc.pon_availability_daily (utc_day,port_id,olt_id,site_id,online_seconds,offline_seconds)
SELECT utc_day,port_id,olt_id,site_id,
       CASE WHEN online THEN seconds ELSE 0 END, CASE WHEN online THEN 0 ELSE seconds END
FROM split WHERE seconds>0
ON CONFLICT (utc_day,port_id,olt_id,site_id) DO UPDATE
SET online_seconds=noc.pon_availability_daily.online_seconds+excluded.online_seconds,
    offline_seconds=noc.pon_availability_daily.offline_seconds+excluded.offline_seconds
"""

ADVANCE = f"""
INSERT INTO noc.pon_availability_last
(port_id,olt_id,site_id,identity,observed_at,sample_at,valid_until,online)
{INPUT}
WHERE true
ON CONFLICT (port_id) DO UPDATE
SET olt_id=excluded.olt_id,site_id=excluded.site_id,identity=excluded.identity,
    observed_at=excluded.observed_at,sample_at=excluded.sample_at,
    valid_until=excluded.valid_until,online=excluded.online
WHERE noc.pon_availability_last.observed_at<excluded.observed_at
  AND (noc.pon_availability_last.sample_at<excluded.sample_at
       OR (noc.pon_availability_last.olt_id,noc.pon_availability_last.site_id,
           noc.pon_availability_last.identity,noc.pon_availability_last.online)
       IS DISTINCT FROM (excluded.olt_id,excluded.site_id,excluded.identity,excluded.online))
"""


def persist_observations(db, observations, now, *, interrupted=False):
    """Record one collector frame. Unsupported, absent or stale ports break continuity."""
    if not db.execute("SELECT pg_try_advisory_xact_lock(%s) AS acquired", (CAPTURE_LOCK,)).fetchone()["acquired"]:
        return
    if interrupted:
        db.execute("DELETE FROM noc.pon_availability_last WHERE observed_at<%s", (now,))
    updates = Jsonb(observations)
    db.execute(ACCRUE, (updates,))
    db.execute(ADVANCE, (updates,))
    db.execute(
        """DELETE FROM noc.pon_availability_last
           WHERE observed_at<%s AND NOT (port_id=ANY(%s))""",
        (now, [row["port_id"] for row in observations]),
    )
    db.execute(
        """WITH expired AS (
               SELECT ctid FROM noc.pon_availability_daily WHERE utc_day<%s ORDER BY utc_day LIMIT 10000
           ) DELETE FROM noc.pon_availability_daily d USING expired e WHERE d.ctid=e.ctid""",
        (now // DAY - RETENTION_DAYS + 1,),
    )


def capture_live(db, now, *, interrupted=False):
    sync = checkpoint(db)
    if sync["mode"] != "live" or sync["failure"] or sync["last_success"] != now:
        return
    ports = db.execute(
        """SELECT p.id,p.asset_id,p.kind,p.label,p.editor_fiber_id,p.zabbix_item_key,
                  p.zabbix_metric_role,p.zabbix_max_age_seconds,
                  a.kind AS asset_kind,a.vendor,a.site_id
           FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
           JOIN noc.site s ON s.id=a.site_id AND s.deleted_at IS NULL
           WHERE p.kind='pon' AND a.kind='olt' AND a.deleted_at IS NULL AND p.editor_fiber_id IS NULL
           ORDER BY p.id LIMIT %s""",
        (SOURCE_LIMIT + 1,),
    ).fetchall()
    if len(ports) > SOURCE_LIMIT:
        # Fail closed rather than arbitrarily sampling only part of the inventory.
        persist_observations(db, [], now)
        return
    ids = sorted({p["asset_id"] for p in ports})
    hosts = db.execute(
        f"""SELECT b.asset_id,h.* FROM ({BINDINGS}) b JOIN noc.zabbix_host h ON h.id=b.host_id
            WHERE b.asset_id=ANY(%s) AND h.id NOT LIKE 'demo:%%'""",
        (ids,),
    ).fetchall() if ids else []
    rules = [rule for rule in all_rules(db) if rule["metric"] == "pon_state"]
    keys, patterns = cache_keys(ports, rules)
    items = db.execute(
        """SELECT host_id,key,active,supported,sample_at,value FROM noc.zabbix_item
           WHERE host_id=ANY(%s) AND (key=ANY(%s) OR key LIKE ANY(%s))""",
        ([h["id"] for h in hosts], keys, patterns),
    ).fetchall() if hosts and (keys or patterns) else []
    matches = compute_port_states(ports, hosts, items, rules, sync, now, include_identity=True)["ports"]
    inventory = {p["id"]: p for p in ports}
    rows = []
    for match in matches:
        if not 0 <= match["sample_at"] <= now:
            continue
        port = inventory[match["port_id"]]
        rows.append(dict(
            port_id=port["id"], olt_id=port["asset_id"], site_id=port["site_id"], identity=match["identity"],
            observed_at=now, sample_at=match["sample_at"], online=match["state"] == "online",
            valid_until=now + min(SYNC_MAX_AGE, match["valid_for_seconds"]),
        ))
    persist_observations(db, rows, now, interrupted=interrupted)
