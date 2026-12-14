"""Historical incidences at inventory CTOs, not customer positions or diagnoses."""
import os
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from psycopg import Connection

from .db import database
from .monitoring import checkpoint
from .noc_locator import source_mode

router = APIRouter(prefix="/api/v1/noc/incidents", tags=["Painel NOC"])
Database = Annotated[Connection, Depends(database, scope="function")]

# One logical incident counts at most once for the same CTO, even if there
# were duplicate rows in the sample or several observations across evaluations.
HEATMAP = """
WITH in_period AS MATERIALIZED (
    SELECT id, details FROM noc.optical_incident
    WHERE source_mode = %(mode)s AND opened_at BETWEEN %(from)s AND %(until)s
), observed AS (
    SELECT i.id, box.value->>'id' AS cto_id
    FROM in_period i
    CROSS JOIN LATERAL jsonb_array_elements(CASE
        WHEN jsonb_typeof(i.details#>'{impact,ctos}') = 'array' THEN i.details#>'{impact,ctos}'
        ELSE '[]'::jsonb END) box(value)
    WHERE i.details#>'{impact,radius_available}' = 'true'::jsonb
      AND box.value->>'status' IN ('affected', 'mixed')
      AND CASE WHEN jsonb_typeof(box.value->'offline') = 'number'
          THEN (box.value->>'offline')::numeric > 0 ELSE false END
      AND jsonb_typeof(box.value->'id') = 'number'
      AND box.value->>'id' ~ '^[1-9][0-9]*$'
    UNION
    SELECT i.id, remembered.value #>> '{}' AS cto_id
    FROM in_period i
    CROSS JOIN LATERAL jsonb_array_elements(CASE
        WHEN jsonb_typeof(i.details->'observed_cto_ids') = 'array' THEN i.details->'observed_cto_ids'
        ELSE '[]'::jsonb END) remembered(value)
    WHERE jsonb_typeof(remembered.value) = 'number'
      AND remembered.value #>> '{}' ~ '^[1-9][0-9]*$'
), mapped AS MATERIALIZED (
    SELECT o.id AS incident_id, a.id AS cto_id
    FROM observed o
    JOIN noc.asset a ON a.id::text = o.cto_id AND a.kind = 'cto'
    WHERE a.deleted_at IS NULL AND a.geom IS NOT NULL
      AND (ST_X(a.geom) <> 0 OR ST_Y(a.geom) <> 0)
), points AS (
    SELECT cto_id, count(*) AS incident_count FROM mapped GROUP BY cto_id
)
SELECT (SELECT count(*) FROM in_period) AS incidents_considered,
       (SELECT count(DISTINCT id) FROM observed) AS incidents_with_cto_observed,
       (SELECT count(DISTINCT incident_id) FROM mapped) AS incidents_mapped,
       (SELECT count(*) FROM observed) - (SELECT count(*) FROM mapped) AS unplaced_associations,
       COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
               'type', 'Feature',
               'id', a.id,
               'geometry', ST_AsGeoJSON(a.geom, 9)::jsonb,
               'properties', jsonb_build_object('cto_id', a.id, 'code', a.code, 'incident_count', p.incident_count, 'mode', %(mode)s::text)
           ) ORDER BY a.id)
           FROM points p JOIN noc.asset a ON a.id = p.cto_id
       ), '[]'::jsonb) AS features
"""


@router.get("/heatmap")
def incident_heatmap(db: Database, days: Literal["7", "30", "90"] = "30"):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    end = int(time())
    start = end - int(days) * 86400
    mode = source_mode(checkpoint(db)["mode"], os.getenv("SOUL_RADIUS_SOURCE", "disabled"))
    available = mode in ("live", "demo")
    summary = db.execute(HEATMAP, {"mode": mode, "from": start, "until": end}).fetchone() if available else {
        "incidents_considered": 0, "incidents_with_cto_observed": 0, "incidents_mapped": 0,
        "unplaced_associations": 0, "features": [],
    }
    return {
        "mode": mode,
        "available": available,
        "days": int(days),
        "opened_from": start,
        "opened_to": end,
        "incidents_considered": summary["incidents_considered"],
        "incidents_mapped": summary["incidents_mapped"],
        "incidents_without_observed_cto": summary["incidents_considered"] - summary["incidents_with_cto_observed"],
        "unplaced_associations": summary["unplaced_associations"],
        "geojson": {"type": "FeatureCollection", "features": summary["features"]},
    }
