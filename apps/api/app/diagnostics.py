"""Operational hypotheses derived from read-only telemetry and the FTTH graph."""
import os
from collections import defaultdict
from hashlib import sha256
from math import isfinite
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, model_validator

from .schemas import Code, InventoryModel
from .zabbix_metrics import quality


WINDOW = 120
HORIZON = 900
ItemKey = Annotated[str, StringConstraints(min_length=1, max_length=512)]
Age = Annotated[int, Field(ge=30, le=86400)]


class Uplink(InventoryModel):
    link: Code
    key: ItemKey
    down_value: Annotated[float, Field(allow_inf_nan=False)] = 2
    max_age: Age = 180


class Optical(InventoryModel):
    onu: Code
    key: ItemKey
    minimum_dbm: Annotated[float, Field(ge=-100, le=0, allow_inf_nan=False)]
    via_olt: bool = False
    max_age: Age = 300


class OnuState(InventoryModel):
    # Optional, exact ONU status item on the reviewed OLT, never OLT host state.
    onu: Code
    key: ItemKey
    online_value: Annotated[float, Field(allow_inf_nan=False)]
    offline_value: Annotated[float, Field(allow_inf_nan=False)]
    max_age: Age = 300

    @model_validator(mode="after")
    def validate_mapping(self):
        if self.key.count("{pon}") != 1 or self.key.count("{onu_id}") != 1:
            raise ValueError("Use {pon} e {onu_id} uma vez cada para estado da ONU.")
        if self.online_value == self.offline_value:
            raise ValueError("Estados online e offline da ONU precisam ser distintos.")
        return self


class LocatorAlarm(InventoryModel):
    onu: Code
    key: ItemKey
    kind: Literal["los", "power_loss"]
    active_value: Annotated[float, Field(allow_inf_nan=False)]
    via_olt: bool = False
    max_age: Age = 180


class PonAlarm(InventoryModel):
    # Explicit exact item on the bound OLT; never infer an alarm from text.
    olt: Code
    pon: Annotated[str, StringConstraints(min_length=1, max_length=100)]
    key: ItemKey
    kind: Literal["pon_down", "pon_partial"]
    active_value: Annotated[float, Field(allow_inf_nan=False)]
    clear_value: Annotated[float, Field(allow_inf_nan=False)]
    max_age: Age = 180

    @model_validator(mode="after")
    def distinct(self):
        if self.active_value == self.clear_value:
            raise ValueError("Estados de alarme e recuperação precisam ser distintos.")
        return self


class Rules(InventoryModel):
    pon_alarms: Annotated[list[PonAlarm], Field(max_length=20000)] = []
    uplinks: Annotated[list[Uplink], Field(max_length=2000)] = []
    optical: Annotated[list[Optical], Field(max_length=20000)] = []
    onu_states: Annotated[list[OnuState], Field(max_length=20000)] = []
    locator_alarms: Annotated[list[LocatorAlarm], Field(max_length=20000)] = []

    @model_validator(mode="after")
    def unique_pon_alarms(self):
        scopes = [(row.olt, row.pon, row.kind) for row in self.pon_alarms]
        if len(set(scopes)) != len(scopes):
            raise ValueError("Use uma regra por OLT, PON e tipo de alarme.")
        if len({row.onu for row in self.onu_states}) != len(self.onu_states):
            raise ValueError("Use uma regra de estado por ONU.")
        return self


def load_rules(mode):
    path = os.getenv("SOUL_DIAGNOSTIC_RULES_FILE")
    if path:
        try:
            return Rules.model_validate_json(Path(path).read_bytes()), True
        except (OSError, ValueError):
            return Rules(), False
    if mode == "demo":
        return Rules(optical=[Optical(onu="ONT-DEMO-01", key="onu.rx[{pon},{onu_id}]",
                                      minimum_dbm=-16, via_olt=True)]), True
    return Rules(), True


def evidence(source, at, detail):
    return {"source": source, "at": at, "detail": detail}


