"""Optical power budget on one documented ONU path, in either direction."""
import hashlib
import json
from datetime import datetime, timezone, timedelta
from decimal import Decimal
from math import isfinite, log10
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg import Connection
from psycopg.types.json import Jsonb
from pydantic import AwareDatetime, Field, model_validator

from .db import database
from .schemas import InventoryModel
from .security import audit_operation

router = APIRouter(prefix="/api/v1/optical-sandbox/bidirectional", tags=["Orçamento óptico"])
DB = Annotated[Connection, Depends(database, scope="function")]
Id = Annotated[int, Field(gt=0, le=2**63-1)]
Power = Annotated[float, Field(ge=-100, le=40, allow_inf_nan=False)]
Loss = Annotated[float, Field(ge=0, le=300, allow_inf_nan=False)]
WAVELENGTH = {
    ("GPON", "downstream"): 1490, ("GPON", "upstream"): 1310,
    ("XGS-PON", "downstream"): 1577, ("XGS-PON", "upstream"): 1270,
}
PASSIVE = {"dio", "odf", "splitter", "cto", "splice"}


class ComponentLoss(InventoryModel):
    edge_id: Id
    loss_db: Loss


class Budget(InventoryModel):
    onu_port_id: Id
    technology: Literal["GPON", "XGS-PON"]
    direction: Literal["downstream", "upstream"]
    wavelength_nm: Literal[1270, 1310, 1490, 1577]
    scenario_tx_dbm: Power | None = None
    min_rx_dbm: Power | None = None
    max_rx_dbm: Power | None = None
    reserve_db: Annotated[float, Field(ge=0, le=30, allow_inf_nan=False)] = 0
    connector_references: bool = False
    splitter_reciprocity: bool = False
    losses: Annotated[list[ComponentLoss], Field(max_length=128)] = []

    @model_validator(mode="after")
    def validate(self):
        if WAVELENGTH[self.technology, self.direction] != self.wavelength_nm:
            raise ValueError("Comprimento de onda não corresponde ao sentido e à tecnologia.")
        if self.min_rx_dbm is not None and self.max_rx_dbm is not None and self.min_rx_dbm > self.max_rx_dbm:
            raise ValueError("Mínimo RX deve ser menor ou igual ao máximo.")
        if len({item.edge_id for item in self.losses}) != len(self.losses):
            raise ValueError("Informe uma única perda por componente.")
        return self


class FieldMeasurement(InventoryModel):
    budget: Budget
    budget_token: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    request_key: UUID
    measured_at: AwareDatetime
    field_rx_dbm: Power
    field_tx_dbm: Power | None = None
    method: Literal["pon_meter", "equipment_rx"]


# Find the single documented ONU-to-PON chain. Each downstream port has a
# unique incoming edge in the DB. Avoid loops and refuse unbounded paths.
PATH = """
WITH RECURSIVE route(port_id, depth, visited, edge_id) AS (
    SELECT %s::bigint, 0, ARRAY[%s::bigint], NULL::bigint
    UNION ALL
    SELECT e.upstream_port_id, r.depth+1, r.visited||e.upstream_port_id, e.id
    FROM route r JOIN noc.port prev ON prev.id=r.port_id
    JOIN noc.optical_edge e ON e.downstream_port_id=r.port_id
    WHERE r.depth<128 AND prev.kind<>'pon' AND NOT e.upstream_port_id=ANY(r.visited)
)
SELECT p.id AS port_id,p.kind AS port_kind,p.direction AS port_direction,p.label,p.technology,
       p.module_profile_code,p.tx_power_dbm,p.min_rx_dbm,
       a.id AS asset_id,a.kind AS asset_kind,a.code,a.deleted_at,a.splitter_profile,a.serial_number,
       e.id AS edge_id,e.kind AS edge_kind,e.continuous,e.cord_template_id,
       e.splice_in_edge_id,e.splice_out_edge_id,
       f.id AS fiber_id,f.strand,f.inventory_state,c.id AS cable_id,c.code AS cable_code,
       c.deleted_at AS cable_deleted,c.measured_m,c.reserve_m,md5(ST_AsEWKB(c.geom)::text) AS cable_geometry_hash,
       CASE WHEN c.measured_m IS NULL THEN ST_Length(c.geom::geography,false) END AS route_m,
       ct.attenuation_db_km,
       (SELECT count(*) FROM noc.optical_edge x WHERE x.upstream_port_id=p.id) AS outgoing,
       (SELECT count(*) FROM noc.optical_edge x WHERE x.upstream_port_id=p.id AND x.kind='split') AS outgoing_split,
       EXISTS(SELECT FROM noc.optical_edge x WHERE x.downstream_port_id=p.id) AS has_incoming
FROM route r JOIN noc.port p ON p.id=r.port_id JOIN noc.asset a ON a.id=p.asset_id
LEFT JOIN noc.optical_edge e ON e.id=r.edge_id
LEFT JOIN noc.fiber f ON f.id=e.fiber_id LEFT JOIN noc.cable c ON c.id=f.cable_id
LEFT JOIN noc.cable_template ct ON ct.id=c.template_id
ORDER BY r.depth DESC
"""


