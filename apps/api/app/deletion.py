import hashlib
import json
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from psycopg import Connection
from psycopg.errors import ForeignKeyViolation, RaiseException

from .db import database
from .security import audit_operation
from .topology import lock_topology

router = APIRouter(prefix="/api/v1/inventory", tags=["Lixeira e exclusão"])

DeletableEntity = Literal[
    "sites",
    "assets",
    "customers",
    "cables",
    "equipment-templates",
    "cable-templates",
]

ENTITY_COLUMNS = {
    "sites": ("site", "code", "name", "POP"),
    "assets": ("asset", "code", "name", "Equipamento"),
    "customers": ("customer", "code", "name", "Cliente"),
    "cables": ("cable", "code", "name", "Cabo óptico"),
    "equipment-templates": ("equipment_template", "code", "name", "Modelo de equipamento"),
    "cable-templates": ("cable_template", "code", "name", "Modelo de cabo"),
}
ENTITY_TABLE = {key: value[0] for key, value in ENTITY_COLUMNS.items()}

RecordId = Annotated[int, Path(ge=1)]


def dependency(
    entity: str,
    record_id: int,
    code: str | None,
    name: str | None,
    relation: str,
    blocking: bool = True,
    permanent: bool = True,
    owned: bool = False,
    active: bool = True,
) -> dict:
    return {
        "entity": entity,
        "id": record_id,
        "code": code,
        "name": name,
        "relation": relation,
        "blocking": blocking and active,
        "permanent_blocking": permanent,
        "owned": owned,
    }


