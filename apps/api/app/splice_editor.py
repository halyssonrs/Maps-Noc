from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import Field, StringConstraints, model_validator

from .cable_details import validate_fiber_endpoints
from .db import database
from .optical_sandbox import Component, Scenario, calculate, splitter_component
from .schemas import Code, InventoryModel, Key, LinkCreate, Name
from .topology import lock_topology, read_port, trace_steps, validate_link

router = APIRouter(prefix="/api/v1/inventory/splice-editor", tags=["Editor de fusões"])
Database = Annotated[Connection, Depends(database, scope="function")]
ClientId = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
NodeKey = Annotated[str, StringConstraints(pattern=r"^(box|[ac]:[1-9][0-9]*|new:[a-zA-Z0-9_-]{1,64})$")]
Axis = Annotated[float, Field(ge=-100000, le=100000, allow_inf_nan=False)]


class Position(InventoryModel):
    x: Axis
    y: Axis


class SplitterProfile(InventoryModel):
    mode: Literal["balanced", "unbalanced", "custom"]
    outputs: Annotated[int, Field(ge=2, le=128)]
    shares: Annotated[list[Annotated[float, Field(gt=0, lt=100, allow_inf_nan=False)]], Field(max_length=128)] = Field(default_factory=list)
    excess_db: Annotated[float, Field(ge=0, le=20, allow_inf_nan=False)] | None = 0.5

    insertion_db: Annotated[list[Annotated[float, Field(ge=0, le=60, allow_inf_nan=False)] | None], Field(max_length=128)] | None = None

    def stored(self):
        # Preserve the shape of older profiles when there is no insertion data.
        return self.model_dump(exclude={"insertion_db"} if self.insertion_db is None else set())

    @model_validator(mode="after")
    def validate_shares(self):
        if self.mode == "balanced":
            self.shares = [100 / self.outputs] * self.outputs
        elif len(self.shares) != self.outputs or abs(sum(self.shares) - 100) > 0.001:
            raise ValueError("Informe a parcela de cada saída. A soma precisa ser 100%.")
        elif self.mode == "unbalanced" and len(set(self.shares)) == 1:
            raise ValueError("Um splitter desbalanceado deve ter parcelas diferentes.")
        if self.insertion_db is not None:
            if len(self.insertion_db) != self.outputs:
                raise ValueError("Informe uma perda de inserção por saída (ou deixe a saída sem valor).")
            # Passive splitter cannot produce optical power. Allow slight rounding.
            fractions = [10 ** (-value / 10) if value is not None else
                         self.shares[index] / 100 * 10 ** (-(self.excess_db if self.excess_db is not None else .5) / 10)
                         for index, value in enumerate(self.insertion_db)]
            if sum(fractions) > 1.001:
                raise ValueError("As perdas de inserção informadas excedem a potência de entrada do splitter.")
        return self


def catalog_profile(spec):
    if spec["inputs"] != 1:
        return None
    return SplitterProfile(mode="unbalanced" if spec["shares"] else "balanced",
                           outputs=spec["outputs"], shares=spec["shares"], excess_db=None)


class Add(InventoryModel):
    op: Literal["add"]
    client_id: ClientId
    code: Code
    template_id: Key | None = None
    name: Name
    profile: SplitterProfile


class Edit(InventoryModel):
    op: Literal["edit"]
    asset_id: Key
    name: Name
    profile: SplitterProfile


class Archive(InventoryModel):
    op: Literal["archive"]
    asset_id: Key


class Remove(InventoryModel):
    op: Literal["remove"]
    edge_id: Key


class PortEnd(InventoryModel):
    kind: Literal["port"]
    port_id: Key


class DraftEnd(InventoryModel):
    kind: Literal["draft"]
    client_id: ClientId
    index: Annotated[int, Field(ge=0, le=128)]


class FiberEnd(InventoryModel):
    kind: Literal["fiber"]
    fiber_id: Key
    remote_port_id: Key | None = None
    remote_pending: bool = False

    @model_validator(mode="after")
    def one_remote(self):
        if self.remote_pending and self.remote_port_id is not None:
            raise ValueError("Escolha uma porta remota ou deixe a fibra sem terminação, não as duas.")
        return self


End = Annotated[PortEnd | DraftEnd | FiberEnd, Field(discriminator="kind")]


class Connect(InventoryModel):
    op: Literal["connect"]
    source: End
    target: End


Action = Annotated[Add | Edit | Archive | Remove | Connect, Field(discriminator="op")]