def finite(value, low=0, high=300):
    return not isinstance(value, bool) and isinstance(value, (int, float, Decimal)) and isfinite(value) and low <= value <= high


def technology(port):
    key = (port["technology"] or "").strip().upper().replace(" ", "").replace("-", "")
    return {"GPON":"GPON", "XGSPON":"XGS-PON"}.get(key)


def module_conflict(port, requested):
    module = (port["module_profile_code"] or "").upper()
    return (module.startswith("XGS-") and requested!="XGS-PON") or (module.startswith("GPON-") and requested!="GPON")


def endpoint(row):
    return dict(port_id=row["port_id"], asset_id=row["asset_id"], code=row["code"], label=row["label"])


def digest(value):
    return hashlib.sha256(json.dumps(value, separators=(",", ":"), sort_keys=True, allow_nan=False).encode()).hexdigest()


def invalid_path(rows, budget):
    if not rows or rows[-1]["asset_kind"]!="ont" or rows[-1]["port_kind"]!="optical" or rows[-1]["port_direction"]!="in":
        return "Selecione a entrada óptica cadastrada de uma ONU."
    if len(rows)<2 or rows[0]["asset_kind"]!="olt" or rows[0]["port_kind"]!="pon" or rows[0]["port_direction"]!="out" or rows[0]["has_incoming"]:
        return "Caminho incompleto, cíclico ou sem origem única em uma PON da OLT."
    if any(row["deleted_at"] is not None for row in rows):
        return "O caminho contém equipamento arquivado."
    if any(row["port_kind"]!="optical" or row["asset_kind"] not in PASSIVE for row in rows[1:-1]):
        return "O caminho atravessa interface ou equipamento que não é um componente óptico passivo documentado."
    if any(technology(row)!=budget.technology or module_conflict(row,budget.technology) for row in (rows[0],rows[-1])):
        return "A tecnologia selecionada precisa estar cadastrada na PON e na entrada óptica da ONU, sem conflito com o módulo."
    for row in rows[:-1]:
        if row["outgoing"]>1 and not (row["asset_kind"]=="splitter" and row["outgoing"]==row["outgoing_split"]):
            return "A topologia tem uma bifurcação não documentada como splitter."
        if row["edge_kind"]=="fiber" and (row["fiber_id"] is None or row["cable_id"] is None or row["cable_deleted"] is not None
                                       or row["inventory_state"] not in ("free","occupied")):
            return "O caminho cruza fibra ausente, reservada, em manutenção ou em cabo arquivado."
    for a,b in zip(rows,rows[1:]):
        if a["edge_kind"]=="split":
            if a["asset_id"]!=b["asset_id"] or a["asset_kind"] not in {"splitter","dio","odf"} or a["port_direction"]!="in" or b["port_direction"]!="out":
                return "A topologia contém uma divisão incompatível com o equipamento."
            if a["asset_kind"]!="splitter" and a["outgoing"]!=1:
                return "Um DIO não pode dividir a potência em várias saídas."
        elif a["edge_kind"] not in {"fiber","patch"}:
            return "Há conexão óptica não reconhecida no caminho."
    return None