def get_record(db: Connection, entity: DeletableEntity, record_id: int) -> dict:
    table, code, name, _ = ENTITY_COLUMNS[entity]
    row = db.execute(
        f"SELECT id, {code} AS code, COALESCE({name}, {code}) AS name, deleted_at "
        f"FROM noc.{table} WHERE id = %s",
        (record_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, f"{ENTITY_COLUMNS[entity][3]} não encontrado.")
    return row


def dependency_rows(db: Connection, entity: DeletableEntity, record_id: int) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    """Devolve dependências bloqueantes e itens que a API remove junto com o registro."""
    rows: list[dict] = []
    owned: list[dict] = []
    table = ENTITY_COLUMNS[entity][0]

    if table == "site":
        for row in db.execute(
            "SELECT id, code, COALESCE(name, code) AS name, deleted_at IS NULL AS active "
            "FROM noc.asset WHERE site_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("asset", row["id"], row["code"], row["name"],
                                  "equipamento no POP", active=row["active"]))
        for row in db.execute(
            "SELECT id, code, name, NOT archived AS active FROM noc.gis_project "
            "WHERE site_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("gis_project", row["id"], row["code"], row["name"],
                                  "projeto GIS", active=row["active"]))
        for row in db.execute(
            """SELECT id, code, COALESCE(name, code) AS name, deleted_at IS NULL AS active
               FROM noc.cable WHERE origin_site_id = %s OR destination_site_id = %s ORDER BY code""",
            (record_id, record_id),
        ):
            rows.append(dependency("cable", row["id"], row["code"], row["name"],
                                   "extremidade geográfica do cabo", active=row["active"]))

    elif table == "customer":
        for row in db.execute(
            "SELECT id, code, 'PPPoE ' || pppoe_login AS name FROM noc.access_service "
            "WHERE customer_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("service", row["id"], row["code"], row["name"], "serviço PPPoE do cliente"))
        for row in db.execute(
            """SELECT sc.service_id, s.code, sc.evidence AS name
               FROM noc.service_correlation sc
               JOIN noc.access_service s ON s.id = sc.service_id
               WHERE s.customer_id = %s
               ORDER BY s.code""",
            (record_id,),
        ):
            rows.append(dependency("service_correlation", row["service_id"], row["code"], row["name"], "correlação de serviço"))

    elif table == "cable_template":
        for row in db.execute(
            "SELECT id, code, COALESCE(name, code) AS name, deleted_at IS NULL AS active "
            "FROM noc.cable WHERE template_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("cable", row["id"], row["code"], row["name"],
                                  "instância do modelo de cabo", active=row["active"]))

    elif table == "equipment_template":
        for row in db.execute(
            "SELECT id, code, COALESCE(name, code) AS name, deleted_at IS NULL AS active "
            "FROM noc.asset WHERE template_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("asset", row["id"], row["code"], row["name"],
                                  "instância do modelo", active=row["active"]))
        for row in db.execute(
            """SELECT e.id, up.label AS source, down.label AS target FROM noc.optical_edge e
               JOIN noc.port up ON up.id = e.upstream_port_id
               JOIN noc.port down ON down.id = e.downstream_port_id
               WHERE e.cord_template_id = %s ORDER BY e.id""",
            (record_id,),
        ):
            rows.append(dependency("link", row["id"], f"Ligação {row['id']}",
                                   f"{row['source']} → {row['target']}", "ligação usa este modelo de cordão"))

    elif table == "cable":
        fibers = db.execute(
            "SELECT count(*) FROM noc.fiber WHERE cable_id = %s", (record_id,)
        ).fetchone()["count"]
        if fibers:
            owned.append(dependency("fiber", 0, f"{fibers} fibras", "Fibras do cabo",
                                    "serão excluídas com o cabo", blocking=False, permanent=False, owned=True))
        poles = db.execute(
            "SELECT count(*) FROM noc.cable_pole WHERE cable_id = %s", (record_id,)
        ).fetchone()["count"]
        if poles:
            owned.append(dependency("cable_pole", 0, f"{poles} pontos de cabos", "Pontos de passagem",
                                    "serão excluídos com o cabo", blocking=False, permanent=False, owned=True))
        for row in db.execute(
            """SELECT e.id, CONCAT('Ligação ', e.id) AS code,
                      CONCAT(COALESCE(u.label, '?'), ' → ', COALESCE(d.label, '?')) AS name,
                      'ligação usa fibra do cabo' AS relation
               FROM noc.optical_edge e
               JOIN noc.fiber f ON f.id = e.fiber_id
               JOIN noc.port u ON u.id = e.upstream_port_id
               JOIN noc.port d ON d.id = e.downstream_port_id
               WHERE f.cable_id = %s
               ORDER BY e.id""",
            (record_id,),
        ):
            rows.append(dependency("link", row["id"], row["code"], row["name"], row["relation"]))
        for row in db.execute(
            """SELECT DISTINCT e.id, CONCAT('Emenda ', e.id) AS code,
                      CONCAT(COALESCE(u.label, '?'), ' → ', COALESCE(d.label, '?')) AS name,
                      'emenda usa fibra do cabo' AS relation
               FROM noc.optical_edge e
               JOIN noc.optical_edge base
                 ON base.id IN (e.splice_in_edge_id, e.splice_out_edge_id)
               JOIN noc.fiber f ON f.id = base.fiber_id
               JOIN noc.port u ON u.id = e.upstream_port_id
               JOIN noc.port d ON d.id = e.downstream_port_id
               WHERE f.cable_id = %s
               ORDER BY e.id""",
            (record_id,),
        ):
            rows.append(dependency("link", row["id"], row["code"], row["name"], row["relation"]))

    else:  # asset
        for row in db.execute(
            "SELECT id, code, COALESCE(name, code) AS name, deleted_at IS NULL AS active "
            "FROM noc.asset WHERE mount_id = %s ORDER BY code",
            (record_id,),
        ):
            rows.append(dependency("asset", row["id"], row["code"], row["name"],
                                  "equipamento montado neste item", active=row["active"]))
        ports = db.execute(
            "SELECT count(*) FROM noc.port WHERE asset_id = %s", (record_id,)
        ).fetchone()["count"]
        if ports:
            owned.append(dependency("port", 0, f"{ports} portas", "Portas do equipamento",
                                    "serão excluídas com o equipamento", blocking=False, permanent=False, owned=True))
        for row in db.execute(
            """SELECT e.id, CONCAT('Ligação ', e.id) AS code,
                      CONCAT(COALESCE(u.label, '?'), ' → ', COALESCE(d.label, '?')) AS name,
                      'ligação em porta do equipamento' AS relation
               FROM noc.optical_edge e
               JOIN noc.port u ON u.id = e.upstream_port_id
               JOIN noc.port d ON d.id = e.downstream_port_id
               WHERE u.asset_id = %s OR d.asset_id = %s
               ORDER BY e.id""",
            (record_id, record_id),
        ):
            rows.append(dependency("link", row["id"], row["code"], row["name"], row["relation"]))
        for row in db.execute(
            """SELECT s.id, s.code, CONCAT('PPPoE ', s.pppoe_login) AS name,
                      'serviço em porta do equipamento' AS relation
               FROM noc.access_service s
               JOIN noc.port p ON p.id = s.ont_port_id
               WHERE p.asset_id = %s
               ORDER BY s.id""",
            (record_id,),
        ):
            rows.append(dependency("service", row["id"], row["code"], row["name"], row["relation"]))
        for row in db.execute(
            """SELECT c.id, c.code, COALESCE(c.name, c.code) AS name, c.deleted_at IS NULL AS active
               FROM noc.cable c
               WHERE c.origin_asset_id = %s OR c.destination_asset_id = %s
               ORDER BY c.code""",
            (record_id, record_id),
        ):
            rows.append(dependency("cable", row["id"], row["code"], row["name"],
                                  "cabo com terminação neste equipamento", active=row["active"]))
        for row in db.execute(
            """SELECT r.onu_asset_id, a.code, COALESCE(a.name, a.code) AS name
               FROM noc.onu_registration r
               JOIN noc.port p ON p.id = r.pon_port_id
               JOIN noc.asset a ON a.id = r.onu_asset_id
               WHERE p.asset_id = %s
               ORDER BY a.code""",
            (record_id,),
        ):
            rows.append(dependency("onu_registration", row["onu_asset_id"], row["code"], row["name"],
                                  "ONU registrada em porta do equipamento"))
        for row in db.execute(
            """SELECT sc.service_id, s.code, sc.evidence AS name
               FROM noc.service_correlation sc
               JOIN noc.access_service s ON s.id = sc.service_id
               JOIN noc.port p ON p.id = s.ont_port_id
               WHERE p.asset_id = %s
               ORDER BY s.code""",
            (record_id,),
        ):
            rows.append(dependency("service_correlation", row["service_id"], row["code"], row["name"],
                                  "correlação de serviço em porta do equipamento"))
        for row in db.execute(
            """SELECT x.asset_id, a.code, a.kind, s.code AS source
               FROM noc.external_reference x
               JOIN noc.asset a ON a.id = x.asset_id
               JOIN noc.integration_source s ON s.id = x.source_id
               WHERE x.asset_id = %s
               ORDER BY s.code""",
            (record_id,),
        ):
            rows.append(dependency("external_reference", row["asset_id"], row["code"], row["kind"],
                                  f"referência externa {row['source']}", blocking=False))
        for row in db.execute(
            """WITH asset_ports AS (SELECT id FROM noc.port WHERE asset_id = %(asset)s)
               SELECT 'backbone' AS entity, b.id, b.code, 'porta usada em enlace de backbone' AS relation,
                      true AS blocks_archive
                 FROM noc.backbone_link b
                WHERE b.port_a_id IN (SELECT id FROM asset_ports) OR b.port_z_id IN (SELECT id FROM asset_ports)
               UNION ALL SELECT 'onu_registration', r.onu_asset_id, a.code, 'registro de ONU', true
                 FROM noc.onu_registration r JOIN noc.asset a ON a.id = r.onu_asset_id
                WHERE r.onu_asset_id = %(asset)s
               UNION ALL SELECT 'service_correlation', sc.service_id, s.code, 'CTO em correlação de serviço', true
                 FROM noc.service_correlation sc JOIN noc.access_service s ON s.id = sc.service_id
                WHERE sc.cto_asset_id = %(asset)s
               UNION ALL SELECT 'netbox_ip', n.id, CONCAT('IP NetBox ', n.object_id), 'endereço vinculado no NetBox', false
                 FROM noc.netbox_ip_address n
                WHERE n.asset_id = %(asset)s OR n.port_id IN (SELECT id FROM asset_ports)
               UNION ALL SELECT 'netbox_connection', n.id, CONCAT('Conexão NetBox ', n.object_id), 'conexão vinculada no NetBox', false
                 FROM noc.netbox_connection n
                WHERE n.local_a_port_id IN (SELECT id FROM asset_ports) OR n.local_b_port_id IN (SELECT id FROM asset_ports)
               UNION ALL SELECT DISTINCT 'external_port', x.port_id, CONCAT('Porta ', x.port_id), 'referência de integração na porta', false
                 FROM noc.external_reference x WHERE x.port_id IN (SELECT id FROM asset_ports)
               UNION ALL SELECT 'operational_event', e.id, CONCAT('Evento ', e.id), 'evento no histórico operacional', false
                 FROM noc.operational_event e
                WHERE e.asset_id = %(asset)s OR e.port_id IN (SELECT id FROM asset_ports)
                ORDER BY entity, id""",
            {"asset": record_id},
        ):
            rows.append(dependency(row["entity"], row["id"], row["code"], None,
                                   row["relation"], blocking=row["blocks_archive"]))
        kind = db.execute("SELECT kind FROM noc.asset WHERE id = %s", (record_id,)).fetchone()["kind"]
        if kind == "pole":
            for row in db.execute(
                """SELECT c.id, c.code, COALESCE(c.name, c.code) AS name
                   FROM noc.cable_pole cp
                   JOIN noc.cable c ON c.id = cp.cable_id
                   WHERE cp.pole_id = %s
                   ORDER BY c.code""",
                (record_id,),
            ):
                rows.append(dependency("cable", row["id"], row["code"], row["name"],
                                      "cabo que passa pelo poste"))

    blocking = [row for row in rows if row["blocking"]]
    permanent_blocking = [row for row in rows if row["permanent_blocking"]]
    return rows, owned, blocking, permanent_blocking


