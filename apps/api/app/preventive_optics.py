"""Sparse, bounded local ONU receive-power and availability history."""
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection
from psycopg.types.json import Jsonb

from .db import database
from .diagnostics import load_rules
from .monitoring import BINDINGS, checkpoint, consistent_read

router = APIRouter(prefix="/api/v1/monitoring/preventive", tags=["Prevenção FTTH"])
Database = Annotated[Connection, Depends(database, scope="function")]
Identifier = Annotated[int | None, Query(gt=0, le=2**63-1)]
RETENTION = 14 * 86400

# Require exact configured item identity, a monitored host and an unambiguous
# physical ONU input. Use only explicit availability rules with exact template
# names; neither failed polling nor absence of power is inferred as offline.
BINDING_SQL = r"""
WITH RECURSIVE host_bindings AS MATERIALIZED (
    SELECT b.asset_id, min(b.host_id) AS host_id
    FROM ({BINDINGS}) b JOIN noc.asset a ON a.id=b.asset_id
    WHERE a.kind IN ('ont','olt') AND a.deleted_at IS NULL
    GROUP BY b.asset_id HAVING count(*)=1
), transport AS MATERIALIZED (
    SELECT a.id AS asset_id, a.vendor, h.id AS host_id, h.templates
    FROM host_bindings b JOIN noc.zabbix_host h ON h.id=b.host_id AND h.monitored
    JOIN noc.asset a ON a.id=b.asset_id
    WHERE a.kind='ont' AND (h.id LIKE 'demo:%%') = (%(mode)s='demo')
), consented_scope AS MATERIALIZED (
    SELECT n.onu_asset_id, n.pon_port_id, min(c.cto_asset_id) AS cto_id,
           min(s.ont_port_id) AS port_id, n.serial, n.onu_id,
           min(c.zabbix_host_id) AS reviewed_host, p.label AS pon_label, p.asset_id AS olt_id
    FROM noc.service_correlation c
    JOIN noc.onu_registration n USING (onu_asset_id)
    JOIN noc.access_service s ON s.id=c.service_id AND s.active
    JOIN noc.port op ON op.id=s.ont_port_id AND op.asset_id=n.onu_asset_id
         AND op.kind='optical' AND op.direction='in'
    JOIN noc.port p ON p.id=n.pon_port_id AND p.kind='pon'
    JOIN noc.asset olt ON olt.id=p.asset_id AND olt.kind='olt' AND olt.deleted_at IS NULL
    JOIN noc.asset box ON box.id=c.cto_asset_id AND box.kind='cto' AND box.deleted_at IS NULL
    GROUP BY n.onu_asset_id,n.pon_port_id,n.serial,n.onu_id,p.label,p.asset_id
    HAVING count(DISTINCT c.cto_asset_id)=1 AND count(DISTINCT s.ont_port_id)=1
       AND count(DISTINCT c.zabbix_host_id)<=1
), exact_state AS MATERIALIZED (
    SELECT t.asset_id, min(m.item_key) AS key, min(m.online_value) AS online,
           min(m.offline_value) AS offline, min(m.max_age_seconds) AS max_age
    FROM transport t JOIN noc.zabbix_mapping m
      ON m.metric='availability' AND lower(m.vendor)=lower(t.vendor)
      AND lower(m.template) = ANY(ARRAY(SELECT lower(x) FROM unnest(t.templates) x))
      AND m.online_value ~ '^[+-]?[0-9]{1,9}(\.[0-9]{1,9})?$'
      AND m.offline_value ~ '^[+-]?[0-9]{1,9}(\.[0-9]{1,9})?$'
    GROUP BY t.asset_id HAVING count(*)=1
), via_candidates AS MATERIALIZED (
    SELECT sc.*, h.id AS host_id, COALESCE(p.min_rx_dbm,cfg.minimum_dbm) AS min_rx_dbm, cfg.max_age, cfg.metric, cfg.online, cfg.offline,
           replace(replace(cfg.key,'{pon}',sc.pon_label),'{onu_id}',sc.onu_id::text) AS key
    FROM consented_scope sc JOIN noc.asset a ON a.id=sc.onu_asset_id AND a.kind='ont' AND a.deleted_at IS NULL
    JOIN noc.port p ON p.id=sc.port_id
    JOIN host_bindings b ON b.asset_id=sc.olt_id AND b.host_id=sc.reviewed_host
    JOIN noc.zabbix_host h ON h.id=b.host_id AND h.monitored
    JOIN jsonb_to_recordset(%(via)s) AS cfg(
      onu text,key text,max_age integer,metric text,online text,offline text,minimum_dbm numeric) ON cfg.onu=a.code
    WHERE (h.id LIKE 'demo:%%') = (%(mode)s='demo')
      AND ((cfg.metric='rx' AND (p.zabbix_metric_role IS DISTINCT FROM 'rx_power' OR p.zabbix_item_key IS NULL))
           OR (cfg.metric='state' AND NOT EXISTS (SELECT FROM exact_state d WHERE d.asset_id=a.id)))
), via_scope AS MATERIALIZED (
    SELECT DISTINCT onu_asset_id,port_id,pon_port_id FROM via_candidates
), via_trace(onu_asset_id, pon_port_id, port_id, depth, visited, valid_path) AS (
    SELECT onu_asset_id,pon_port_id,port_id,0,ARRAY[port_id],true FROM via_scope
    UNION ALL
    SELECT x.onu_asset_id,x.pon_port_id,e.upstream_port_id,x.depth+1,x.visited || e.upstream_port_id,
           a.deleted_at IS NULL AND c.deleted_at IS NULL
             AND COALESCE(f.inventory_state,'free') NOT IN ('maintenance','reserved')
    FROM via_trace x
    JOIN noc.optical_edge e ON e.downstream_port_id=x.port_id
    JOIN noc.port p ON p.id=e.upstream_port_id
    JOIN noc.asset a ON a.id=p.asset_id
    LEFT JOIN noc.fiber f ON f.id=e.fiber_id
    LEFT JOIN noc.cable c ON c.id=f.cable_id
    WHERE x.depth<64 AND NOT e.upstream_port_id=ANY(x.visited) AND x.valid_path
      AND x.port_id<>x.pon_port_id
      AND NOT EXISTS (SELECT FROM noc.optical_edge other WHERE other.downstream_port_id=x.port_id AND other.id<>e.id)
), confirmed_via AS MATERIALIZED (
    SELECT c.onu_asset_id
    FROM via_scope c JOIN via_trace x ON x.onu_asset_id=c.onu_asset_id
    JOIN noc.port p ON p.id=x.port_id
    GROUP BY c.onu_asset_id,c.pon_port_id
    HAVING bool_and(x.valid_path)
      AND count(*) FILTER (WHERE x.port_id=c.pon_port_id)=1
      AND count(*) FILTER (WHERE p.kind='pon')=1
), specs AS MATERIALIZED (
    SELECT t.asset_id, p.id AS port_id, t.host_id, p.zabbix_item_key AS key,
           p.zabbix_max_age_seconds AS max_age, 'rx'::text AS metric,
           NULL::text AS online, NULL::text AS offline, p.min_rx_dbm
    FROM transport t JOIN noc.port p ON p.asset_id=t.asset_id
    WHERE p.kind='optical' AND p.direction='in' AND p.zabbix_metric_role='rx_power'
      AND p.zabbix_item_key IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM noc.port other WHERE other.asset_id=p.asset_id
          AND other.id<>p.id AND other.zabbix_metric_role='rx_power' AND other.zabbix_item_key=p.zabbix_item_key)
    UNION ALL
    SELECT c.onu_asset_id,c.port_id,c.host_id,c.key,c.max_age,c.metric,c.online,c.offline,c.min_rx_dbm
    FROM via_candidates c JOIN confirmed_via x USING (onu_asset_id)
    UNION ALL
    SELECT t.asset_id,p.id,t.host_id,m.key,m.max_age,'state',m.online,m.offline,NULL
    FROM transport t JOIN exact_state m ON m.asset_id=t.asset_id
    CROSS JOIN LATERAL (
       SELECT min(i.id) AS id FROM noc.port i
       WHERE i.asset_id=t.asset_id AND i.kind='optical' AND i.direction='in' HAVING count(*)=1
    ) p
), resolved AS MATERIALIZED (
    SELECT r.*, t.code, sc.pon_port_id, sc.cto_id, i.id AS item_id, i.active, i.supported,
           i.units, i.sample_at, i.value,
           md5(jsonb_build_array(r.host_id,i.id,i.key,r.online,r.offline,
                              sc.pon_port_id,sc.cto_id,sc.serial)::text) AS mapping_id
    FROM specs r JOIN noc.asset t ON t.id=r.asset_id
    JOIN LATERAL (
       SELECT it.* FROM noc.zabbix_item it
       WHERE it.host_id=r.host_id AND it.key=r.key
         AND NOT EXISTS (SELECT 1 FROM noc.zabbix_item o
                        WHERE o.host_id=r.host_id AND o.key=r.key AND o.id<>it.id)
    ) i ON true
    LEFT JOIN consented_scope sc ON sc.onu_asset_id=r.asset_id AND sc.port_id=r.port_id
), valid AS MATERIALIZED (
    SELECT resolved.*, CASE
      WHEN metric='rx' AND lower(btrim(units))='dbm' AND value::numeric BETWEEN -100 AND 40
           THEN value::double precision
      WHEN metric='state' AND btrim(units)='' AND online::numeric<>offline::numeric AND value::numeric=online::numeric THEN 1::double precision
      WHEN metric='state' AND btrim(units)='' AND online::numeric<>offline::numeric AND value::numeric=offline::numeric THEN 0::double precision
    END AS measurement
    FROM resolved
    WHERE active AND supported AND sample_at > 0
      AND sample_at BETWEEN %(now)s - max_age AND %(now)s
      AND value ~ '^[+-]?[0-9]{0,9}(\\.[0-9]{1,16})?([eE][+-]?[0-9]{1,2})?$'
)
""".replace("{BINDINGS}", BINDINGS)