def splitter_loss(a, b, budget):
    profile = a["splitter_profile"]
    pos = b["label"].removeprefix("OUT-") if b["label"].startswith("OUT-") else ""
    if not isinstance(profile,dict) or not pos.isascii() or not pos.isdigit() or len(pos)>3:
        return None, "splitter_sem_perfil_da_saida"
    n, index = profile.get("outputs"), int(pos)-1
    if not isinstance(n,int) or isinstance(n,bool) or not 2<=n<=256 or not 0<=index<n:
        return None, "splitter_sem_perfil_da_saida"
    # Existing catalog insertion values are per output but not tagged with a
    # wavelength. They are available only as explicitly confirmed assumptions.
    if not budget.splitter_reciprocity:
        return None, "splitter_sem_perda_especifica"
    values = profile.get("insertion_db")
    if isinstance(values,list) and len(values)==n and finite(values[index]):
        return float(values[index]), "perfil_saida_sem_curva_espectral"
    if profile.get("mode")=="balanced":
        shares = [100/n]*n
    elif profile.get("mode")=="unbalanced":
        shares = profile.get("shares")
    else:
        shares = None
    excess = profile.get("excess_db")
    if not isinstance(shares,list) or len(shares)!=n or not all(
            finite(x,0,100) and 0<x<100 for x in shares) or abs(sum(shares)-100)>.001 or not finite(excess):
        return None,"splitter_sem_excesso_ou_divisao"
    return -10*log10(shares[index]/100)+float(excess), "modelo_divisao_ideal_mais_excesso"


def component(a,b,budget,overrides):
    key, meter, label = a["edge_kind"], None, f'{a["code"]} · {a["label"]} / {b["code"]} · {b["label"]}'
    coeff = None
    distance_source = None
    if key=="fiber":
        raw = a["measured_m"] if a["measured_m"] is not None else a["route_m"]
        meter = float(raw)+float(a["reserve_m"]) if finite(raw,0,10_000_000) and finite(a["reserve_m"],0,1_000_000) else None
        distance_source = "medida_cadastrada" if a["measured_m"] is not None else "tracado_no_mapa"
        label = f'{a["cable_code"]} · FO {a["strand"]}'
        coeff = (a["attenuation_db_km"] or {}).get(str(budget.wavelength_nm))
    if key=="patch" and a["continuous"]:
        loss, source, kind = 0.0, "passagem_intacta", "sangria"
    elif a["edge_id"] in overrides:
        loss, source, kind = overrides[a["edge_id"]], "perda_informada_para_sentido_e_lambda", key
    elif key=="fiber":
        loss = meter/1000*coeff if meter is not None and finite(coeff,0,10) else None
        source,kind = ("catalogo_lambda" if loss is not None else "sem_atenuacao_no_lambda"),"fiber"
    elif key=="split" and a["asset_kind"]=="splitter":
        loss,source = splitter_loss(a,b,budget)
        kind = "split"
    else:
        fusion = (a["splice_in_edge_id"] is not None or a["splice_out_edge_id"] is not None)
        kind = "splice" if fusion else "connector"
        loss = (.1 if fusion else .3) if budget.connector_references else None
        source = "referencia_passiva_opcional" if loss is not None else "sem_perda_do_componente"
    before,after = (a,b) if budget.direction=="downstream" else (b,a)
    return dict(edge_id=a["edge_id"],kind=kind,label=label,meters=meter,distance_source=distance_source,
                coefficient_db_km=coeff if finite(coeff,0,10) and source=="catalogo_lambda" else None,loss_db=loss,source=source,
                start=endpoint(before),end=endpoint(after))