def conflict(entity: DeletableEntity, row: dict, dependencies: list[dict], owned: list[dict], action: str):
    label = ENTITY_COLUMNS[entity][3]
    details = ", ".join(
        f"{item['code']} ({item['relation']})" for item in dependencies[:5]
    )
    if len(dependencies) > 5:
        details += f" e mais {len(dependencies) - 5}"
    raise HTTPException(
        409,
        {
            "message": f"Não é possível {action} {label.lower()} {row['code']}: "
                       f"há {len(dependencies)} dependência(s) de equipamentos, cabos ou outros vínculos: {details}.",
            "entity": entity,
            "id": row["id"],
            "code": row["code"],
            "name": row["name"],
            "dependencies": dependencies,
            "owned": owned,
        },
    )


def trash_rows(db: Connection, limit: int = 500):
    return db.execute(
        """
        SELECT entity, id, code, name, deleted_at FROM (
            SELECT 'sites' AS entity, id, code, name, deleted_at FROM noc.site WHERE deleted_at IS NOT NULL
            UNION ALL
            SELECT 'assets', id, code, COALESCE(name, code), deleted_at FROM noc.asset WHERE deleted_at IS NOT NULL
            UNION ALL
            SELECT 'customers', id, code, name, deleted_at FROM noc.customer WHERE deleted_at IS NOT NULL
            UNION ALL
            SELECT 'cables', id, code, COALESCE(name, code), deleted_at FROM noc.cable WHERE deleted_at IS NOT NULL
            UNION ALL
            SELECT 'equipment-templates', id, code, name, deleted_at FROM noc.equipment_template WHERE deleted_at IS NOT NULL
            UNION ALL
            SELECT 'cable-templates', id, code, name, deleted_at FROM noc.cable_template WHERE deleted_at IS NOT NULL
        ) items ORDER BY deleted_at DESC, entity, id LIMIT %s
        """, (limit,)
    ).fetchall()