CAPTURE_SQL = BINDING_SQL + """
INSERT INTO noc.preventive_sample (mode,asset_id,port_id,mapping_id,metric,bucket,sample_at,value)
SELECT %(mode)s, asset_id, port_id, mapping_id, metric,
       sample_at / CASE metric WHEN 'rx' THEN 3600 ELSE 900 END *
                   CASE metric WHEN 'rx' THEN 3600 ELSE 900 END,
       sample_at, measurement
FROM valid WHERE measurement IS NOT NULL
ON CONFLICT (mode,asset_id,port_id,metric,mapping_id,bucket)
DO UPDATE SET sample_at=excluded.sample_at,value=excluded.value
WHERE excluded.metric='state' AND noc.preventive_sample.sample_at < excluded.sample_at
"""


def via_rules(mode):
    rules, valid = load_rules(mode)
    if not valid:
        return Jsonb([])
    counts = {}
    for rule in rules.optical:
        counts[rule.onu] = counts.get(rule.onu, 0) + 1
    return Jsonb(
        [dict(onu=rule.onu,key=rule.key,max_age=rule.max_age,metric="rx",minimum_dbm=rule.minimum_dbm) for rule in rules.optical
         if counts[rule.onu]==1 and rule.via_olt and rule.key.count("{pon}")==1
         and rule.key.count("{onu_id}")==1] +
        [dict(onu=rule.onu,key=rule.key,max_age=rule.max_age,metric="state",
              online=str(rule.online_value),offline=str(rule.offline_value)) for rule in rules.onu_states]
    )