def hypothesis(kind, identifier, title, confidence, evidence_rows, *, asset=None, pon=None, link=None):
    return {
        "id": f"{kind}:{identifier}", "kind": kind, "title": title, "confidence": confidence,
        "at": max(row["at"] for row in evidence_rows), "evidence": evidence_rows,
        "asset_id": asset, "pon_id": pon, "link_id": link,
    }


def numeric_sample(item, now, age):
    if quality(item, now, age) != "fresh":
        return None
    try:
        value = float(item["value"])
        return value if isfinite(value) else None
    except (ValueError, TypeError):
        return None


def configured_signals(db, rules, links, equipment, items, pon_by_onu, now):
    results = {}
    # Unmonitored or ambiguously bound hosts do not qualify for an explicit rule.
    monitored = {entry[2] for entry in equipment.values() if entry[2]}
    by_link = {row["code"]: row for row in links}
    for rule in rules.uplinks:
        row = by_link.get(rule.link)
        if not row:
            continue
        # The status item is tied to the actual endpoint that monitors this link.
        host = row["host_id"] if row["bound"] else None
        if not host or host not in monitored:
            continue
        item = items.get((host, rule.key))
        if numeric_sample(item, now, rule.max_age) != rule.down_value:
            continue
        result = hypothesis("uplink", row["id"], f"Falha de uplink · {row['code']}", "high",
                            [evidence("Zabbix", item["sample_at"], f"{rule.key} = {rule.down_value:g} (estado de falha)")],
                            link=row["id"])
        results[result["id"]] = result

    if not rules.optical:
        return list(results.values())
    onus = db.execute(
        """SELECT a.id, a.code, p.id AS pon_id, p.label AS pon_label, p.asset_id AS olt_id, n.onu_id
           FROM noc.asset a LEFT JOIN noc.onu_registration n ON n.onu_asset_id = a.id
           AND EXISTS (SELECT FROM noc.service_correlation c WHERE c.onu_asset_id = a.id)
           LEFT JOIN noc.port p ON p.id = n.pon_port_id
           WHERE a.kind = 'ont' AND a.code = ANY(%s)""",
        (sorted({rule.onu for rule in rules.optical}),),
    ).fetchall()
    by_onu = {row["code"]: row for row in onus}
    for rule in rules.optical:
        row = by_onu.get(rule.onu)
        if not row:
            continue
        key = rule.key
        asset = row["id"]
        if rule.via_olt:
            if (row["pon_id"] is None or row["pon_id"] not in pon_by_onu.get(asset, ()) or
                    "{pon}" not in key or "{onu_id}" not in key):
                continue
            key = key.replace("{pon}", row["pon_label"]).replace("{onu_id}", str(row["onu_id"]))
        source_asset = row["olt_id"] if rule.via_olt else asset
        host = equipment.get(source_asset, (None, None, None))[2]
        item = items.get((host, key))
        if not item or (item["units"] or "").strip().casefold() != "dbm":
            continue
        value = numeric_sample(item, now, rule.max_age)
        if value is None or not -100 <= value < rule.minimum_dbm:
            continue
        result = hypothesis("optical", asset, f"Nível óptico abaixo do limite · {row['code']}", "medium",
                            [evidence("Zabbix", item["sample_at"], f"{value:g} dBm · limite {rule.minimum_dbm:g} dBm · {key}")],
                            asset=asset)
        previous = results.get(result["id"])
        if not previous or result["at"] > previous["at"]:
            results[result["id"]] = result
    return list(results.values())