@router.get("/trash")
def trash(db: Annotated[Connection, Depends(database, scope="function")]):
    return {"items": trash_rows(db)}


MAX_TRASH_BATCH = 2000
BULK_ENTITY = {table: entity for entity, table in ENTITY_TABLE.items()}


def extra_bulk_dependencies(db, entity, record_id):
    """Additional guards for records retained in current NetBox/maintenance metadata."""
    rows = []
    table = ENTITY_TABLE[entity]
    if table == "asset":
        for row in db.execute("""SELECT a.id,a.code FROM noc.netbox_rack_placement p
            JOIN noc.asset a ON a.id=p.asset_id WHERE p.rack_id=%s""",(record_id,)).fetchall():
            rows.append(dependency("asset",row["id"],row["code"],None,"montagem de equipamento no rack NetBox"))
    if table in {"site","asset","equipment_template"}:
        linked = db.execute("""SELECT count(*) AS n FROM noc.netbox_object o
            WHERE (o.local_kind=%s AND o.local_id=%s)
               OR (%s='asset' AND o.local_kind='port' AND o.local_id IN
                   (SELECT id FROM noc.port WHERE asset_id=%s))""",
            (table,record_id,table,record_id)).fetchone()["n"]
        if linked:
            rows.append(dependency("netbox_reference",record_id,None,None,
                                   "referência NetBox: limpe a importação primeiro"))
    if table in {"site","asset"}:
        windows=db.execute("""SELECT count(*) AS n FROM noc.maintenance_window
             WHERE ((%s='site' AND scope='pop') OR (%s='asset' AND scope='olt')) AND target_id=%s
             OR (%s='asset' AND scope='pon' AND target_id IN (SELECT id FROM noc.port WHERE asset_id=%s))""",
             (table,table,record_id,table,record_id)).fetchone()["n"]
        if windows:
            rows.append(dependency("maintenance",record_id,None,None,"histórico de manutenção"))
    return rows