def capture_preventive(db, mode, now):
    if mode not in ("live", "demo"):
        return
    claimed = db.execute(
        """INSERT INTO noc.preventive_capture (mode,slot) VALUES (%s,%s)
           ON CONFLICT (mode) DO UPDATE SET slot=excluded.slot
           WHERE noc.preventive_capture.slot<excluded.slot RETURNING slot""",
        (mode,now//300),
    ).fetchone()
    if not claimed:
        return
    db.execute(CAPTURE_SQL, {"mode": mode, "now": now, "via": via_rules(mode)})
    db.execute(
        """WITH expired AS (
             SELECT ctid FROM noc.preventive_sample WHERE bucket<%s ORDER BY bucket LIMIT 10000
           ) DELETE FROM noc.preventive_sample t USING expired x WHERE t.ctid=x.ctid""",
        ((now-RETENTION)//3600*3600,),
    )


DAILY = BINDING_SQL + """
, daily_power AS (
 SELECT r.asset_id,r.port_id, r.code,r.pon_port_id,r.cto_id,
        h.sample_at / 86400 AS day, count(*) AS observations,
        percentile_cont(.5) WITHIN GROUP (ORDER BY h.value) AS measured,
        min(h.value) AS minimum, max(h.value) AS maximum,
        r.min_rx_dbm, max(v.sample_at) AS latest_at, max(v.measurement) AS latest_rx
 FROM resolved r JOIN noc.preventive_sample h ON h.mode=%(mode)s AND h.asset_id=r.asset_id
    AND h.port_id=r.port_id AND h.mapping_id=r.mapping_id AND h.metric=r.metric
 LEFT JOIN valid v ON v.item_id=r.item_id AND v.asset_id=r.asset_id AND v.port_id=r.port_id AND v.metric=r.metric
 WHERE r.metric='rx' AND h.sample_at BETWEEN %(start)s AND %(now)s
   AND (%(pon)s::bigint IS NULL OR r.pon_port_id=%(pon)s)
   AND (%(port)s::bigint IS NULL OR r.port_id=%(port)s)
 GROUP BY r.asset_id,r.port_id,r.code,r.pon_port_id,r.cto_id,r.min_rx_dbm,h.sample_at / 86400
), trend AS (
 SELECT asset_id,port_id,code,pon_port_id,cto_id,max(latest_at) AS latest_at,max(latest_rx) AS latest_rx,
     array_agg(jsonb_build_object('day',day,'count',observations,'median',measured,
                   'minimum',minimum,'maximum',maximum) ORDER BY day) AS power,
     array_agg(day ORDER BY day) FILTER (WHERE observations>=4) AS days,
     array_agg(measured ORDER BY day) FILTER (WHERE observations>=4) AS medians
 FROM daily_power GROUP BY asset_id,port_id,code,pon_port_id,cto_id
), assessed AS MATERIALIZED (
 SELECT *, COALESCE(%(fresh)s AND latest_rx IS NOT NULL AND cardinality(days)>=3
          AND days[cardinality(days)] >= %(now)s / 86400 - 1
          AND days[cardinality(days)-1]=days[cardinality(days)]-1
          AND medians[1]-medians[cardinality(days)-1]>=2
          AND medians[1]-medians[cardinality(days)]>=2
          AND medians[1]-latest_rx>=2, false) AS recurrent
 FROM trend
)
"""

PLOTS = BINDING_SQL + """
SELECT r.port_id, r.metric, h.sample_at, h.value, r.pon_port_id
FROM resolved r JOIN noc.preventive_sample h ON h.mode=%(mode)s AND h.asset_id=r.asset_id
 AND h.port_id=r.port_id AND h.mapping_id=r.mapping_id AND h.metric=r.metric
WHERE r.port_id=%(port)s AND h.sample_at BETWEEN %(start)s AND %(now)s
ORDER BY h.sample_at, h.metric
"""

STATES = BINDING_SQL + """
, state_steps AS (
 SELECT r.port_id,r.asset_id,r.code,r.pon_port_id,h.value,h.sample_at,
        lag(h.value) OVER series AS previous, lag(h.sample_at) OVER series AS previous_at,
        v.measurement AS latest_observed
 FROM resolved r JOIN noc.preventive_sample h ON h.mode=%(mode)s AND h.asset_id=r.asset_id
 AND h.port_id=r.port_id AND h.mapping_id=r.mapping_id AND h.metric='state'
 LEFT JOIN valid v ON v.item_id=r.item_id AND v.asset_id=r.asset_id AND v.port_id=r.port_id AND v.metric='state'
 WHERE r.metric='state' AND h.sample_at BETWEEN %(start)s AND %(now)s
   AND (%(pon)s::bigint IS NULL OR r.pon_port_id=%(pon)s)
   AND (%(port)s::bigint IS NULL OR r.port_id=%(port)s)
 WINDOW series AS (PARTITION BY r.port_id ORDER BY h.sample_at)
)
SELECT port_id, asset_id, code, pon_port_id, count(*) AS observations,
       count(*) FILTER (WHERE previous=1 AND value=0 AND sample_at-previous_at<=1800) AS drops,
       count(*) FILTER (WHERE previous=0 AND value=1 AND sample_at-previous_at<=1800) AS recoveries,
       CASE WHEN %(fresh)s THEN max(latest_observed) END AS latest_state
FROM state_steps GROUP BY port_id, asset_id, code, pon_port_id ORDER BY port_id
LIMIT 1001
"""


@router.get("")
def preventive(
    db: Database,
    pon: Identifier = None,
    port: Identifier = None,
    days: Literal["3", "7", "14"] = "7",
    map_only: bool = False,
):
    consistent_read(db)
    db.execute("SET LOCAL statement_timeout='8s'")
    if not (pon or port or map_only) or (pon and port) or (map_only and port):
        raise HTTPException(422, "Escolha uma PON, uma entrada de ONU ou o mapa de CTOs.")
    sync = checkpoint(db)
    mode = sync["mode"]
    now = int(time())
    fresh = mode in ("live", "demo") and not sync["failure"] and bool(
        sync["last_success"] and now - 300 <= sync["last_success"] <= now)
    response = {"mode": mode, "fresh": fresh, "days": int(days),
                "expires_at": min(now+60, sync["last_success"]+300) if fresh else now, "series": [],
                "pon_power": [], "onus": [], "states": [], "truncated": False,
                "geojson": {"type": "FeatureCollection", "features": []}}
    if mode not in ("live", "demo") or (map_only and not fresh):
        return response
    params = dict(mode=mode, now=now, fresh=fresh, via=via_rules(mode), start=now-int(days)*86400, pon=pon, port=port)
    if map_only:
        response["geojson"]["features"] = db.execute(DAILY + """
          SELECT jsonb_build_object('type','Feature','id',a.id,
              'geometry', ST_AsGeoJSON(a.geom,9)::jsonb,
              'properties', jsonb_build_object('cto_id',a.id,'code',a.code,'mode',%(mode)s::text,
                                                'affected_onus', count(DISTINCT t.asset_id))) AS feature
          FROM assessed t JOIN noc.asset a ON a.id=t.cto_id
          WHERE t.recurrent AND a.geom IS NOT NULL AND (ST_X(a.geom)<>0 OR ST_Y(a.geom)<>0)
          GROUP BY a.id ORDER BY count(DISTINCT t.asset_id) DESC,a.id LIMIT 2001
        """, params).fetchall()
        response["truncated"] = len(response["geojson"]["features"]) > 2000
        response["geojson"]["features"] = [row["feature"] for row in response["geojson"]["features"][:2000]]
        return response
    summaries = db.execute(DAILY + """
      SELECT asset_id,port_id,code,pon_port_id,latest_at,latest_rx,recurrent
      FROM assessed ORDER BY recurrent DESC,port_id LIMIT 1001
    """, params).fetchall()
    response["truncated"] = len(summaries) > 1000
    response["onus"] = summaries[:1000]
    states = db.execute(STATES, params).fetchall()
    response["truncated"] |= len(states) > 1000
    response["states"] = states[:1000]
    if port:
        response["series"] = db.execute(PLOTS, params).fetchall()
    if pon:
        response["pon_power"] = db.execute(DAILY + """
          SELECT day, count(DISTINCT asset_id) AS onus, sum(observations)::integer AS observations,
                 percentile_cont(.5) WITHIN GROUP (ORDER BY measured) AS median,
                 min(minimum) AS minimum,max(maximum) AS maximum
          FROM daily_power GROUP BY day ORDER BY day
        """, params).fetchall()
    return response


# Current cache only, not the hourly history or the engineering estimate.
# Require an unambiguous reviewed CTO and physical ONU input; never expose the
# subscriber or ONU identities. Reject shared items rather than double count.
QUALITY_SQL = BINDING_SQL + """
, unique_items AS (
    SELECT item_id FROM resolved WHERE metric='rx'
    GROUP BY item_id HAVING count(*)=1
), rx AS (
    SELECT v.asset_id,v.port_id,min(v.measurement) AS rx,
           min(v.min_rx_dbm)::double precision AS minimum,
           min(v.sample_at) AS sample_at,
           min(v.sample_at + least(v.max_age,180)) AS expires_at
    FROM valid v JOIN unique_items USING(item_id)
    WHERE v.metric='rx' AND v.measurement IS NOT NULL AND v.cto_id IS NOT NULL
      AND v.sample_at > %(now)s - least(v.max_age,180)
    GROUP BY v.asset_id,v.port_id HAVING count(*)=1
)
SELECT sc.cto_id, count(DISTINCT sc.onu_asset_id)::integer AS registered,
       count(rx.rx)::integer AS measured,
       count(rx.minimum)::integer AS assessed,
       count(*) FILTER (WHERE rx.rx < rx.minimum)::integer AS critical,
       count(*) FILTER (WHERE rx.rx >= rx.minimum AND rx.rx < rx.minimum+3)::integer AS warning,
       min(rx.rx) AS worst_rx, min(rx.rx-rx.minimum) AS worst_margin,
       min(rx.sample_at) AS oldest_at, min(rx.expires_at) AS expires_at
FROM consented_scope sc JOIN noc.asset a ON a.id=sc.onu_asset_id AND a.kind='ont' AND a.deleted_at IS NULL
LEFT JOIN rx ON rx.asset_id=sc.onu_asset_id AND rx.port_id=sc.port_id
GROUP BY sc.cto_id ORDER BY sc.cto_id LIMIT 10001
"""


@router.get("/optical-quality")
def optical_quality(db: Database):
    """An aggregate of current, explicitly bound ONU RX by documented CTO."""
    consistent_read(db)
    db.execute("SET LOCAL statement_timeout='8s'")
    sync = checkpoint(db)
    now = int(time())
    fresh = sync["mode"] == "live" and not sync["failure"] and bool(
        sync["last_success"] and now - 180 < sync["last_success"] <= now)
    result = {"fresh": fresh, "expires_at": min(now+30, sync["last_success"]+180) if fresh else now,
              "ctos": [], "truncated": False}
    if not fresh:
        return result
    rows = db.execute(QUALITY_SQL, dict(mode="live", now=now, via=via_rules("live"))).fetchall()
    result["truncated"] = len(rows) > 10000
    result["ctos"] = rows[:10000]
    return result