def optical_hypotheses(olts, ports, onus, ctos, equipment, pon_samples):
    results, causes = [], {}
    codes = {row["id"]: row["code"] for row in olts}
    for olt in olts:
        state, at, _ = equipment.get(olt["id"], (None, None, None))
        if state == "offline" and at:
            observed = evidence("Zabbix", at, "Última amostra reportou OLT indisponível.")
            causes[olt["id"]] = observed
            results.append(hypothesis("olt", olt["id"], f"Indisponibilidade de OLT · {olt['code']}",
                                      "high", [observed], asset=olt["id"]))
    port_causes = {}
    for port in ports:
        sample = pon_samples.get(port["olt_id"], {}).get(port["label"])
        direct = sample and sample["quality"] == "fresh" and sample["value"] == "offline"
        observed = (evidence("Zabbix", sample["sample_at"], f"PON reportou indisponibilidade · {sample['item_key']}")
                    if direct else causes.get(port["olt_id"]))
        if not observed:
            continue
        port_causes[port["id"]] = observed
        rows = [observed]
        if not direct:
            rows.append(evidence("Topologia", observed["at"], "A porta pertence à OLT indisponível."))
        results.append(hypothesis("pon", port["id"], f"PON possivelmente indisponível · {codes[port['olt_id']]} / {port['label']}",
                                  "high" if direct else "medium", rows, asset=port["olt_id"], pon=port["id"]))
    onu_evidence = {}
    for onu in onus:
        state, at, _ = equipment.get(onu["id"], (None, None, None))
        if state == "offline" and at:
            onu_evidence[onu["id"]] = (at, True)
        elif onu["pon_ids"] and all(pon in port_causes for pon in onu["pon_ids"]):
            onu_evidence[onu["id"]] = (max(port_causes[pon]["at"] for pon in onu["pon_ids"]), False)
    for cto in ctos:
        observed = [onu_evidence[onu] for onu in cto["onus"] if onu in onu_evidence]
        if len(observed) < 2 or len(observed) != len(cto["onus"]):
            continue
        recent = max(row[0] for row in observed)
        direct = sum(row[1] for row in observed)
        correlated = recent - min(row[0] for row in observed) <= WINDOW
        rows = [evidence("Topologia", recent, f"{len(observed)} ONUs associadas à CTO estão afetadas."),
                evidence("Zabbix", recent, f"{direct} com sinal direto de indisponibilidade e {len(observed) - direct} inferidas a montante.")]
        results.append(hypothesis("cto", cto["id"], f"Impacto coletivo na CTO · {cto['code']}",
                                  "medium" if direct >= 2 and correlated else "low", rows, asset=cto["id"]))
    return results


def pppoe_hypotheses(sessions, now):
    groups = defaultdict(list)
    for row in sessions:
        if row["state"] == "offline" and row["observed_at"] is not None and now - HORIZON <= row["observed_at"] <= now + 60:
            if row["pon_id"] is not None:
                groups[("pon", row["pon_id"])].append(row)
            if row["nas"]:
                groups[("nas", row["nas"])].append(row)
    for (scope, identifier), rows in groups.items():
        rows.sort(key=lambda row: row["observed_at"])
        window = defaultdict(int)
        start = 0
        best = []
        for end, row in enumerate(rows):
            window[row["customer_id"]] += 1
            while row["observed_at"] - rows[start]["observed_at"] > WINDOW:
                customer = rows[start]["customer_id"]
                window[customer] -= 1
                if not window[customer]:
                    del window[customer]
                start += 1
            size = len(window)
            if size >= 3 and (not best or size >= best[0]):
                best = (size, rows[start]["observed_at"], row["observed_at"], start, end)
        if not best:
            continue
        count, first, last, begin, end = best
        pons = {row["pon_id"] for row in rows[begin:end + 1]}
        if scope == "nas" and len(pons) == 1 and None not in pons:
            continue
        pon = identifier if scope == "pon" else None
        # NAS identifiers stay internal to the correlation pass.
        key = f"{scope}:{pon}" if pon is not None else "nas:" + sha256(str(identifier).encode()).hexdigest()[:16]
        result = hypothesis("pppoe", key, "Encerramentos simultâneos de PPPoE", "medium",
                         [evidence("RADIUS", first, "Primeiro encerramento na janela."),
                          evidence("RADIUS", last, f"{count} clientes distintos com encerramento em até {WINDOW} segundos.")],
                         pon=pon)
        result["related_pon_ids"] = sorted(pon_id for pon_id in pons if pon_id is not None)
        yield result