def estimate(rows, budget, measured_tx=None):
    output = dict(technology=budget.technology,direction=budget.direction,wavelength_nm=budget.wavelength_nm,
                  status="unknown",reason=invalid_path(rows,budget),components=[],path_hash=None,transmitter=None,receiver=None)
    if output["reason"]:
        return output
    olt,onu = rows[0],rows[-1]
    tx,rx = (olt,onu) if budget.direction=="downstream" else (onu,olt)
    query_overrides = {row.edge_id:row.loss_db for row in budget.losses}
    available_edges = {row["edge_id"] for row in rows[:-1] if not (row["edge_kind"]=="patch" and row["continuous"])}
    if not query_overrides.keys()<=available_edges:
        raise HTTPException(422,"Alguma perda informada não pertence ao caminho atual ou é passagem intacta de sangria.")
    steps = [component(a,b,budget,query_overrides) for a,b in zip(rows,rows[1:])]
    if budget.direction=="upstream":
        steps.reverse()
    tx_dbm = (
        measured_tx if measured_tx is not None else budget.scenario_tx_dbm if budget.scenario_tx_dbm is not None else
        float(tx["tx_power_dbm"]) if finite(tx["tx_power_dbm"],-100,40) else None
    )
    tx_source = ("campo" if measured_tx is not None else "cenario" if budget.scenario_tx_dbm is not None else
                 "cadastro" if tx_dbm is not None else None)
    minimum = budget.min_rx_dbm
    if minimum is None and finite(rx["min_rx_dbm"],-100,40):
        minimum = float(rx["min_rx_dbm"])
    maximum = budget.max_rx_dbm
    if minimum is not None and maximum is not None and minimum>maximum:
        raise HTTPException(422,"O máximo informado é inferior à sensibilidade RX do receptor.")
    total_loss = 0.0
    for step in steps:
        step["input_dbm"] = tx_dbm-total_loss if tx_dbm is not None and total_loss is not None else None
        total_loss = total_loss+step["loss_db"] if total_loss is not None and step["loss_db"] is not None else None
        step["accumulated_loss_db"] = total_loss
        step["output_dbm"] = tx_dbm-total_loss if tx_dbm is not None and total_loss is not None else None
    rx_dbm = tx_dbm-total_loss if tx_dbm is not None and total_loss is not None else None
    margin = rx_dbm-minimum-budget.reserve_db if rx_dbm is not None and minimum is not None else None
    overload = maximum-rx_dbm if rx_dbm is not None and maximum is not None else None
    path_hash = digest([[row[name] for name in ("port_id","asset_id","serial_number","edge_id","edge_kind","continuous",
                                                                  "fiber_id","strand","cable_id","cable_geometry_hash")] for row in rows])
    output.update(status="estimated" if rx_dbm is not None else "incomplete",
                  reason=None if rx_dbm is not None else "Falta informar o TX ou uma ou mais perdas para este comprimento de onda.",
                  components=steps,path_hash=path_hash,tx_dbm=tx_dbm,tx_source=tx_source,loss_db=total_loss,rx_dbm=rx_dbm,
                  distance_m=sum(row["meters"] or 0 for row in steps) if all(row["kind"]!="fiber" or row["meters"] is not None for row in steps) else None,
                  margin_db=margin,overload_margin_db=overload, reserve_db=budget.reserve_db,
                  sensitivity_dbm=minimum,max_rx_dbm=maximum,sensitivity_source=("cenario" if budget.min_rx_dbm is not None else
                     "cadastro" if minimum is not None else None),
                  transmitter=endpoint(tx),receiver=endpoint(rx),olt_port_id=olt["port_id"])
    output["budget_token"] = digest({"request":budget.model_dump(mode="json"),"result":output})
    return output


def rows_for(db,budget):
    return db.execute(PATH,(budget.onu_port_id,budget.onu_port_id)).fetchall()