class Save(InventoryModel):
    revision: Annotated[str, StringConstraints(pattern=r"^[0-9]+:[0-9]+$")]
    actions: Annotated[list[Action], Field(max_length=200)]
    positions: Annotated[dict[NodeKey, Position], Field(max_length=500)]


DIO_KINDS = ("dio", "odf")


def enclosure(db, enclosure_id):
    row = db.execute("SELECT kind FROM noc.asset WHERE id = %s AND kind IN ('cto', 'splice', 'dio', 'odf') AND deleted_at IS NULL",
                     (enclosure_id,)).fetchone()
    if not row:
        raise HTTPException(404, "CTO, caixa de emenda ou DIO/ODF não encontrado.")
    return row["kind"]


def revision(db, enclosure_id):
    row = db.execute("""SELECT COALESCE(max(r.id), 0) AS top,
                              COALESCE((SELECT revision FROM noc.splice_layout WHERE enclosure_id = %s), 0) AS layout
                       FROM noc.inventory_revision r""", (enclosure_id,)).fetchone()
    return f'{row["top"]}:{row["layout"]}'


@router.get("/{enclosure_id}")
def get_editor(enclosure_id: Key, db: Database):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    enclosure(db, enclosure_id)
    row = db.execute("SELECT positions FROM noc.splice_layout WHERE enclosure_id = %s", (enclosure_id,)).fetchone()
    return {"revision": revision(db, enclosure_id), "positions": row["positions"] if row else {}}


def in_box(port, enclosure_id):
    return port["asset_id"] == enclosure_id or port["mount_id"] == enclosure_id


def child_splitter(db, box_id, asset_id):
    if not db.execute("SELECT id FROM noc.asset WHERE id = %s AND mount_id = %s AND kind = 'splitter' AND deleted_at IS NULL",
                      (asset_id, box_id)).fetchone():
        raise HTTPException(422, "Selecione um splitter interno desta caixa.")


def add_splitter(db, box_id, action):
    if action.template_id is not None:
        row = db.execute(
            """SELECT splitter_catalog FROM noc.equipment_template
               WHERE id = %s AND kind = 'splitter' AND deleted_at IS NULL FOR SHARE""",
            (action.template_id,),
        ).fetchone()
        spec = catalog_profile(row["splitter_catalog"]) if row and row["splitter_catalog"] else None
        if not spec or (spec.mode, spec.outputs, spec.shares) != (action.profile.mode, action.profile.outputs, action.profile.shares):
            raise HTTPException(422, "Escolha um perfil de splitter com uma entrada e divisão compatível com o catálogo.")
    asset = db.execute(
        """INSERT INTO noc.asset (code, name, kind, site_id, mount_id, geom, project_id, splitter_profile, template_id)
           SELECT %s, %s, 'splitter', site_id, id, geom, project_id, %s, %s FROM noc.asset WHERE id = %s RETURNING id""",
        (action.code, action.name, Jsonb(action.profile.stored()), action.template_id, box_id),
    ).fetchone()["id"]
    ports = db.execute(
        """INSERT INTO noc.port (asset_id, label, kind, direction)
           SELECT %s, CASE WHEN n = 0 THEN 'IN' ELSE 'OUT-' || n END, 'optical', CASE WHEN n = 0 THEN 'in' ELSE 'out' END
           FROM generate_series(0, %s) n RETURNING id, label""", (asset, action.profile.outputs),
    ).fetchall()
    ids = {int(row["label"][4:]) if row["label"] != "IN" else 0: row["id"] for row in ports}
    db.execute("""INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind)
                   SELECT %s, id, 'split' FROM unnest(%s::bigint[]) ids(id)""",
               (ids[0], [ids[index] for index in range(1, len(ids))]))
    return asset, ids


def archive_splitter(db, box_id, asset_id):
    child_splitter(db, box_id, asset_id)
    if db.execute(
        """SELECT 1 FROM noc.optical_edge e JOIN noc.port p ON p.id IN (e.upstream_port_id, e.downstream_port_id)
            WHERE p.asset_id = %s AND e.kind <> 'split'
           UNION ALL SELECT 1 FROM noc.cable WHERE %s IN (origin_asset_id, destination_asset_id)
           UNION ALL SELECT 1 FROM noc.asset WHERE mount_id = %s AND deleted_at IS NULL
           UNION ALL SELECT 1 FROM noc.external_reference WHERE asset_id = %s LIMIT 1""", (asset_id,) * 4,
    ).fetchone():
        raise HTTPException(409, "Desconecte as fibras e remova as dependências antes de arquivar o splitter.")
    db.execute("UPDATE noc.asset SET deleted_at = now() WHERE id = %s", (asset_id,))


