"""Read-only management reports summarizing local, verified operational evidence."""
from collections import defaultdict
from datetime import datetime, timezone
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from psycopg import Connection

from .db import database
from .management_report_export import pdf_report, workbook_report
from .pon_availability import DAY

router = APIRouter(prefix="/api/v1/noc/reports", tags=["Relatórios gerenciais"])
Database = Annotated[Connection, Depends(database, scope="function")]
ScopeId = Annotated[int | None, Query(ge=1, le=2**63 - 1)]
ROW_LIMIT = 2000

INVENTORY_PONS = """
SELECT p.id AS pon_id,p.label AS pon,a.id AS olt_id,a.code AS olt,s.id AS site_id,s.code AS site
FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
JOIN noc.site s ON s.id=a.site_id AND s.deleted_at IS NULL
WHERE a.kind='olt' AND a.deleted_at IS NULL AND p.kind='pon' AND p.editor_fiber_id IS NULL
  AND (%(site)s::bigint IS NULL OR s.id=%(site)s)
ORDER BY s.code,a.code,p.label,p.id LIMIT %(limit)s
"""

METRICS = """
WITH selected AS MATERIALIZED (
    SELECT p.id AS pon_id,a.id AS olt_id,a.site_id
    FROM noc.port p JOIN noc.asset a ON a.id=p.asset_id
    WHERE p.id=ANY(%(ports)s)
), availability AS (
    SELECT d.port_id, sum(d.online_seconds)::bigint AS online_seconds,
           sum(d.offline_seconds)::bigint AS offline_seconds
    FROM noc.pon_availability_daily d JOIN selected p
         ON (p.pon_id,p.olt_id,p.site_id)=(d.port_id,d.olt_id,d.site_id)
    WHERE d.utc_day BETWEEN %(start_day)s AND %(end_day)s
    GROUP BY d.port_id
), incidents AS (
    SELECT i.pon_id, count(*) FILTER (WHERE opened_at>=%(start)s) AS opened,
           count(*) FILTER (WHERE resolved_at BETWEEN %(start)s AND %(end)s) AS recovered,
           count(*) FILTER (WHERE resolved_at IS NULL OR resolved_at>%(end)s) AS unresolved,
           COALESCE(sum(resolved_at-opened_at) FILTER (
               WHERE resolved_at BETWEEN %(start)s AND %(end)s),0)::bigint AS repair_seconds,
           count(*) FILTER (WHERE opened_at >= %(start)s AND jsonb_typeof(details->'maintenance_windows') = 'array'
                            AND details->'maintenance_windows' <> '[]'::jsonb) AS planned_opened
    FROM noc.optical_incident i JOIN selected p ON (p.pon_id,p.olt_id)=(i.pon_id,i.olt_id)
    WHERE i.source_mode='live' AND i.opened_at<=%(end)s
      AND (i.resolved_at IS NULL OR i.resolved_at>=%(start)s)
    GROUP BY i.pon_id
), registered AS (
    SELECT n.pon_port_id,count(*) AS registered_onus
    FROM noc.onu_registration n JOIN selected p ON p.pon_id=n.pon_port_id
    JOIN noc.asset a ON a.id=n.onu_asset_id AND a.deleted_at IS NULL AND a.kind='ont'
    GROUP BY n.pon_port_id
)
SELECT p.pon_id,COALESCE(a.online_seconds,0) AS online_seconds,COALESCE(a.offline_seconds,0) AS offline_seconds,
       COALESCE(i.opened,0) AS opened,COALESCE(i.recovered,0) AS recovered,
       COALESCE(i.unresolved,0) AS unresolved,COALESCE(i.repair_seconds,0) AS repair_seconds,
       COALESCE(i.planned_opened,0) AS planned_opened,
       COALESCE(r.registered_onus,0) AS registered_onus
FROM selected p LEFT JOIN availability a ON a.port_id=p.pon_id
LEFT JOIN incidents i USING (pon_id) LEFT JOIN registered r ON p.pon_id=r.pon_port_id
"""

CAPACITY = """
WITH cto AS (
    SELECT a.site_id,a.id,a.cto_capacity,
           COUNT(DISTINCT p.id) FILTER (WHERE remote.id IS NOT NULL) AS occupied
    FROM noc.asset a LEFT JOIN noc.port p ON p.asset_id=a.id
         AND p.direction='out' AND p.editor_fiber_id IS NULL
    LEFT JOIN noc.optical_edge e ON e.upstream_port_id=p.id AND e.kind IN ('fiber','patch')
    LEFT JOIN noc.port peer ON peer.id=e.downstream_port_id AND peer.asset_id<>a.id
    LEFT JOIN noc.asset remote ON remote.id=peer.asset_id AND remote.deleted_at IS NULL
    WHERE a.kind='cto' AND a.deleted_at IS NULL AND a.site_id=ANY(%s)
    GROUP BY a.site_id,a.id,a.cto_capacity
)
SELECT site_id,count(*) AS ctos,
       count(*) FILTER (WHERE cto_capacity IS NULL) AS ctos_without_capacity,
       sum(cto_capacity)::bigint AS cto_capacity,
       COALESCE(sum(occupied) FILTER (WHERE cto_capacity IS NOT NULL),0)::bigint AS occupied_with_capacity,
       sum(occupied)::bigint AS occupied
FROM cto GROUP BY site_id
"""

