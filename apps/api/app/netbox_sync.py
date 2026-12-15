"""Persistência do plano NetBox e aplicação controlada.

A integração nunca escreve no NetBox. Aqui apenas lemos o estado local e
aplicamos o plano aprovado, preservando registros FTTH existentes e usando os
IDs do NetBox como chave de idempotência.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from psycopg import Connection

from .netbox_plan import LocalState, Plan, reconcile_stamp, _site_coordinates
from .netbox_rack_plan import overlaps
from .netbox_review import VERSION, project_local
from .topology import lock_topology

SOURCE_CODE = "netbox"
OBJECT_TYPES = (
    "site", "location", "rack", "manufacturer", "device_type", "device",
    "interface", "ip_address", "prefix", "vlan", "connection",
)
PREVIEW_TYPES = (*OBJECT_TYPES, "rack_placement")
OBJECT_ACTIONS = ("seen", "created", "updated", "skipped", "conflict")


def source_id(db: Connection) -> int:
    row = db.execute(
        "SELECT id FROM noc.integration_source WHERE code = %s AND kind = 'netbox'",
        (SOURCE_CODE,),
    ).fetchone()
    if row is None:
        raise RuntimeError("Fonte de integração netbox não registrada.")
    return int(row["id"])


def fingerprint(payload: dict[str, Any]) -> str:
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, default=str, ensure_ascii=False).encode("utf-8")
    ).hexdigest()


def preview_token(parameters: dict[str, Any], plan: Plan) -> str:
    raw = json.dumps(
        {"parameters": parameters, "plan": json.loads(plan.canonical()), "nonce": secrets.token_hex(16)},
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def rack_placements(db, rack_id=None, asset_id=None):
    return db.execute(
        """SELECT p.asset_id, p.rack_id, p.unit::float8 AS unit, p.height::float8 AS height,
                  p.face, p.full_depth, a.code AS title
           FROM noc.netbox_rack_placement p
           JOIN noc.asset a ON a.id = p.asset_id AND a.deleted_at IS NULL
           JOIN noc.asset r ON r.id = p.rack_id AND r.deleted_at IS NULL
           WHERE (%s::bigint IS NULL OR p.rack_id = %s) AND (%s::bigint IS NULL OR p.asset_id = %s)""",
        (rack_id, rack_id, asset_id, asset_id),
    ).fetchall()


def load_local(db: Connection) -> LocalState:
    source = source_id(db)
    sites = db.execute("SELECT id, code, name, ST_X(geom) AS longitude, ST_Y(geom) AS latitude FROM noc.site WHERE deleted_at IS NULL").fetchall()
    assets = db.execute(
        """SELECT id, code, name, kind, site_id, vendor, model, serial_number, ip_address, template_id, mount_id, slot, slot_count, rack_height_u
           FROM noc.asset WHERE deleted_at IS NULL"""
    ).fetchall()
    ports = db.execute("SELECT id, asset_id, label, kind FROM noc.port").fetchall()
    templates = db.execute("SELECT id, kind, vendor, model, name, deleted_at FROM noc.equipment_template").fetchall()
    objects = db.execute(
        """SELECT object_type, object_id, local_kind, local_id, review_snapshot
           FROM noc.netbox_object WHERE source_id = %s""",
        (source,),
    ).fetchall()
    zabbix = db.execute("SELECT id, code, name FROM noc.zabbix_host WHERE monitored").fetchall()
    return LocalState(
        reserved_codes=[row["code"] for row in db.execute("""SELECT code FROM noc.site WHERE deleted_at IS NOT NULL
            UNION SELECT code FROM noc.asset WHERE deleted_at IS NOT NULL""").fetchall()],
        sites=[dict(row) for row in sites],
        assets=[dict(row) for row in assets],
        ports=[dict(row) for row in ports],
        templates=[dict(row) for row in templates],
        objects={(row["object_type"], int(row["object_id"])): (row["local_kind"], row["local_id"]) for row in objects},
        zabbix_hosts=[dict(row) for row in zabbix],
        review_snapshots={(row["object_type"], int(row["object_id"])): row["review_snapshot"]
                          for row in objects if row.get("review_snapshot")},
        connections={row["id"]: dict(row) for row in db.execute(
            """SELECT id, local_a_port_id, local_b_port_id, kind
               FROM noc.netbox_connection WHERE source_id = %s""", (source,)).fetchall()},
        rack_layouts={row["rack_id"]: dict(row) for row in db.execute(
            "SELECT rack_id, start_unit, descending FROM noc.netbox_rack_layout").fetchall()},
        rack_placements=[dict(row) for row in rack_placements(db)],
    )


def save_preview(db: Connection, parameters: dict[str, Any], plan: Plan, token: str) -> int:
    parameters = {**parameters, "reconcile_stamp": plan.parameters["reconcile_stamp"]}
    row = db.execute(
        """INSERT INTO noc.netbox_preview (source_id, token, parameters, plan, counts)
           VALUES (%s, %s, %s::jsonb, %s::jsonb, %s::jsonb) RETURNING id""",
        (source_id(db), token, json.dumps(parameters), plan.to_json(), json.dumps(plan.counts)),
    ).fetchone()
    return int(row["id"])


def get_preview(db: Connection, preview_id: int) -> dict[str, Any] | None:
    return db.execute("SELECT * FROM noc.netbox_preview WHERE id = %s", (preview_id,)).fetchone()


def list_previews(db: Connection, limit: int = 20) -> list[dict[str, Any]]:
    rows = db.execute(
        """SELECT id, parameters, counts, created_at, applied_at
           FROM noc.netbox_preview ORDER BY id DESC LIMIT %s""",
        (max(1, min(100, int(limit))),),
    ).fetchall()
    return [
        {
            "id": int(row["id"]),
            "parameters": json_value(row["parameters"]) or {},
            "counts": json_value(row["counts"]) or {},
            "created_at": row["created_at"],
            "applied_at": row["applied_at"],
        }
        for row in rows
    ]


def json_value(value: Any) -> Any:
    """Normaliza colunas json/jsonb, que o psycopg 3 devolve já como objetos."""
    return json.loads(value) if isinstance(value, str) else value


def _summary(object_type: str, payload: dict[str, Any]) -> str:
    """Título curto para o painel, sem expor o payload completo."""
    if object_type == "site":
        return _text_or(payload.get("name"), "Site sem nome")
    if object_type == "location":
        return _text_or(payload.get("name"), "Local")
    if object_type == "rack":
        return _text_or(payload.get("name"), "Rack")
    if object_type == "manufacturer":
        return _text_or(payload.get("name"), "Fabricante")
    if object_type == "device_type":
        return _text_or(payload.get("model"), "Modelo")
    if object_type == "device":
        return _text_or(payload.get("name"), "Equipamento")
    if object_type == "interface":
        return _text_or(payload.get("label"), "Interface")
    if object_type == "ip_address":
        return _text_or(payload.get("address"), "IP")
    if object_type == "prefix":
        return _text_or(payload.get("prefix"), "Prefixo")
    if object_type == "vlan":
        return _text_or(payload.get("name"), f"VLAN {payload.get('vid', '')}")
    if object_type == "connection":
        return _text_or(payload.get("name"), "Conexão")
    return object_type


def _text_or(value: Any, fallback: str) -> str:
    return str(value).strip() if value not in (None, "") else fallback


def list_objects(
    db: Connection,
    object_type: str | None = None,
    action: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    """Lista registros já importados ou já vistos, com o vínculo local."""
    limit = max(1, min(500, int(limit)))
    offset = max(0, int(offset))
    where = ["s.code = 'netbox'"]
    params: list[Any] = []
    if object_type:
        where.append("o.object_type = %s")
        params.append(object_type)
    if action:
        where.append("o.last_action = %s")
        params.append(action)
    base = "FROM noc.netbox_object o JOIN noc.integration_source s ON s.id = o.source_id WHERE " + " AND ".join(where)
    total = int(db.execute(f"SELECT count(*) AS total {base}", params).fetchone()["total"])
    rows = db.execute(
        f"SELECT o.object_type, o.object_id, o.local_kind, o.local_id, o.last_action, o.last_seen_at, o.payload {base}"
        " ORDER BY o.object_type, o.object_id LIMIT %s OFFSET %s",
        (*params, limit, offset),
    ).fetchall()
    items = []
    for row in rows:
        payload = json_value(row["payload"]) or {}
        items.append({
            "object_type": row["object_type"],
            "object_id": int(row["object_id"]),
            "local_kind": row["local_kind"],
            "local_id": int(row["local_id"]) if row["local_id"] is not None else None,
            "last_action": row["last_action"],
            "last_seen_at": row["last_seen_at"],
            "summary": _summary(row["object_type"], payload if isinstance(payload, dict) else {}),
        })
    return {"items": items, "total": total, "limit": limit, "offset": offset}


def _record(
    db: Connection,
    source: int,
    item: dict[str, Any],
    action: str,
    local_kind: str | None = None,
    local_id: int | None = None,
) -> None:
    payload = item.get("payload") or {}
    db.execute(
        """INSERT INTO noc.netbox_object
               (source_id, object_type, object_id, payload, fingerprint, local_kind, local_id, last_action, import_owned)
           VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s)
           ON CONFLICT (source_id, object_type, object_id) DO UPDATE
           SET payload = CASE WHEN EXCLUDED.payload = '{}'::jsonb THEN noc.netbox_object.payload ELSE EXCLUDED.payload END,
               fingerprint = CASE WHEN EXCLUDED.payload = '{}'::jsonb THEN noc.netbox_object.fingerprint ELSE EXCLUDED.fingerprint END,
               local_kind = COALESCE(EXCLUDED.local_kind, noc.netbox_object.local_kind),
               local_id = COALESCE(EXCLUDED.local_id, noc.netbox_object.local_id),
               last_seen_at = now(),
               import_owned = CASE
                   WHEN EXCLUDED.import_owned THEN true
                   WHEN EXCLUDED.local_id IS NOT NULL AND
                       (EXCLUDED.local_id IS DISTINCT FROM noc.netbox_object.local_id OR
                        (EXCLUDED.local_kind IS NOT NULL AND EXCLUDED.local_kind IS DISTINCT FROM noc.netbox_object.local_kind))
                   THEN false ELSE noc.netbox_object.import_owned END,
               last_action = EXCLUDED.last_action""",
        (source, item["object_type"], int(item["netbox_id"]), json.dumps(payload, default=str),
         fingerprint(payload), local_kind, local_id, action, action == "created" and local_kind in {"site", "asset", "port"}),
    )


def _local_id(db: Connection, source: int, object_type: str, netbox_id: int | None) -> int | None:
    if netbox_id is None:
        return None
    row = db.execute(
        """SELECT local_id FROM noc.netbox_object
           WHERE source_id = %s AND object_type = %s AND object_id = %s""",
        (source, object_type, int(netbox_id)),
    ).fetchone()
    return int(row["local_id"]) if row and row["local_id"] is not None else None


def _asset_id_for_device(db: Connection, source: int, device_netbox_id: int) -> int | None:
    return _local_id(db, source, "device", device_netbox_id)


def _sync_rack_layout(db, source, local_id, payload):
    rack = db.execute(
        "SELECT kind, site_id, slot_count FROM noc.asset WHERE id = %s AND deleted_at IS NULL", (local_id,),
    ).fetchone()
    site_id = _local_id(db, source, "site", payload["site_netbox_id"])
    if not rack or rack["kind"] != "rack" or rack["site_id"] != site_id or rack["slot_count"] != payload["u_height"]:
        raise RuntimeError("O rack local mudou. Crie uma nova prévia de importação.")
    start = payload["start_unit"]
    if any(p["unit"] is not None and (p["unit"] < start or p["unit"] + p["height"] > start + rack["slot_count"])
           for p in rack_placements(db, rack_id=local_id)):
        raise RuntimeError("A nova numeração do rack conflita com uma montagem já importada.")
    db.execute(
        """INSERT INTO noc.netbox_rack_layout (rack_id, start_unit, descending) VALUES (%s, %s, %s)
           ON CONFLICT (rack_id) DO UPDATE SET start_unit = EXCLUDED.start_unit, descending = EXCLUDED.descending""",
        (local_id, start, payload["descending"]),
    )


def _sync_rack_placement(db, source, item):
    payload = item["payload"]
    aid = _local_id(db, source, "device", item["netbox_id"])
    asset = db.execute(
        "SELECT id, kind, site_id, mount_id, slot, rack_height_u FROM noc.asset WHERE id = %s AND deleted_at IS NULL", (aid,),
    ).fetchone()
    if not asset:
        raise RuntimeError("Equipamento do rack indisponível. Gere uma nova prévia.")
    current = next(iter(rack_placements(db, asset_id=aid)), None)
    keys = ("rack_id", "unit", "height", "face", "full_depth")
    expected = payload.get("expected")
    if (current is None) != (expected is None) or (current and any(current[k] != expected[k] for k in keys)):
        raise RuntimeError("A posição do equipamento mudou depois da prévia. Gere uma nova análise.")
    if payload["rack_netbox_id"] is None:
        db.execute("DELETE FROM noc.netbox_rack_placement WHERE asset_id = %s", (aid,))
        return
    rid = _local_id(db, source, "rack", payload["rack_netbox_id"])
    rack = db.execute(
        """SELECT r.site_id, r.slot_count, d.start_unit FROM noc.asset r JOIN noc.netbox_rack_layout d ON d.rack_id = r.id
           WHERE r.kind = 'rack' AND r.deleted_at IS NULL AND r.id = %s""", (rid,),
    ).fetchone()
    if not rack or asset["kind"] == "rack" or asset["site_id"] != rack["site_id"]:
        raise RuntimeError("Rack e equipamento precisam estar ativos no mesmo POP. Gere uma nova prévia.")
    unit = payload["unit"]
    height = payload["height"]
    if unit is not None and (unit < rack["start_unit"] or unit + height > rack["start_unit"] + rack["slot_count"]):
        raise RuntimeError("A posição deixou de caber no rack. Gere uma nova prévia.")
    if asset["mount_id"] is not None and (asset["mount_id"] != rid or asset["slot"] != unit or height != (asset["rack_height_u"] or 1)):
        raise RuntimeError("A montagem manual mudou ou não corresponde ao NetBox.")
    manual = db.execute(
        """SELECT id AS asset_id, slot AS unit, COALESCE(rack_height_u,1) AS height, 'front' AS face, true AS full_depth
           FROM noc.asset WHERE mount_id = %s AND slot IS NOT NULL AND deleted_at IS NULL""", (rid,),
    ).fetchall()
    if any(p["asset_id"] != aid and overlaps(p, payload) for p in (*rack_placements(db, rack_id=rid), *manual)):
        raise RuntimeError("A posição já está ocupada no rack. Gere uma nova prévia.")
    db.execute(
        """INSERT INTO noc.netbox_rack_placement (asset_id, rack_id, unit, height, face, full_depth)
           VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (asset_id) DO UPDATE SET
             rack_id = EXCLUDED.rack_id, unit = EXCLUDED.unit, height = EXCLUDED.height,
             face = EXCLUDED.face, full_depth = EXCLUDED.full_depth""",
        (aid, rid, unit, height, payload["face"], payload["full_depth"]),
    )


def _apply_create(db: Connection, source: int, item: dict[str, Any]) -> int:
    object_type = item["object_type"]
    payload = item.get("payload") or {}
    local_kind: str | None
    local_id: int | None

    if object_type == "device_type" and payload.get("catalog_kind"):
        local_id = payload.get("local_template_id")
        if local_id is None:
            row = db.execute(
                """INSERT INTO noc.equipment_template (kind, name, vendor, model, ports, rack_height_u)
                   VALUES (%s, %s, %s, %s, %s::jsonb, %s) RETURNING id""",
                (payload["catalog_kind"], payload["catalog_name"], payload["manufacturer"],
                 payload["model"], json.dumps(payload["ports"]), payload.get("rack_height_u")),
            ).fetchone()
            local_id = int(row["id"])
        local_kind = "equipment_template"
    elif object_type == "site":
        row = db.execute(
            """INSERT INTO noc.site (code, name, geom)
               VALUES (%s, %s, ST_SetSRID(ST_MakePoint(%s, %s), 4326)) RETURNING id""",
            (payload["code"], payload["name"], payload["longitude"], payload["latitude"]),
        ).fetchone()
        local_kind, local_id = "site", int(row["id"])
    elif object_type in ("device", "rack"):
        site_netbox_id = payload.get("site_netbox_id")
        site_netbox_id = int(site_netbox_id) if site_netbox_id is not None else None
        site_id = _local_id(db, source, "site", site_netbox_id) if site_netbox_id is not None else None
        if site_id is None:
            raise RuntimeError("POP do equipamento ainda não foi importado.")
        template_id = payload.get("template_id")
        if template_id is None and payload.get("template_netbox_id"):
            candidate = db.execute(
                """SELECT e.id FROM noc.netbox_object o JOIN noc.equipment_template e ON e.id = o.local_id
                   WHERE o.source_id = %s AND o.object_type = 'device_type' AND o.object_id = %s
                     AND o.local_kind = 'equipment_template' AND e.deleted_at IS NULL AND e.kind = %s
                     AND lower(btrim(e.vendor)) = lower(btrim(%s)) AND lower(btrim(e.model)) = lower(btrim(%s))""",
                (source, payload["template_netbox_id"], payload["kind"], payload["vendor"], payload["model"]),
            ).fetchone()
            template_id = candidate["id"] if candidate else None
        row = db.execute(
            """INSERT INTO noc.asset
                   (code, name, kind, site_id, vendor, model, serial_number, ip_address,
                    template_id, capacity, slot_count, geom)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                       ST_SetSRID(ST_MakePoint(%s, %s), 4326))
               RETURNING id""",
            (
                payload["code"], payload.get("name") or payload["code"], payload["kind"], site_id,
                payload.get("vendor"), payload.get("model"), payload.get("serial_number"),
                payload.get("ip_address"), template_id,
                payload.get("capacity"), payload.get("slot_count"),
                payload["longitude"], payload["latitude"],
            ),
        ).fetchone()
        local_kind, local_id = "asset", int(row["id"])
        if object_type == "rack":
            _sync_rack_layout(db, source, local_id, payload)
    elif object_type == "interface":
        asset_id = _asset_id_for_device(db, source, int(payload["device_netbox_id"]))
        if asset_id is None:
            raise RuntimeError("Equipamento do dispositivo ainda não foi importado.")
        row = db.execute(
            "INSERT INTO noc.port (asset_id, label, kind) VALUES (%s, %s, %s) RETURNING id",
            (asset_id, payload["label"], payload["kind"]),
        ).fetchone()
        local_kind, local_id = "port", int(row["id"])
    elif object_type == "ip_address":
        asset_id = _asset_id_for_device(db, source, int(payload["device_netbox_id"]))
        if asset_id is None:
            raise RuntimeError("Equipamento do endereço IP ainda não foi importado.")
        interface_netbox_id = payload.get("interface_netbox_id")
        port_id = (_local_id(db, source, "interface", int(interface_netbox_id))
                   if interface_netbox_id is not None else None)
        row = db.execute(
            """INSERT INTO noc.netbox_ip_address
                   (source_id, object_id, address, asset_id, port_id, payload)
               VALUES (%s, %s, %s::inet, %s, %s, %s::jsonb) RETURNING id""",
            (source, int(item["netbox_id"]), payload["address"], asset_id, port_id,
             json.dumps(payload, default=str)),
        ).fetchone()
        local_kind, local_id = "netbox_ip_address", int(row["id"])
        if asset_id is not None and payload.get("address"):
            db.execute("UPDATE noc.asset SET ip_address = host(%s::inet)::inet WHERE id = %s AND ip_address IS NULL",
                       (payload["address"], asset_id))
    elif object_type == "prefix":
        row = db.execute(
            """INSERT INTO noc.netbox_prefix
                   (source_id, object_id, prefix, version, scope, vlan_id, payload)
               VALUES (%s, %s, %s::cidr, %s, %s, %s, %s::jsonb) RETURNING id""",
            (source, int(item["netbox_id"]), payload["prefix"], int(payload.get("version") or 4),
             payload.get("scope") or None, payload.get("vlan_id"), json.dumps(payload, default=str)),
        ).fetchone()
        local_kind, local_id = "netbox_prefix", int(row["id"])
    elif object_type == "vlan":
        row = db.execute(
            """INSERT INTO noc.netbox_vlan (source_id, object_id, vid, name, scope, payload)
               VALUES (%s, %s, %s, %s, %s, %s::jsonb) RETURNING id""",
            (source, int(item["netbox_id"]), int(payload["vid"]), payload.get("name") or "",
             payload.get("scope") or None, json.dumps(payload, default=str)),
        ).fetchone()
        local_kind, local_id = "netbox_vlan", int(row["id"])
    elif object_type == "connection":
        a = _local_id(db, source, "interface", int(payload["a_interface_netbox_id"]))
        b = _local_id(db, source, "interface", int(payload["b_interface_netbox_id"]))
        if a is None or b is None:
            raise RuntimeError("Interfaces da conexão ainda não estão locais.")
        row = db.execute(
            """INSERT INTO noc.netbox_connection
                   (source_id, object_id, local_a_port_id, local_b_port_id, kind, payload)
               VALUES (%s, %s, %s, %s, %s, %s::jsonb) RETURNING id""",
            (source, int(item["netbox_id"]), a, b, payload.get("kind"), json.dumps(payload, default=str)),
        ).fetchone()
        local_kind, local_id = "netbox_connection", int(row["id"])
    else:
        # Fabricantes, tipos de equipamento, locais e outros registros de integração.
        row = db.execute(
            "INSERT INTO noc.netbox_object (source_id, object_type, object_id, payload, fingerprint) "
            "VALUES (%s, %s, %s, %s::jsonb, %s) RETURNING id",
            (source, object_type, int(item["netbox_id"]), json.dumps(payload, default=str), fingerprint(payload)),
        ).fetchone()
        local_kind, local_id = None, int(row["id"])

    _record(db, source, item, "created", local_kind, local_id)
    return local_id


def _apply_update(db: Connection, source: int, item: dict[str, Any]) -> int | None:
    if item["object_type"] == "site":
        local_id = int(item["local_id"])
        payload = item["payload"]
        row = db.execute(
            """UPDATE noc.site SET geom = ST_SetSRID(ST_MakePoint(%s, %s), 4326)
               WHERE id = %s AND geom IS NULL AND deleted_at IS NULL RETURNING id""",
            (payload["longitude"], payload["latitude"], local_id),
        ).fetchone()
        if row is None:
            raise RuntimeError("A localização do POP mudou. Gere nova prévia.")
        _record(db, source, item, "updated", "site", local_id)
        return local_id
    if item["object_type"] == "device_type":
        return _apply_create(db, source, item)
    if item["object_type"] == "rack":
        local_id = int(item["local_id"])
        _sync_rack_layout(db, source, local_id, item["payload"])
        _record(db, source, item, "updated", "asset", local_id)
        return local_id
    fields = dict(item.get("fields") or {})
    if "template_netbox_id" in fields:
        template_id = db.execute(
            """SELECT e.id FROM noc.netbox_object o JOIN noc.equipment_template e ON e.id = o.local_id
               JOIN noc.asset a ON a.id = %s AND a.kind = e.kind
               WHERE o.source_id = %s AND o.object_type = 'device_type' AND o.object_id = %s
                 AND o.local_kind = 'equipment_template' AND e.deleted_at IS NULL
                 AND lower(btrim(e.vendor)) = lower(btrim(a.vendor))
                 AND lower(btrim(e.model)) = lower(btrim(a.model))""",
            (item["local_id"], source, fields.pop("template_netbox_id")),
        ).fetchone()
        if not template_id:
            raise RuntimeError("O modelo local não corresponde ao equipamento. Gere nova prévia.")
        fields["template_id"] = template_id["id"]
    if not fields:
        _record(db, source, item, "skipped", None, item.get("local_id"))
        return item.get("local_id")
    local_id = item.get("local_id")
    if local_id is None:
        raise RuntimeError("Registro de atualização sem id local.")
    assignments = []
    params: list[Any] = []
    for column in ("serial_number", "ip_address", "template_id"):
        if column in fields:
            assignments.append(f"{column} = COALESCE({column}, %s)")
            params.append(fields[column])
    if not assignments:
        return int(local_id)
    params.append(int(local_id))
    db.execute(f"UPDATE noc.asset SET {', '.join(assignments)} WHERE id = %s", params)
    _record(db, source, item, "updated", "asset", int(local_id))
    return int(local_id)


_LOCAL_KIND = {"site": "site", "rack": "asset", "device": "asset", "interface": "port"}


def validate_confirmation(preview, token):
    if preview is None:
        raise LookupError("Prévia não encontrada.")
    if preview["applied_at"] is not None:
        raise RuntimeError("Esta prévia já foi aplicada.")
    if token != preview["token"]:
        raise PermissionError("Token de confirmação diferente da prévia.")
    if preview["created_at"] is None or preview["created_at"] < datetime.now(timezone.utc) - timedelta(hours=24):
        raise RuntimeError("Esta prévia expirou. Gere uma nova análise.")

def apply_preview(db: Connection, preview_id: int, token: str, *, remote_recheck=None) -> dict[str, Any]:
    # Do not hold a local write lock while communicating with the source.
    if remote_recheck is not None:
        found = get_preview(db, preview_id)
        validate_confirmation(found, token)
        parameters = json_value(found.get("parameters")) or {}
        if parameters.get("review", {}).get("location_blocked"):
            raise RuntimeError("Informe latitude e longitude dos POPs no NetBox e gere nova análise.")
        if parameters.get("review", {}).get("blocked"):
            raise RuntimeError("Há divergência entre cadastros. Revise os vínculos e gere um novo lote.")
        remote_recheck(parameters)
    db.execute("SET LOCAL lock_timeout = '5s'")
    preview = db.execute("SELECT * FROM noc.netbox_preview WHERE id = %s FOR UPDATE", (preview_id,)).fetchone()
    validate_confirmation(preview, token)
    source = source_id(db)
    items = json_value(preview["plan"])
    if not isinstance(items, list):
        raise RuntimeError("A prévia armazenada tem conteúdo inválido.")
    params = json_value(preview.get("parameters")) or {}
    if params.get("review", {}).get("location_blocked") or any(
        item.get("object_type") == "site" and "sem_coordenadas" in item.get("conflicts", [])
        or item.get("object_type") in {"site", "rack", "device"} and item.get("action") == "create"
        and _site_coordinates(item.get("payload") or {}) is None
        for item in items
    ):
        raise RuntimeError("Informe latitude e longitude dos POPs no NetBox e gere nova análise.")
    if params.get("review", {}).get("blocked"):
        raise RuntimeError("Há divergência entre cadastros. Revise os vínculos e gere um novo lote sem conflito de identidade.")
    if params.get("remote_stamp") and remote_recheck is None:
        raise RuntimeError("Não foi possível reconfirmar a leitura do NetBox.")
    stamp = params.get("reconcile_stamp")
    if not isinstance(stamp, str):
        raise RuntimeError("Prévia anterior à conciliação. Gere uma nova análise.")
    lock_topology(db)
    # Serialize identity adoption against manual edits and other import applies.
    db.execute("LOCK TABLE noc.site, noc.asset, noc.port, noc.equipment_template IN SHARE ROW EXCLUSIVE MODE")
    if reconcile_stamp(load_local(db)) != stamp:
        raise RuntimeError("O inventário mudou depois da prévia. Gere uma nova análise.")
    counts = {"create": 0, "update": 0, "skip": 0, "conflict": 0}
    for item in items:
        action = item["action"]
        review = item.get("review") or {}
        if review.get("state") in ("missing", "outside_scope"):
            counts["skip"] += 1
            continue
        if item["object_type"] == "rack_placement":
            if action in ("create", "update"):
                _sync_rack_placement(db, source, item)
            counts[action] += 1
            continue
        if action == "create":
            _apply_create(db, source, item)
            counts["create"] += 1
        elif action == "update":
            _apply_update(db, source, item)
            counts["update"] += 1
        elif action == "skip":
            local_id = item.get("local_id")
            # No mapping for skipped items with records missing. A later corrected
            # inventory may make them importable. Keep record-only metadata.
            if local_id is not None or item["object_type"] in ("manufacturer", "device_type", "location"):
                _record(db, source, item, "skipped", _LOCAL_KIND.get(item["object_type"]), local_id)
            counts["skip"] += 1
        else:
            _record(db, source, item, "conflict", None, None)
            counts["conflict"] += 1
    if params.get("remote_stamp"):
        # Only a confirmed application advances the baseline, and only for
        # linked records actually seen and safe in this plan.
        physical = project_local(load_local(db))
        for item in items:
            review = item.get("review") or {}
            key = (item["object_type"], item["netbox_id"])
            if (item["action"] == "conflict" or key not in physical
                or (review.get("state") != "new" and not review.get("pending"))):
                continue
            snapshot = {"version": VERSION, "origin": params["origin"],
                        "remote": review["remote"], "local": physical[key], "sites": review["sites"]}
            db.execute("""UPDATE noc.netbox_object SET review_snapshot = %s::jsonb
                          WHERE source_id=%s AND object_type=%s AND object_id=%s""",
                       (json.dumps(snapshot), source, *key))
    db.execute(
        "UPDATE noc.netbox_preview SET applied_at = now() WHERE id = %s",
        (preview_id,),
    )
    return {"preview_id": int(preview["id"]), "counts": counts}