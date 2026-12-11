import os
from dataclasses import replace

import pytest

from app.incident_locator import (
    Candidate,
    OpticalAlarm,
    PppoeObservation,
    Segment,
    SubscriberPath,
    locate_incidents,
    path_from_trace,
    pppoe_from_accounting,
)

NOW = 1_800_000_000


def actual_path(service, onu, cto, *segments, pon=101, olt=1, complete=True):
    return SubscriberPath(service, onu, olt, pon, cto,
                          tuple(Segment(*segment) for segment in segments), complete)


def sample(service, state, seconds_ago):
    return PppoeObservation(service, state, NOW - seconds_ago)


def tree():
    return [
        actual_path(1, 501, 301, (10, 100), (20, 200), (31, 310)),
        actual_path(2, 502, 302, (10, 100), (20, 200), (32, 320)),
        actual_path(3, 503, 303, (10, 100), (30, 300)),
    ]


def two_drops_and_online():
    return [sample(1, "offline", 50), sample(2, "offline", 40), sample(3, "online", 20)]


def one_result(paths, observations, alarms=(), **options):
    result, = locate_incidents(paths, observations, alarms, now=NOW, **options).results
    return result


def test_points_to_shared_branch_without_healthy_feed_and_exposes_evidence():
    result = one_result(
        tree(), two_drops_and_online(),
        [OpticalAlarm("los", 1, NOW - 41, pon_id=101, onu_id=501)],
    )
    assert result.outcome == "candidate"
    assert result.candidates == (Candidate(20, "cable"),)
    assert result.comparison_onu_count == 1
    assert result.comparison_onu_ids == (503,)
    assert result.comparison_cto_ids == (303,)
    assert result.onu_cto_pairs == ((501, 301), (502, 302), (503, 303))
    assert result.affected_onu_ids == (501, 502)
    assert result.affected_cto_ids == (301, 302)
    assert result.confidence == "medium"
    assert [(item.source, item.kind) for item in result.evidence] == [
        ("RADIUS", "confirmed_stops_in_window"),
        ("Zabbix", "los"),
        ("RADIUS", "online_after_last_stop_with_complete_path"),
        ("Topologia", "candidate_segments_after_online_comparison"),
    ]


def test_several_service_stops_on_same_onu_are_not_a_collective_outage():
    routes = [tree()[0], replace(tree()[0], service_id=4)]
    result = one_result(routes, [sample(1, "offline", 45), sample(4, "offline", 40)])
    assert result.outcome == "isolated"
    assert result.affected_onu_ids == (501,)
    assert result.candidates == ()


def test_online_service_after_a_stop_on_the_same_onu_prevents_false_outage():
    routes = [*tree(), replace(tree()[0], service_id=4)]
    result = one_result(routes, [*two_drops_and_online(), sample(4, "online", 20)])
    assert result.outcome == "isolated"
    assert result.affected_onu_ids == (502,)


def test_a_healthy_strand_on_shared_cable_limits_hypothesis_to_the_affected_fiber():
    routes = [
        *tree()[:2],
        actual_path(3, 503, 303, (10, 100), (20, 201), (40, 400)),
    ]
    assert one_result(routes, two_drops_and_online()).candidates == (Candidate(20, "fiber", (200,)),)


def test_healthy_onu_on_other_pon_can_rule_out_a_whole_cable_not_a_different_fiber():
    routes = [*tree(), actual_path(4, 504, 304, (20, 202), (41, 410), pon=102)]
    report = locate_incidents(routes, [*two_drops_and_online(), sample(4, "online", 18)], now=NOW)
    result, adjacent = report.results
    assert result.candidates == (Candidate(20, "fiber", (200,)),)
    assert result.comparison_onu_count == 2
    assert adjacent.outcome == "no_event"


def test_online_after_drop_on_the_same_fiber_excludes_it():
    routes = [*tree()[:2], actual_path(3, 503, 303, (10, 100), (20, 200), (40, 400))]
    result = one_result(routes, two_drops_and_online())
    assert result.outcome == "no_common_segment"
    assert result.candidates == ()


@pytest.mark.parametrize("healthy_age", [50, 901])
def test_old_online_observation_does_not_rule_out_any_segments(healthy_age):
    result = one_result(tree(), [*two_drops_and_online()[:2], sample(3, "online", healthy_age)])
    assert result.outcome == "ambiguous" and result.confidence == "low"
    assert result.candidates == (Candidate(10, "cable"), Candidate(20, "cable"))
    assert result.comparison_onu_count == 0
    assert result.comparison_onu_ids == ()


def test_stale_future_and_missing_telemetry_cannot_look_like_a_cut():
    result = one_result(tree(), [sample(1, "offline", 901), sample(2, "offline", -1), PppoeObservation(3, "unknown", None)])
    assert result.outcome == "insufficient_data"
    assert not result.candidates
    result_with_online = one_result(tree(), [sample(1, "offline", 901), sample(3, "online", 20)])
    assert result_with_online.outcome == "insufficient_data"


def test_incomplete_and_conflicting_paths_cannot_produce_a_candidate():
    routes = [replace(tree()[0], complete=False), *tree()[1:]]
    assert one_result(routes, two_drops_and_online()).outcome == "insufficient_data"
    routes = [*tree(), replace(tree()[0], service_id=4, segments=(Segment(60, 601),))]
    result = one_result(routes, two_drops_and_online())
    assert result.outcome == "insufficient_data"
    assert result.evidence[-1].kind == "affected_paths_missing_or_conflicting"