METRIC_KEYS = ("online_seconds", "offline_seconds", "opened", "recovered", "unresolved",
               "planned_opened", "repair_seconds", "registered_onus")


def summarize(row, expected_seconds):
    covered = row["online_seconds"] + row["offline_seconds"]
    return dict(row,
                coverage_percent=round(covered / expected_seconds * 100, 2) if expected_seconds else None,
                availability_percent=round(row["online_seconds"] / covered * 100, 2) if covered else None,
                unknown_seconds=max(0, expected_seconds - covered),
                mttr_seconds=round(row["repair_seconds"] / row["recovered"], 1) if row["recovered"] else None)


def build_report(db, days, site_id, pon_id, now):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    db.execute("SET LOCAL statement_timeout='10s'")
    start = (now // DAY - days + 1) * DAY
    sites = db.execute(
        "SELECT id AS site_id,code AS site FROM noc.site WHERE deleted_at IS NULL ORDER BY code,id LIMIT %s",
        (ROW_LIMIT + 1,),
    ).fetchall()
    if len(sites) > ROW_LIMIT:
        raise HTTPException(422, "O inventário supera o limite de POPs deste relatório.")
    if site_id is not None and not any(s["site_id"] == site_id for s in sites):
        raise HTTPException(404, "POP não encontrado.")
    pons = db.execute(INVENTORY_PONS, {"site": site_id, "limit": ROW_LIMIT + 1}).fetchall()
    if len(pons) > ROW_LIMIT:
        raise HTTPException(422, detail={
            "message": "Selecione um POP para limitar a análise a até 2.000 PONs.",
            "sites": sites,
        })
    selected = [row for row in pons if pon_id is None or row["pon_id"] == pon_id]
    if pon_id is not None and not selected:
        raise HTTPException(404, "PON não encontrada no recorte.")
    computed = db.execute(METRICS, dict(ports=[p["pon_id"] for p in selected],
                                      start=start, end=now, start_day=start // DAY, end_day=now // DAY)).fetchall() if selected else []
    by_id = {m["pon_id"]: m for m in computed}
    rows = [summarize({**row, **by_id[row["pon_id"]], "recurrences": max(0, by_id[row["pon_id"]]["opened"] - 1)},
                      now - start) for row in selected]
    by_site = defaultdict(list)
    for row in rows:
        by_site[row["site_id"]].append(row)
    selected_sites = [s for s in sites if (site_id is None or s["site_id"] == site_id)
                      and (pon_id is None or s["site_id"] in by_site)]
    # CTO capacity is POP-wide, so exclude it rather than misattribute it to a PON.
    capacities = db.execute(CAPACITY, ([s["site_id"] for s in selected_sites],)).fetchall() if pon_id is None else []
    by_capacity = {row["site_id"]: row for row in capacities}
    totals = []
    for site in selected_sites:
        scope = by_site[site["site_id"]]
        counts = {key: sum(row[key] for row in scope) for key in METRIC_KEYS}
        capacity = by_capacity.get(site["site_id"])
        totals.append(summarize({**site, **counts, "pons": len(scope),
                                 "recurrences": sum(row["recurrences"] for row in scope),
                                 "capacity": capacity}, (now - start) * len(scope)))
    return {"days": days, "from": start, "until": now, "site_id": site_id, "pon_id": pon_id,
            "source": "live", "sites": totals, "pons": rows,
            "options": {"sites": sites, "pons": pons}}


@router.get("/management")
def management(request: Request, db: Database, days: Literal["7", "30", "90"] = "30",
               site_id: ScopeId = None, pon_id: ScopeId = None,
               format: Literal["json", "pdf", "xlsx"] = "json"):
    if getattr(request.state, "account", {}).get("role") not in ("admin", "operator"):
        raise HTTPException(403, "Relatório restrito a operadores e administradores.")
    report = build_report(db, int(days), site_id, pon_id, int(time()))
    if format == "json":
        return report
    stamp = datetime.fromtimestamp(report["until"], timezone.utc).strftime("%Y-%m-%d")
    media, data = ("application/pdf", pdf_report(report)) if format == "pdf" else (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", workbook_report(report))
    return Response(data, media_type=media, headers={
        "Content-Disposition": f'attachment; filename="maps-noc-gerencial-{stamp}.{format}"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    })
