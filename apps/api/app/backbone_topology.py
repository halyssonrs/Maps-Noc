"""Read endpoints from inventory, not from the map or Zabbix item names."""
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection

from .db import database


router = APIRouter(prefix="/api/v1/inventory", tags=["Engenharia de backbone"])
Database = Annotated[Connection, Depends(database, scope="function")]
MAX_LINKS = 10_000


@router.get("/backbone-topology")
def topology(db: Database):
    rows = db.execute(
        """SELECT l.id, l.code, l.capacity_bps,
                  json_build_object('port_id', pa.id, 'port_label', pa.label, 'asset_id', a.id,
                    'asset_code', a.code, 'site_id', sa.id, 'site_code', sa.code) AS a,
                  json_build_object('port_id', pz.id, 'port_label', pz.label, 'asset_id', z.id,
                    'asset_code', z.code, 'site_id', sz.id, 'site_code', sz.code) AS z
           FROM noc.backbone_link l
           JOIN noc.port pa ON pa.id=l.port_a_id JOIN noc.asset a ON a.id=pa.asset_id AND a.deleted_at IS NULL
           JOIN noc.port pz ON pz.id=l.port_z_id JOIN noc.asset z ON z.id=pz.asset_id AND z.deleted_at IS NULL
           LEFT JOIN noc.site sa ON sa.id=a.site_id AND sa.deleted_at IS NULL
           LEFT JOIN noc.site sz ON sz.id=z.site_id AND sz.deleted_at IS NULL
           ORDER BY l.code, l.id LIMIT %s""",
        (MAX_LINKS + 1,),
    ).fetchall()
    if len(rows) > MAX_LINKS:
        raise HTTPException(409, "O inventário ultrapassa o limite de enlaces da simulação. Nenhum resultado parcial foi gerado.")
    return {"links": rows}
