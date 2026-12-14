"""Stateless deterministic incident replays. No provider, DB or outbox access."""
from dataclasses import asdict
from typing import Literal

from .incident_locator import OpticalAlarm, PppoeObservation, Segment, SubscriberPath, locate_incidents
from .incident_store import _recoverable_by_scope, impact_recovery_blocker
from .incident_telegram import message
from .pon_impact import merge, summarize

Scenario = Literal["partial", "total", "no-radius"]
SCOPE = (1, 2)
BOXES = {10: "CTO-LAB-A", 11: "CTO-LAB-B", 12: "CTO-LAB-C"}
CABLES = {30: "CABO-LAB-TRONCO", 31: "CABO-LAB-A", 32: "CABO-LAB-B", 33: "CABO-LAB-C"}
PATHS = tuple(SubscriberPath(i, i+100, *SCOPE, 10+(i-1)//2,
                            (Segment(30, 301), Segment(31+(i-1)//2, 311+(i-1)//2)), True)
              for i in range(1, 7))
SERVICES = tuple({"service_id": i, "customer_id": i} for i in range(1, 7))
ORIGIN = "https://maps-noc.example.invalid"
STOP = 1000


def expected(outcome, confidence, counts, ctos, cables, state, blocker=None):
    return dict(outcome=outcome, confidence=confidence,
                **dict(zip(("total", "offline", "online", "unknown"), counts, strict=True)),
                ctos=ctos, candidates=cables, state=state, blocker=blocker)


def replay(scenario: Scenario):
    """Recompute a bounded sequence from independent, immutable lab fixtures."""
    kind = "pon_partial" if scenario == "partial" else "pon_down"
    quality = "unavailable" if scenario == "no-radius" else "ok"
    offline = 2 if scenario == "partial" else 6
    expected_open = {
        "partial": expected("candidate", "medium", (6, 2, 4, 0), [BOXES[10]], [CABLES[31]], "opening"),
        "total": expected("upstream_or_power", "none", (6, 6, 0, 0), sorted(BOXES.values()), [], "opening"),
        "no-radius": expected("upstream_or_power", "none", (6, 0, 0, 6), sorted(BOXES.values()), [], "opening"),
    }[scenario]

    def alarms(active, at):
        return [OpticalAlarm(kind, SCOPE[0], at, SCOPE[1], active=active)]

    def readings(at, down=0, count=6):
        return [PppoeObservation(i, "offline" if i <= down else "online", at if i <= down else at+1)
                for i in range(1, count+1)]

    # Partial scenario has explicit LOS and known healthy subscribers sharing the trunk.
    # All scenarios first clear the alarm before Accounting confirms every session.
    active = alarms(True, STOP)
    if scenario == "partial":
        active.append(OpticalAlarm("los", SCOPE[0], STOP, SCOPE[1]))
    frames = [
        (0, "Alarme ativo", active, readings(STOP, offline), quality, expected_open),
        (40, "Alarme normalizado; reconexão incompleta", alarms(False, STOP+39),
         readings(STOP+38, count=5), "ok",
         expected("no_event", "none", (6, 0, 5, 1), [], [], "held", "sessions")),
        (80, "Alarme normalizado e sessões confirmadas", alarms(False, STOP+39),
         readings(STOP+79), "ok",
         expected("no_event", "none", (6, 0, 6, 0), [], [], "recovery")),
    ]
    opened = None
    steps = []
    for elapsed, label, signals, samples, radius_quality, target in frames:
        now = STOP + elapsed + 2
        if radius_quality != "ok":
            samples = []
        loc = asdict(locate_incidents(PATHS, samples, signals, now=now))
        impacts = summarize(PATHS, SERVICES, samples, signals, now=now, quality=radius_quality)
        row = merge(loc, impacts)["results"][0]
        impact = row["impact"]
        ctos = [{**{k: box[k] for k in ("status", "offline", "online", "unknown")},
                 "code": BOXES[box["id"]]} for box in impact["ctos"]]
        candidates = [{"code": CABLES[c["cable_id"]], "scope": c["scope"]} for c in row["candidates"]]
        blocker, state, preview = None, "held", None
        if impact["active"]:
            state = "opening"
            opened = {"last_stop_at": impact["at"], "affected_onu_ids": impacts[SCOPE]["affected_onus"],
                      "details": {"impact": impact, "alarm_kinds": [impact["kind"]], "max_total": impact["total"],
                                  "ctos": [box["code"] for box in ctos], "candidates": candidates}}
        elif opened:
            blocker = impact_recovery_blocker(opened, impact, SCOPE, _recoverable_by_scope(PATHS, samples, now),
                                              signals, captured=now, zabbix_fresh=True, quality=radius_quality)
            if blocker is None:
                state = "recovery"
        if state in ("opening", "recovery") and opened:
            payload = {"id": 1, "olt": "OLT-LAB", "pon": "PON 0/1/1", "area": "POP fictício",
                       **opened["details"], **({"recovery_impact": impact} if state == "recovery" else {})}
            preview = message({"payload": payload, "event_kind": state}, ORIGIN)
            if state == "recovery":
                opened = None

        actual = expected(row["outcome"], row["confidence"],
                          tuple(impact[key] for key in ("total", "offline", "online", "unknown")),
                          [box["code"] for box in ctos], [c["code"] for c in candidates], state, blocker)
        steps.append({"elapsed_seconds": elapsed, "label": label, "expected": target, "actual": actual,
                      "checks_passed": actual == target, "ctos": ctos, "cables": candidates,
                      "radius_available": impact["radius_available"],
                      "evidence": [{"source": e["source"], "kind": e["kind"], "count": e["count"]}
                                   for e in row["evidence"]],
                      "telegram_preview": preview})
    return {"scenario": scenario, "synthetic": True, "olt": "OLT-LAB", "pon": "PON 0/1/1",
            "topology": {"trunk": CABLES[30], "branches": [
                {"cto": BOXES[10+i], "cable": CABLES[31+i]} for i in range(3)]},
            "steps": steps}
