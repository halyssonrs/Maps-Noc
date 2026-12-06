from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg import Connection, sql

from .db import database
from .schemas import Code, InventoryModel, Key, Name


router = APIRouter(prefix="/api/v1/inventory", tags=["Projetos GIS"])
Database = Annotated[Connection, Depends(database, scope="function")]
Entity = Literal["gis_project", "site", "asset", "port", "cable", "fiber", "customer", "access_service",
                 "optical_edge", "equipment_template", "cable_template"]
FIELDS = "name = %(name)s, city = %(city)s, region = %(region)s, site_id = %(site_id)s, archived = %(archived)s"


class ProjectEdit(InventoryModel):
    name: Name
    city: Name
    region: Name
    site_id: Key
    archived: bool = False


class ProjectCreate(ProjectEdit):
    code: Code


@router.get("/projects")
def list_projects(db: Database):
    return db.execute("SELECT * FROM noc.gis_project ORDER BY archived, city, region, code").fetchall()


@router.post("/projects", status_code=201)
def create_project(data: ProjectCreate, db: Database):
    return db.execute(
        """INSERT INTO noc.gis_project (code, name, city, region, site_id, archived)
           VALUES (%(code)s, %(name)s, %(city)s, %(region)s, %(site_id)s, %(archived)s) RETURNING id""",
        data.model_dump(),
    ).fetchone()


@router.put("/projects/{project_id}")
def edit_project(project_id: Key, data: ProjectEdit, db: Database):
    updated = db.execute(
        f"UPDATE noc.gis_project SET {FIELDS} WHERE id = %(id)s RETURNING id",
        {**data.model_dump(), "id": project_id},
    ).fetchone()
    if not updated:
        raise HTTPException(404, "Projeto não encontrado.")
    return updated


class Assignment(InventoryModel):
    project_id: Key | None


@router.put("/projects/assignment/{kind}/{record_id}")
def assign_project(kind: Literal["assets", "cables", "customers"], record_id: Key, data: Assignment, db: Database):
    if data.project_id is not None:
        check_project(db, data.project_id)
    row = db.execute(
        sql.SQL("UPDATE noc.{} SET project_id = %s WHERE id = %s RETURNING id").format(
            sql.Identifier({"assets": "asset", "cables": "cable", "customers": "customer"}[kind])
        ), (data.project_id, record_id),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Elemento não encontrado.")
    return row


def check_project(db, project_id):
    row = db.execute("SELECT site_id, archived FROM noc.gis_project WHERE id = %s FOR SHARE", (project_id,)).fetchone()
    if not row or row["archived"]:
        raise HTTPException(422, "Selecione um projeto ativo.")
    return row


@router.get("/history")
def history(db: Database, entity: Entity | None = None, record_id: Key | None = None,
            before: Annotated[int, Query(ge=1, le=2**63 - 1)] = 2**63 - 1):
    rows = db.execute(
        """SELECT r.id, r.changed_at, r.entity, r.record_id, r.operation, r.fields, a.username AS actor
           FROM noc.inventory_revision r LEFT JOIN noc.operator_account a ON a.id = r.actor_id
           WHERE r.id < %(before)s AND (%(entity)s::text IS NULL OR r.entity = %(entity)s)
             AND (%(record)s::bigint IS NULL OR r.record_id = %(record)s)
           ORDER BY r.id DESC LIMIT 51""",
        {"before": before, "entity": entity, "record": record_id},
    ).fetchall()
    return {"events": rows[:50], "next": rows[49]["id"] if len(rows) > 50 else None}