def bulk_order(nodes, dependencies):
    """Topologically order deletions; a protected child protects its parent."""
    edges={}
    reasons={}
    for key in nodes:
        edges[key]=set()
        reasons[key]=[]
        for dep in dependencies.get(key,[]):
            if not dep.get("permanent_blocking"):
                continue
            child=(BULK_ENTITY.get(dep["entity"]),dep["id"])
            if child in nodes:
                edges[key].add(child)
            else:
                reasons[key].append(dep["relation"])
    order=[]
    done=set()
    remaining=set(nodes)
    while remaining:
        ready=sorted(k for k in remaining if not reasons[k] and edges[k]<=done)
        if not ready:
            break
        order.extend(ready)
        done.update(ready)
        remaining.difference_update(ready)
    for key in remaining:
        if not reasons[key]:
            reasons[key].append("Depende de outro registro protegido ou vínculo circular.")
    return order,{key:sorted(set(reasons[key])) for key in sorted(remaining)}


def bulk_trash_preview(db):
    rows=trash_rows(db,MAX_TRASH_BATCH+1)
    if len(rows)>MAX_TRASH_BATCH:
        raise HTTPException(409,"Lixeira acima do limite seguro de 2000 itens; reduza o lote individualmente.")
    nodes={(r["entity"],r["id"]):r for r in rows}
    deps={}
    for entity,rid in nodes:
        _,_,_,permanent=dependency_rows(db,entity,rid)
        deps[entity,rid]=permanent+extra_bulk_dependencies(db,entity,rid)
    order,blocked=bulk_order(nodes,deps)
    items=[{**nodes[key],"eligible":True,"reasons":[]} for key in order]
    items.extend({**nodes[key],"eligible":False,"reasons":value} for key,value in blocked.items())
    result={"total":len(nodes),"eligible":len(order),"blocked":len(blocked),"items":items}
    result["token"]=hashlib.sha256(json.dumps(result,sort_keys=True,default=str).encode()).hexdigest()
    return result