def fiber_record(db, end):
    row = db.execute(
        """SELECT f.cable_id, f.inventory_state, c.origin_asset_id, c.destination_asset_id,
                  e.id AS edge_id, e.upstream_port_id, e.downstream_port_id
           FROM noc.fiber f JOIN noc.cable c ON c.id = f.cable_id AND c.deleted_at IS NULL
           LEFT JOIN noc.optical_edge e ON e.fiber_id = f.id WHERE f.id = %s""", (end.fiber_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, "Fibra não encontrada.")
    if row["inventory_state"] != "free":
        raise HTTPException(409, "A fibra está reservada ou em manutenção.")
    return row


def insert_link(db, up, down, *, fiber=None, box=None, splice=(None, None)):
    kind = "fiber" if fiber else "patch"
    link = LinkCreate(upstream_port_id=up, downstream_port_id=down, kind=kind, fiber_id=fiber)
    validate_link(db, link, enclosure_id=box)
    if fiber:
        validate_fiber_endpoints(db, fiber, up, down, enclosure_id=box)
    return db.execute(
        """INSERT INTO noc.optical_edge (upstream_port_id, downstream_port_id, kind, fiber_id, splice_in_edge_id, splice_out_edge_id)
           VALUES (%s, %s, %s, %s, %s, %s) RETURNING id""", (up, down, kind, fiber, *splice),
    ).fetchone()["id"]


def pending_remote_port(db, box_id, end, asset_id, incoming):
    # Only a registered passive termination can stand for an unconnected far end.
    # This is a virtual fiber endpoint, never a fabricated equipment interface.
    if asset_id is None or not db.execute(
        """SELECT 1 FROM noc.asset WHERE id = %s AND id <> %s
           AND kind IN ('cto', 'splice', 'dio', 'odf') AND deleted_at IS NULL
           AND mount_id IS DISTINCT FROM %s""", (asset_id, box_id, box_id),
    ).fetchone():
        raise HTTPException(422, "A ponta remota deve estar cadastrada em uma caixa ou DIO/ODF distinto; para OLT/ONU selecione a porta real.")
    direction = "out" if incoming else "in"
    return db.execute(
        """INSERT INTO noc.port (asset_id, label, kind, direction, editor_fiber_id)
           VALUES (%s, %s, 'optical', %s, %s)
           ON CONFLICT (asset_id, editor_fiber_id, direction) WHERE editor_fiber_id IS NOT NULL
           DO UPDATE SET editor_fiber_id = excluded.editor_fiber_id RETURNING id""",
        (asset_id, f"Fibra {end.fiber_id} · {direction}", direction, end.fiber_id),
    ).fetchone()["id"]


def fiber_terminal(db, box_id, end, incoming, direct_port=None, *, panel=False):
    fiber = fiber_record(db, end)
    if fiber["edge_id"]:
        local = fiber["downstream_port_id" if incoming else "upstream_port_id"]
        local_port = read_port(db, local)
        if not in_box(local_port, box_id):
            raise HTTPException(422, "A extremidade da fibra não pertence a esta caixa.")
        if panel and (local_port["asset_id"] != box_id or local_port["editor_fiber_id"] != end.fiber_id):
            raise HTTPException(422, "Essa fibra já termina em uma posição do DIO/ODF. A fusão entre cabos exige pontas sem pigtail neste painel.")
        return local, fiber["edge_id"], fiber["cable_id"], False
    declared = fiber["destination_asset_id" if incoming else "origin_asset_id"]
    remote = end.remote_port_id
    if panel and declared != box_id:
        raise HTTPException(422, "Vincule a ponta deste cabo ao DIO/ODF correto antes da fusão.")
    if declared is None or (declared != box_id and not db.execute(
        "SELECT 1 FROM noc.asset WHERE id = %s AND mount_id = %s AND deleted_at IS NULL", (declared, box_id),
    ).fetchone()):
        raise HTTPException(422, "Cadastre esta caixa na extremidade correta do cabo antes de conectar a fibra livre.")
    if end.remote_pending:
        remote = pending_remote_port(db, box_id, end, fiber["origin_asset_id" if incoming else "destination_asset_id"], incoming)
    remote_port = read_port(db, remote) if remote else None
    if (not remote_port or remote_port["kind"] not in ("pon", "optical") or in_box(remote_port, box_id)
            or remote_port["editor_fiber_id"] not in (None, end.fiber_id)):
        raise HTTPException(422, "Selecione a porta remota da fibra fora desta caixa.")
    direction = "in" if incoming else "out"
    existing = db.execute("""SELECT p.id FROM noc.port p WHERE p.asset_id=%s AND p.editor_fiber_id=%s AND p.direction=%s
                             AND EXISTS (SELECT 1 FROM noc.optical_edge e WHERE e.continuous
                                 AND p.id IN (e.upstream_port_id,e.downstream_port_id))""",
                          (box_id,end.fiber_id,direction)).fetchone() if direct_port else None
    local = existing["id"] if existing else (direct_port["id"] if direct_port and direct_port["direction"] == direction else None)
    added_direct = local is not None and existing is None
    if local is None:
        port = db.execute(
            """INSERT INTO noc.port (asset_id, label, kind, direction, editor_fiber_id)
               VALUES (%s, %s, 'optical', %s, %s)
               ON CONFLICT (asset_id, editor_fiber_id, direction) WHERE editor_fiber_id IS NOT NULL
               DO UPDATE SET editor_fiber_id = excluded.editor_fiber_id RETURNING id""",
            (box_id, f"Fibra {end.fiber_id} · {direction}", direction, end.fiber_id),
        ).fetchone()
        local = port["id"]
    up, down = (remote, local) if incoming else (local, remote)
    edge = insert_link(db, up, down, fiber=end.fiber_id, box=box_id)
    return local, edge, fiber["cable_id"], added_direct


def connect(db, box_id, action, draft, *, panel=False):
    if panel and not all(isinstance(end, FiberEnd) for end in (action.source, action.target)):
        raise HTTPException(422, "No DIO/ODF, o editor só registra fusões entre dois cabos. Use o painel do DIO para terminar no pigtail.")
    def port(end):
        if isinstance(end, FiberEnd):
            return None
        key = end.port_id if isinstance(end, PortEnd) else draft.get(end.client_id, (None, {}))[1].get(end.index)
        if key is None:
            raise HTTPException(422, "Porta de splitter pendente não encontrada.")
        row = read_port(db, key)
        if not in_box(row, box_id) or row["kind"] != "optical" or row["editor_fiber_id"] is not None:
            raise HTTPException(422, "Selecione apenas portas ópticas desta caixa.")
        return row

    source, target = port(action.source), port(action.target)
    up = (source["id"], None, None, False) if source else fiber_terminal(db, box_id, action.source, True, target, panel=panel)
    down = (target["id"], None, None, False) if target else fiber_terminal(db, box_id, action.target, False, source, panel=panel)
    if up[3] or down[3]:
        return
    if up[2] is not None and up[2] == down[2]:
        raise HTTPException(422, "Use fibras de cabos distintos em uma fusão.")
    if up[0] == down[0]:
        raise HTTPException(422, "A ligação precisa de duas portas distintas.")
    insert_link(db, up[0], down[0], box=box_id, splice=(up[1], down[1]) if up[1] and down[1] else (None, None))


@router.post("/{enclosure_id}")
def save_editor(enclosure_id: Key, data: Save, db: Database):
    lock_topology(db)
    panel = enclosure(db, enclosure_id) in DIO_KINDS
    if data.revision != revision(db, enclosure_id):
        raise HTTPException(409, "O inventário mudou. Recarregue o editor antes de salvar.")
    draft = {}
    archived = set()
    for action in data.actions:
        if panel and not isinstance(action, (Connect, Remove)):
            raise HTTPException(422, "Não é possível adicionar ou alterar splitters neste diagrama do DIO/ODF.")
        if isinstance(action, Add):
            if action.client_id in draft:
                raise HTTPException(422, "Splitter pendente repetido.")
            draft[action.client_id] = add_splitter(db, enclosure_id, action)
        elif isinstance(action, Edit):
            child_splitter(db, enclosure_id, action.asset_id)
            ports = db.execute("SELECT label, direction FROM noc.port WHERE asset_id = %s AND kind = 'optical'",
                               (action.asset_id,)).fetchall()
            if sum(port["direction"] == "in" for port in ports) != 1:
                raise HTTPException(422, "A edição da divisão óptica exige um splitter com uma entrada.")
            output_labels = {port["label"] for port in ports if port["direction"] == "out"}
            if output_labels != {f"OUT-{index}" for index in range(1, action.profile.outputs + 1)}:
                raise HTTPException(422, "A edição do perfil preserva o número e os rótulos das saídas registradas.")
            db.execute("UPDATE noc.asset SET name = %s, splitter_profile = %s WHERE id = %s",
                       (action.name, Jsonb(action.profile.stored()), action.asset_id))
        elif isinstance(action, Archive):
            archive_splitter(db, enclosure_id, action.asset_id)
            archived.add(f"a:{action.asset_id}")
        elif isinstance(action, Remove):
            edge = db.execute(
                "SELECT kind, upstream_port_id, downstream_port_id, splice_in_edge_id, splice_out_edge_id "
                "FROM noc.optical_edge WHERE id = %s", (action.edge_id,)
            ).fetchone()
            if not edge or edge["kind"] == "split" or not any(
                in_box(read_port(db, edge[field]), enclosure_id) for field in ("upstream_port_id", "downstream_port_id")
            ):
                raise HTTPException(422, "A ligação não pertence ao diagrama editável desta caixa.")
            if panel and (not edge["splice_in_edge_id"] or not edge["splice_out_edge_id"] or not all(
                port["asset_id"] == enclosure_id and port["editor_fiber_id"] is not None
                for port in (read_port(db, edge[field]) for field in ("upstream_port_id", "downstream_port_id"))
            )):
                raise HTTPException(422, "Só é possível remover fusões neste diagrama; posições e cordões são preservados.")
            db.execute("DELETE FROM noc.optical_edge WHERE id = %s", (action.edge_id,))
        else:
            connect(db, enclosure_id, action, draft, panel=panel)
    positions = {}
    for key, position in data.positions.items():
        if key in archived:
            continue
        if key.startswith("new:"):
            client = key[4:]
            if client not in draft:
                raise HTTPException(422, "Posição de splitter pendente não encontrado.")
            key = f"a:{draft[client][0]}"
        positions[key] = position.model_dump()
    db.execute(
        """INSERT INTO noc.splice_layout (enclosure_id, positions) VALUES (%s, %s)
           ON CONFLICT (enclosure_id) DO UPDATE SET positions = excluded.positions, revision = noc.splice_layout.revision + 1""",
        (enclosure_id, Jsonb(positions)),
    )
    return {"revision": revision(db, enclosure_id), "positions": positions}


@router.get("/{enclosure_id}/path/{port_id}")
def optical_path(enclosure_id: Key, port_id: Key, db: Database):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    enclosure(db, enclosure_id)
    if not in_box(read_port(db, port_id), enclosure_id):
        raise HTTPException(422, "A porta não pertence a esta caixa.")
    steps = trace_steps(db, port_id)
    complete = bool(steps) and steps[0]["asset_kind"] == "olt" and steps[0]["port_kind"] == "pon"
    if not complete:
        return {"complete": False, "steps": steps, "estimate": None}
    ids = [step["asset_id"] for step in steps]
    splits = {row["id"]: row for row in db.execute(
        """SELECT a.id, a.splitter_profile, count(p.id) AS outputs FROM noc.asset a
           LEFT JOIN noc.port p ON p.asset_id = a.id AND p.direction = 'out'
           WHERE a.id = ANY(%s) AND a.kind = 'splitter' GROUP BY a.id""", (ids,),
    )}
    cables = {row["code"]: row for row in db.execute(
        """SELECT c.code, COALESCE(c.measured_m, ST_Length(c.geom::geography, false)) + c.reserve_m AS meters,
                  (t.attenuation_db_km->>'1490')::float8 AS attenuation
           FROM noc.cable c LEFT JOIN noc.cable_template t ON t.id = c.template_id WHERE c.code = ANY(%s)""",
        (list({step["cable_code"] for step in steps if step["cable_code"]}),),
    )}
    tx = db.execute("SELECT tx_power_dbm FROM noc.port WHERE id = %s", (steps[0]["port_id"],)).fetchone()["tx_power_dbm"]
    components = [Component(label="Conector de origem", kind="connector", loss=0.3)]
    defaults = tx is None
    for step, following in zip(steps, steps[1:]):
        if step["cable_code"]:
            cable = cables[step["cable_code"]]
            defaults |= cable["attenuation"] is None
            components.append(Component(label=cable["code"][:180], kind="fiber", length_m=float(cable["meters"]), loss=cable["attenuation"] or 0.25))
        elif step["next_kind"] == "split" and step["asset_id"] in splits:
            split = splits[step["asset_id"]]
            component, estimated = splitter_component("Splitter", following["port_label"],
                                                       split["splitter_profile"], split["outputs"])
            components.append(component)
            defaults |= estimated
        elif step["next_kind"] == "patch" and not step.get("continuous"):
            components.append(Component(label="Passagem óptica", kind="splice", loss=0.1))
    if len(components) > 500:
        raise HTTPException(422, "O caminho ultrapassa 500 componentes.")
    estimate = calculate(Scenario(tx_dbm=float(tx) if tx is not None else 3, components=components))
    return {"complete": True, "steps": steps, "estimate": {**estimate, "wavelength_nm": 1490,
            "tx_dbm": float(tx) if tx is not None else 3, "uses_defaults": defaults}}