def history(db,budget,result):
    if not result.get("path_hash"):
        return []
    rows = db.execute(
        """SELECT id,field_rx_dbm,field_tx_dbm,estimated_rx_dbm,method,measured_at,recorded_at
           FROM noc.optical_field_measurement
           WHERE onu_port_id=%s AND olt_port_id=%s AND technology=%s AND direction=%s AND wavelength_nm=%s AND path_hash=%s
           ORDER BY measured_at DESC,id DESC LIMIT 25""",
        (budget.onu_port_id,result["olt_port_id"],budget.technology,budget.direction,budget.wavelength_nm,result["path_hash"]),
    ).fetchall()
    return [{**row,
             "recorded_difference_db": row["field_rx_dbm"]-row["estimated_rx_dbm"] if row["estimated_rx_dbm"] is not None else None,
             "current_difference_db": row["field_rx_dbm"]-result["rx_dbm"] if result["rx_dbm"] is not None else None,
             "observed_loss_db": row["field_tx_dbm"]-row["field_rx_dbm"] if row["field_tx_dbm"] is not None else None}
            for row in rows]


@router.post("/calculate")
def calculate(budget: Budget,db: DB):
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    db.execute("SET LOCAL statement_timeout='5s'")
    result = estimate(rows_for(db,budget),budget)
    return {**result,"measurements":history(db,budget,result)}


@router.post("/measurements",status_code=201)
def record(data: FieldMeasurement,request: Request,db: DB):
    actor = getattr(request.state,"account",{})
    if actor.get("role") not in ("operator","admin"):
        raise HTTPException(403,"Apenas operadores e administradores podem registrar medições.")
    now = datetime.now(timezone.utc)
    if not now-timedelta(days=3650)<=data.measured_at<=now+timedelta(minutes=5):
        raise HTTPException(422,"Informe data e hora de campo válidas.")
    if data.field_tx_dbm is not None and data.field_tx_dbm<data.field_rx_dbm:
        raise HTTPException(422,"O TX medido não pode ser menor que o RX no mesmo caminho passivo.")
    db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
    db.execute("SET LOCAL statement_timeout='5s'")
    budget = data.budget
    rows = rows_for(db,budget)
    result = estimate(rows,budget)
    if result["status"]=="unknown" or result.get("budget_token")!=data.budget_token:
        raise HTTPException(409,"O caminho ou os parâmetros mudaram. Calcule novamente antes de registrar.")
    snapshot = estimate(rows,budget,data.field_tx_dbm) if data.field_tx_dbm is not None else result
    measurement = db.execute(
        """INSERT INTO noc.optical_field_measurement
             (request_key,actor_id,onu_port_id,olt_port_id,technology,direction,wavelength_nm,path_hash,
              estimated_rx_dbm,field_rx_dbm,field_tx_dbm,budget_snapshot,method,measured_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (request_key) DO NOTHING RETURNING id""",
        (data.request_key,actor.get("id"),budget.onu_port_id,result["olt_port_id"],budget.technology,budget.direction,
         budget.wavelength_nm,result["path_hash"],snapshot.get("rx_dbm"),data.field_rx_dbm,data.field_tx_dbm,
         Jsonb(dict(result=snapshot,request=data.model_dump(mode="json"))),data.method,data.measured_at),
    ).fetchone()
    if measurement:
        audit_operation(db,actor.get("id"),"optical-field-measurement",201,request.state.request_id,"optical_field_measurement",measurement["id"],
                        {"onu_port_id":budget.onu_port_id,"olt_port_id":result["olt_port_id"],
                         "direction":budget.direction,"wavelength_nm":budget.wavelength_nm})
    else:
        prior = db.execute("SELECT id,actor_id,budget_snapshot->'request' AS raw FROM noc.optical_field_measurement WHERE request_key=%s",
                           (data.request_key,)).fetchone()
        if not prior or prior["actor_id"]!=actor.get("id") or prior["raw"]!=data.model_dump(mode="json"):
            raise HTTPException(409,"A identificação de gravação já foi usada. Calcule novamente.")
        measurement = {"id":prior["id"]}
    return {**measurement,"measurements":history(db,budget,result)}