class EmptyTrashRequest(BaseModel):
    token:str=Field(min_length=64,max_length=64)
    confirmation:str=Field(min_length=8,max_length=8)


def require_bulk_admin(request):
    if request.state.account.get("role")!="admin":
        raise HTTPException(403,"Somente administradores podem esvaziar a lixeira.")


@router.post("/trash/empty/preview")
def preview_empty_trash(request:Request,db:Annotated[Connection,Depends(database,scope="function")]):
    require_bulk_admin(request)
    return bulk_trash_preview(db)


@router.post("/trash/empty")
def empty_trash(body:EmptyTrashRequest, request:Request,db:Annotated[Connection,Depends(database,scope="function")]):
    require_bulk_admin(request)
    from .security_center import require_recent_reauth
    require_recent_reauth(db, request)
    if body.confirmation!="ESVAZIAR":
        raise HTTPException(422,"Confirme digitando ESVAZIAR.")
    try:
        with db.transaction():
            db.execute("SET LOCAL lock_timeout='5s'")
            db.execute("SET LOCAL statement_timeout='30s'")
            lock_topology(db)
            db.execute("""LOCK TABLE noc.site,noc.asset,noc.port,noc.cable,noc.customer,
                noc.equipment_template,noc.cable_template,noc.netbox_object,noc.netbox_rack_placement
                IN SHARE ROW EXCLUSIVE MODE""")
            plan=bulk_trash_preview(db)
            if body.token!=plan["token"] or not plan["eligible"]:
                raise HTTPException(409,"A lixeira ou suas dependências mudaram. Gere uma nova prévia.")
            removed=0
            for item in plan["items"]:
                if not item["eligible"]:
                    continue
                entity,rid=item["entity"],item["id"]
                # Recheck after each earlier child has been removed. No cascade
                # outside the normal confirmed single-item purge is authorized.
                _,_,_,remaining=dependency_rows(db,entity,rid)
                if remaining or extra_bulk_dependencies(db,entity,rid):
                    raise HTTPException(409,f"{item['code']} ainda possui dependências. Nada foi excluído.")
                status=db.execute("SELECT noc.purge_inventory_record(%s,%s,%s) AS status",
                                  (entity,rid,item["code"])).fetchone()["status"]
                if status!="ok":
                    raise HTTPException(409,"Um registro mudou. Nada foi excluído; gere outra prévia.")
                audit_operation(db,request.state.account.get("id"),"inventory.bulk_permanent_delete",200,
                                request.state.request_id,entity,rid,{"code":item["code"],"name":item["name"]})
                removed+=1
            return {"removed":removed,"blocked":plan["blocked"],"total":plan["total"]}
    except (ForeignKeyViolation,RaiseException):
        raise HTTPException(409,"Ainda há dependências ou registros protegidos. Nenhum item da limpeza foi excluído.") from None


@router.get("/{entity}/{record_id}/dependencies")
def dependencies(entity: DeletableEntity, record_id: RecordId, db: Annotated[Connection, Depends(database, scope="function")]):
    row = get_record(db, entity, record_id)
    rows, owned, blocking, permanent_blocking = dependency_rows(db, entity, record_id)
    return {
        "entity": entity,
        "id": row["id"],
        "code": row["code"],
        "name": row["name"],
        "blocking": bool(blocking),
        "permanent_blocking": bool(permanent_blocking),
        "dependencies": rows,
        "owned": owned,
    }


@router.delete("/{entity}/{record_id}", status_code=204)
def archive_record(entity: DeletableEntity, record_id: RecordId, request: Request, db: Annotated[Connection, Depends(database, scope="function")]):
    lock_topology(db)
    row = get_record(db, entity, record_id)
    if row["deleted_at"]:
        raise HTTPException(409, "O registro já está na lixeira.")
    rows, owned, blocking, _ = dependency_rows(db, entity, record_id)
    if blocking:
        conflict(entity, row, blocking, owned, "arquivar")
    db.execute(
        f"UPDATE noc.{ENTITY_TABLE[entity]} SET deleted_at = now() WHERE id = %s",
        (record_id,),
    )
    audit_operation(
        db,
        request.state.account.get("id"),
        "inventory.archive",
        "204",
        request.state.request_id,
        entity,
        record_id,
        {"code": row["code"], "name": row["name"], "dependencies": len(rows), "owned": len(owned)},
    )
    return Response(status_code=204)


