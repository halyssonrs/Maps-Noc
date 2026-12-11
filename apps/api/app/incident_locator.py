"""Read-only pilot: identify cable/fiber candidates, not the location of a proven cut."""

from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

State = Literal["online", "offline", "unknown"]
AlarmKind = Literal["los", "olt_down", "pon_down", "pon_partial", "power_loss"]
Outcome = Literal["no_event", "insufficient_data", "isolated", "upstream_or_power",
                  "no_common_segment", "ambiguous", "candidate"]


@dataclass(frozen=True, slots=True)
class Segment:
    cable_id: int
    fiber_id: int


@dataclass(frozen=True, slots=True)
class SubscriberPath:
    service_id: int
    onu_id: int
    olt_id: int | None
    pon_id: int | None
    cto_id: int | None
    segments: tuple[Segment, ...] = ()
    complete: bool = False


@dataclass(frozen=True, slots=True)
class PppoeObservation:
    service_id: int
    state: State
    # Actual session event/activity, not the time the collector fetched it.
    observed_at: int | None


@dataclass(frozen=True, slots=True)
class OpticalAlarm:
    kind: AlarmKind
    olt_id: int
    observed_at: int
    pon_id: int | None = None
    onu_id: int | None = None
    active: bool = True


@dataclass(frozen=True, slots=True)
class Candidate:
    cable_id: int
    scope: Literal["cable", "fiber"]
    fiber_ids: tuple[int, ...] = ()


@dataclass(frozen=True, slots=True)
class Evidence:
    source: Literal["RADIUS", "Zabbix", "Topologia"]
    kind: str
    observed_at: int
    count: int


@dataclass(frozen=True, slots=True)
class Localization:
    olt_id: int
    pon_id: int
    outcome: Outcome
    confidence: Literal["none", "low", "medium"] = "none"
    candidates: tuple[Candidate, ...] = ()
    affected_onu_ids: tuple[int, ...] = ()
    affected_cto_ids: tuple[int, ...] = ()
    comparison_onu_count: int = 0
    evidence: tuple[Evidence, ...] = ()
    comparison_onu_ids: tuple[int, ...] = ()
    comparison_cto_ids: tuple[int, ...] = ()
    # Only verified paths from the actual event/healthy comparison cohort.
    onu_cto_pairs: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True, slots=True)
class LocatorReport:
    results: tuple[Localization, ...]
    # Missing a resolvable ONU/OLT/PON mapping, not included in candidate calculations.
    unmapped_service_count: int


@dataclass(frozen=True, slots=True)
class _OnuSample:
    path: SubscriberPath | None
    onu_id: int
    state: State
    at: int


def path_from_trace(
    service_id: int,
    onu_id: int,
    steps: Sequence[Mapping],
    *,
    expected_olt_id: int | None = None,
    expected_pon_id: int | None = None,
) -> SubscriberPath:
    """Adapt topology.trace_steps(..., include_locator_ids=True), ordered OLT to ONU.

    Optional reviewed binding retains the scope of an incomplete path without trusting it.
    """
    first = steps[0] if steps else {}
    last = steps[-1] if steps else {}
    traced = first.get("asset_kind") == "olt" and first.get("port_kind") == "pon"
    olt_id = first.get("asset_id") if traced else None
    pon_id = first.get("port_id") if traced else None
    cto_ids = [
        step.get("asset_id") if step.get("asset_kind") == "cto" else step.get("mounted_cto_id")
        for step in steps
    ]
    cto_id = next((value for value in reversed(cto_ids) if value is not None), None)
    fiber_steps = [step for step in steps if step.get("next_kind") == "fiber"]
    segments = tuple(Segment(step["cable_id"], step["fiber_id"]) for step in fiber_steps
                     if step.get("cable_id") is not None and step.get("fiber_id") is not None)
    complete = (
        olt_id is not None and pon_id is not None
        and last.get("asset_kind") == "ont" and last.get("asset_id") == onu_id
        and expected_olt_id in (None, olt_id) and expected_pon_id in (None, pon_id)
        and bool(segments) and len(segments) == len(fiber_steps)
        and all(step.get("locator_active") is True for step in steps)
    )
    return SubscriberPath(
        service_id, onu_id, expected_olt_id if expected_olt_id is not None else olt_id,
        expected_pon_id if expected_pon_id is not None else pon_id, cto_id, segments, complete,
    )


def pppoe_from_accounting(service_id: int, summary: Mapping) -> PppoeObservation:
    """Normalize the existing summary. Stale, unavailable and indeterminate are not stops."""
    state = summary.get("state")
    at = summary.get("observed_at")
    return PppoeObservation(service_id, state if state in ("online", "offline") else "unknown",
                            at if type(at) is int else None)


def _remember(index, key, at: int, value: State):
    previous = index.get(key)
    if previous is None or at > previous[0]:
        index[key] = (at, value)
    elif at == previous[0] and previous[1] != value:
        # Contradictory samples at the same timestamp must not make a cut hypothesis stronger.
        index[key] = (at, "unknown")