def test_disconnected_affected_paths_do_not_choose_a_cable_by_proximity():
    routes = [tree()[0], actual_path(2, 502, 302, (80, 800)), tree()[2]]
    result = one_result(routes, two_drops_and_online())
    assert result.outcome == "no_common_segment"
    assert not result.candidates


def test_unrelated_or_stale_los_does_not_raise_confidence_and_cleared_alarm_loses_effect():
    alarms = [
        OpticalAlarm("los", 1, NOW - 901, pon_id=101),
        OpticalAlarm("los", 1, NOW - 20, pon_id=102),
        OpticalAlarm("los", 7, NOW - 20, pon_id=101),
        OpticalAlarm("los", 1, NOW - 30, pon_id=101, onu_id=502),
        OpticalAlarm("los", 1, NOW - 20, pon_id=101, onu_id=502, active=False),
    ]
    result = one_result(tree(), two_drops_and_online(), alarms)
    assert result.confidence == "low"
    assert all(row.source != "Zabbix" for row in result.evidence)


@pytest.mark.parametrize("alarm", [
    OpticalAlarm("olt_down", 1, NOW - 30),
    OpticalAlarm("pon_down", 1, NOW - 30, pon_id=101),
    OpticalAlarm("power_loss", 1, NOW - 30, pon_id=101),
])
def test_olt_pon_or_power_evidence_blocks_guessing_a_cut(alarm):
    result = one_result(tree(), two_drops_and_online(), [alarm])
    assert result.outcome == "upstream_or_power"
    assert not result.candidates


def test_isolated_recent_stop_does_not_hide_older_correlated_group():
    routes = [*tree(), actual_path(4, 504, 304, (10, 100), (90, 900))]
    result = one_result(routes, [sample(1, "offline", 360), sample(2, "offline", 340),
                                 sample(4, "offline", 10), sample(3, "online", 20)])
    assert result.affected_onu_ids == (501, 502)
    assert result.candidates == (Candidate(20, "cable"),)


def test_no_affected_clients_across_pons_are_mixed_and_unmapped_services_are_counted():
    paths = [tree()[0], replace(tree()[1], pon_id=102)]
    report = locate_incidents(paths, [sample(1, "offline", 40), sample(2, "offline", 40),
                                     sample(99, "offline", 40), sample(99, "offline", 40)], now=NOW)
    assert [row.outcome for row in report.results] == ["isolated", "isolated"]
    assert report.unmapped_service_count == 1


def test_competing_reports_at_same_timestamp_are_not_counted_as_another_stop():
    result = one_result(tree(), [*two_drops_and_online(), sample(2, "online", 40)])
    assert result.outcome == "isolated"
    assert result.affected_onu_ids == (501,)


def test_stops_outside_the_configured_window_are_not_grouped():
    result = one_result(tree(), [sample(1, "offline", 61), sample(2, "offline", 40)], window_s=20)
    assert result.outcome == "isolated" and result.affected_onu_ids == (502,)
    at_boundary = one_result(tree(), [sample(1, "offline", 60), sample(2, "offline", 40)], window_s=20)
    assert at_boundary.outcome == "ambiguous"



def test_accounting_normalization_does_not_convert_stale_to_a_stop():
    assert pppoe_from_accounting(4, {"state": "stale", "observed_at": NOW}) == PppoeObservation(4, "unknown", NOW)
    assert pppoe_from_accounting(4, {"state": "offline", "observed_at": str(NOW)}) == PppoeObservation(4, "offline", None)


def test_adapter_can_retain_scope_for_incomplete_path_and_reject_archived_steps():
    assert path_from_trace(1, 501, [], expected_olt_id=1, expected_pon_id=101) == actual_path(1, 501, None, complete=False)
    steps = [
        {"asset_kind": "olt", "asset_id": 1, "port_kind": "pon", "port_id": 101, "next_kind": "fiber",
         "fiber_id": 100, "cable_id": 10, "locator_active": True},
        {"asset_kind": "ont", "asset_id": 501, "locator_active": False},
    ]
    assert not path_from_trace(1, 501, steps).complete
    steps[-1]["locator_active"] = True
    assert not path_from_trace(1, 501, steps, expected_pon_id=102).complete
    assert path_from_trace(1, 501, steps).complete


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer o inventário fictício do PostgreSQL/PostGIS.")
def test_existing_trace_supplies_locator_ids_without_changing_public_response():
    from app.db import connect_database
    from app.topology import trace_steps

    with connect_database() as db:
        service = db.execute(
            """SELECT s.id, s.ont_port_id, p.asset_id AS onu_id
               FROM noc.access_service s JOIN noc.port p ON p.id = s.ont_port_id
               WHERE s.code = 'ACS-DEMO-01'"""
        ).fetchone()
        internal = trace_steps(db, service["ont_port_id"], include_locator_ids=True)
        public = trace_steps(db, service["ont_port_id"])

    route = path_from_trace(service["id"], service["onu_id"], internal)
    assert route.complete and route.cto_id is not None
    assert len(route.segments) >= 2
    assert len(public) == len(internal)
    for step in public:
        assert {"cable_id", "fiber_id", "mounted_cto_id", "locator_active"}.isdisjoint(step)