@router.post("/{entity}/{record_id}/restore", status_code=204)
def restore_record(entity: DeletableEntity, record_id: RecordId, request: Request, db: Annotated[Connection, Depends(database, scope="function")]):
    lock_topology(db)
    row = get_record(db, entity, record_id)
    if not row["deleted_at"]:
        raise HTTPException(409, "O registro não está na lixeira.")
    if entity in ("assets", "sites"):
        # After a supported reset/reimport, restoring the former archived ID
        # must not create a second active representation of the same NetBox ID.
        table = ENTITY_TABLE[entity]
        active_reimport = db.execute(f"""SELECT 1 FROM noc.audit_event a
           JOIN noc.netbox_object n ON n.object_type=a.details->>'object_type'
              AND n.object_id::text=a.details->>'netbox_id' AND n.local_kind=%s
           JOIN noc.integration_source src ON src.id=n.source_id AND src.code='netbox'
           JOIN noc.{table} target ON target.id=n.local_id AND target.deleted_at IS NULL
           WHERE a.action IN ('netbox_reset_archive','netbox_reset_unlink')
             AND a.entity_type=%s AND a.entity_id=%s AND target.id<>%s LIMIT 1""",
           (table,table,record_id,record_id)).fetchone()
        if active_reimport:
            raise HTTPException(409,"Este registro já foi reimportado do NetBox em outro cadastro ativo. Concilie antes de restaurar a cópia antiga.")
    db.execute(
        f"UPDATE noc.{ENTITY_TABLE[entity]} SET deleted_at = NULL WHERE id = %s",
        (record_id,),
    )
    audit_operation(
        db,
        request.state.account.get("id"),
        "inventory.restore",
        "204",
        request.state.request_id,
        entity,
        record_id,
        {"code": row["code"], "name": row["name"]},
    )
    return Response(status_code=204)


@router.delete("/{entity}/{record_id}/permanent")
def permanent_record(
    entity: DeletableEntity,
    record_id: RecordId,
    request: Request,
    confirm: str,
    db: Annotated[Connection, Depends(database, scope="function")],
):
    if request.state.account.get("role") != "admin":
        raise HTTPException(403, "Apenas administradores podem excluir definitivamente.")
    from .security_center import require_recent_reauth
    require_recent_reauth(db, request)
    lock_topology(db)
    row = get_record(db, entity, record_id)
    if not row["deleted_at"]:
        raise HTTPException(409, "A exclusão definitiva é feita a partir da lixeira.")
    if confirm != row["code"]:
        raise HTTPException(422, "A confirmação não confere com o código do registro.")
    rows, owned, _, permanent_blocking = dependency_rows(db, entity, record_id)
    if permanent_blocking:
        conflict(entity, row, permanent_blocking, owned, "excluir definitivamente")
    try:
        status = db.execute(
            "SELECT noc.purge_inventory_record(%s, %s, %s) AS status", (entity, record_id, confirm),
        ).fetchone()["status"]
    except (ForeignKeyViolation, RaiseException) as error:
        raise HTTPException(409, "O item ainda tem um vínculo de inventário ou histórico. Nenhum registro foi removido.") from error
    if status != "ok":
        raise HTTPException(409, "O registro mudou. Atualize a lixeira e confira a confirmação novamente.")
    audit_operation(
        db,
        request.state.account.get("id"),
        "inventory.permanent_delete",
        "204",
        request.state.request_id,
        entity,
        record_id,
        {"code": row["code"], "name": row["name"], "dependencies": len(rows), "owned": len(owned)},
    )
    return Response(status_code=204)