def _densest_window(samples: list[_OnuSample], window_s: int) -> list[_OnuSample]:
    rows = sorted(samples, key=lambda sample: (sample.at, sample.onu_id))
    left = best_left = best_right = 0
    for i, sample in enumerate(rows):
        while sample.at - rows[left].at > window_s:
            left += 1
        if i + 1 - left >= best_right - best_left:
            best_left, best_right = left, i + 1
    return rows[best_left:best_right]


def locate_incidents(
    paths: Iterable[SubscriberPath],
    pppoe: Iterable[PppoeObservation],
    alarms: Iterable[OpticalAlarm] = (),
    *,
    now: int,
    window_s: int = 120,
    max_age_s: int = 900,
    minimum_onus: int = 2,
) -> LocatorReport:
    """One strongest contemporaneous hypothesis per PON. Epoch seconds in UTC."""
    if not 0 < window_s <= max_age_s or minimum_onus < 2:
        raise ValueError("Use uma janela positiva e pelo menos duas ONUs distintas.")
    routes = {}
    for route in paths:
        if route.service_id in routes and routes[route.service_id] != route:
            raise ValueError("O mesmo serviço possui mais de um caminho informado.")
        routes[route.service_id] = route

    latest_services: dict[int, tuple[int, State]] = {}
    unmapped = set()
    observed_onus: dict[tuple[int, int], set[int]] = defaultdict(set)
    for sample in pppoe:
        route = routes.get(sample.service_id)
        if route is None or route.olt_id is None or route.pon_id is None:
            unmapped.add(sample.service_id)
            continue
        observed_onus[(route.olt_id, route.pon_id)].add(route.onu_id)
        if sample.observed_at is not None and now - max_age_s <= sample.observed_at <= now:
            _remember(latest_services, sample.service_id, sample.observed_at, sample.state)

    by_pon_onu: dict[tuple[int, int, int], list[SubscriberPath]] = defaultdict(list)
    onu_scopes: dict[int, set[tuple[int, int]]] = defaultdict(set)
    for route in routes.values():
        if route.olt_id is not None and route.pon_id is not None:
            scope = (route.olt_id, route.pon_id)
            onu_scopes[route.onu_id].add(scope)
            by_pon_onu[(*scope, route.onu_id)].append(route)

    samples_by_pon: dict[tuple[int, int], list[_OnuSample]] = defaultdict(list)
    online: list[_OnuSample] = []
    for (olt_id, pon_id, onu_id), onu_routes in by_pon_onu.items():
        combined: dict[int, tuple[int, State]] = {}
        for route in onu_routes:
            if sample := latest_services.get(route.service_id):
                _remember(combined, onu_id, *sample)
        if onu_id not in combined:
            continue
        at, state = combined[onu_id]
        distinct_paths = {(r.cto_id, r.segments) for r in onu_routes if r.complete and r.segments}
        path = onu_routes[0] if (
            len(onu_scopes[onu_id]) == 1 and len(distinct_paths) == 1 and all(r.complete and r.segments for r in onu_routes)
        ) else None
        sample = _OnuSample(path, onu_id, state, at)
        samples_by_pon[(olt_id, pon_id)].append(sample)
        if state == "online" and path:
            online.append(sample)

    # Work only with fresh normalized alarm types/scopes, not event names or inferred link faults.
    alarm_samples: dict[tuple, OpticalAlarm] = {}
    for alarm in alarms:
        key = (alarm.kind, alarm.olt_id, alarm.pon_id, alarm.onu_id)
        previous_alarm = alarm_samples.get(key)
        if now - max_age_s <= alarm.observed_at <= now and (
            previous_alarm is None or (alarm.observed_at, not alarm.active) > (previous_alarm.observed_at, not previous_alarm.active)
        ):
            alarm_samples[key] = alarm
    alarms_by_olt: dict[int, list[OpticalAlarm]] = defaultdict(list)
    for alarm in alarm_samples.values():
        if alarm.active:
            alarms_by_olt[alarm.olt_id].append(alarm)

    online_by_cable: dict[int, list[_OnuSample]] = defaultdict(list)
    for sample in online:
        for cable in {segment.cable_id for segment in sample.path.segments}:
            online_by_cable[cable].append(sample)

    results = []
    for olt_id, pon_id in sorted(observed_onus):
        samples = samples_by_pon[(olt_id, pon_id)]
        drops = _densest_window([sample for sample in samples if sample.state == "offline"], window_s)
        if not drops:
            observed_online = [sample for sample in samples if sample.state == "online"]
            trustworthy = bool(observed_online) and {sample.onu_id for sample in observed_online} == observed_onus[(olt_id, pon_id)]
            results.append(Localization(olt_id, pon_id, "no_event" if trustworthy else "insufficient_data",
                                        evidence=(Evidence("RADIUS", "observations_without_current_stops", now, len(observed_online)),)))
            continue

        affected = {sample.onu_id for sample in drops}
        ctos = {sample.path.cto_id for sample in drops if sample.path and sample.path.cto_id is not None}
        first, last = drops[0].at, drops[-1].at
        evidence = [Evidence("RADIUS", "confirmed_stops_in_window", last, len(affected))]
        affected_pairs = {(sample.onu_id, sample.path.cto_id) for sample in drops
                          if sample.path and sample.path.cto_id is not None}
        common = dict(olt_id=olt_id, pon_id=pon_id, affected_onu_ids=tuple(sorted(affected)),
                      affected_cto_ids=tuple(sorted(ctos)), onu_cto_pairs=tuple(sorted(affected_pairs)))
        if len(drops) < minimum_onus:
            results.append(Localization(**common, outcome="isolated", evidence=tuple(evidence)))
            continue

        relevant_alarms = [
            alarm for alarm in alarms_by_olt[olt_id]
            if alarm.pon_id in (None, pon_id) and (alarm.onu_id is None or alarm.onu_id in affected)
            and first - window_s <= alarm.observed_at <= now
        ]
        for kind in ("los", "olt_down", "pon_down", "power_loss"):
            matching = [alarm for alarm in relevant_alarms if alarm.kind == kind]
            if matching:
                evidence.append(Evidence("Zabbix", kind, max(alarm.observed_at for alarm in matching), len(matching)))

        blocking = any(
            alarm.onu_id is None and (
                (alarm.kind == "olt_down" and alarm.pon_id is None)
                or (alarm.kind == "pon_down" and alarm.pon_id == pon_id)
                or alarm.kind == "power_loss"
            )
            for alarm in relevant_alarms
        )
        power_onus = {alarm.onu_id for alarm in relevant_alarms if alarm.kind == "power_loss"}
        if blocking or affected <= power_onus:
            results.append(Localization(**common, outcome="upstream_or_power", evidence=tuple(evidence)))
            continue

        missing_paths = sum(sample.path is None for sample in drops)
        if missing_paths:
            evidence.append(Evidence("Topologia", "affected_paths_missing_or_conflicting", now, missing_paths))
            results.append(Localization(**common, outcome="insufficient_data", evidence=tuple(evidence)))
            continue

        all_segments = [set(sample.path.segments) for sample in drops if sample.path]
        common_fibers = set.intersection(*all_segments)
        common_cables = set.intersection(*({segment.cable_id for segment in segments} for segments in all_segments))
        if not common_cables:
            evidence.append(Evidence("Topologia", "affected_paths_have_no_common_cable", now, 0))
            results.append(Localization(**common, outcome="no_common_segment", evidence=tuple(evidence)))
            continue

        comparison = {
            sample.onu_id: sample for sample in samples
            if sample.state == "online" and sample.path and sample.at >= last
        }
        for cable in common_cables:
            for sample in online_by_cable[cable]:
                if sample.at >= last:
                    comparison[sample.onu_id] = sample
        healthy_segments = {segment for sample in comparison.values() if sample.path for segment in sample.path.segments}
        healthy_cables = {segment.cable_id for segment in healthy_segments}
        remaining_by_cable: dict[int, list[int]] = defaultdict(list)
        for segment in common_fibers - healthy_segments:
            remaining_by_cable[segment.cable_id].append(segment.fiber_id)
        candidates = []
        for cable in sorted(common_cables):
            if cable not in healthy_cables:
                candidates.append(Candidate(cable, "cable"))
            elif cable in remaining_by_cable:
                candidates.append(Candidate(cable, "fiber", tuple(sorted(remaining_by_cable[cable]))))

        if comparison:
            evidence.append(Evidence("RADIUS", "online_after_last_stop_with_complete_path",
                                     max(sample.at for sample in comparison.values()), len(comparison)))
        evidence.append(Evidence("Topologia", "candidate_segments_after_online_comparison", now, len(candidates)))
        common["onu_cto_pairs"] = tuple(sorted(affected_pairs | {
            (sample.onu_id, sample.path.cto_id) for sample in comparison.values()
            if sample.path and sample.path.cto_id is not None
        }))
        geographic_comparison = dict(comparison_onu_count=len(comparison),
                                     comparison_onu_ids=tuple(sorted(comparison)),
                                     comparison_cto_ids=tuple(sorted({sample.path.cto_id for sample in comparison.values()
                                                                     if sample.path and sample.path.cto_id is not None})))
        if not candidates:
            results.append(Localization(**common, outcome="no_common_segment", **geographic_comparison,
                                        evidence=tuple(evidence)))
            continue

        # Multiple remaining cables or fibers are disclosed rather than selecting one without evidence.
        ambiguous = sum(len(item.fiber_ids) if item.scope == "fiber" else 1 for item in candidates) > 1
        has_los = any(alarm.kind == "los" and (alarm.onu_id in affected or alarm.pon_id == pon_id) for alarm in relevant_alarms)
        medium = not ambiguous and bool(comparison) and has_los and not power_onus
        results.append(Localization(**common, outcome="ambiguous" if ambiguous else "candidate",
                                    confidence="medium" if medium else "low", candidates=tuple(candidates),
                                    **geographic_comparison, evidence=tuple(evidence)))
    return LocatorReport(tuple(results), len(unmapped))
