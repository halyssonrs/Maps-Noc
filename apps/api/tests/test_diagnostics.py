from app.diagnostics import Optical, Rules, Uplink, configured_signals, optical_hypotheses, pppoe_hypotheses


def test_olt_pon_and_cto_confidence_and_time():
    equipment = {1: ("offline", 1000, "host"), 22: ("offline", 1002, "onu")}
    ports = [{"id": 10, "olt_id": 1, "label": "0/1/0"}, {"id": 11, "olt_id": 1, "label": "0/1/1"}]
    sample = {"quality": "fresh", "value": "offline", "sample_at": 1001, "item_key": "pon[0/1/0]"}
    result = optical_hypotheses(
        [{"id": 1, "code": "OLT-DEMO"}], ports,
        [{"id": 22, "pon_ids": [10]}, {"id": 23, "pon_ids": [10]}, {"id": 24, "pon_ids": [10, 12]}],
        [{"id": 3, "code": "CTO-DEMO", "onus": [22, 23]}, {"id": 4, "code": "CTO-PARCIAL", "onus": [22, 24]}],
        equipment, {1: {"0/1/0": sample}},
    )
    by_id = {row["id"]: row for row in result}
    assert {key: row["confidence"] for key, row in by_id.items()} == {
        "olt:1": "high", "pon:10": "high", "pon:11": "medium", "cto:3": "low",
    }
    assert by_id["cto:3"]["at"] == 1002
    assert by_id["pon:10"]["evidence"][0]["at"] == 1001


def test_pppoe_requires_distinct_recent_closures_and_never_emits_optical_fault():
    def session(id, timestamp, pon=10, state="offline"):
        return {"customer_id": id, "state": state, "observed_at": timestamp, "pon_id": pon, "nas": "NAS-DEMO"}

    base = [session(1, 1000), session(1, 1010), session(2, 1020), session(3, 1040, state="stale"), session(4, 600)]
    assert list(pppoe_hypotheses(base, 1060)) == []
    result, = pppoe_hypotheses([*base, session(3, 1050)], 1060)
    assert result["kind"] == "pppoe" and result["at"] == 1050
    assert result["related_pon_ids"] == [10]
    assert "3 clientes" in result["evidence"][1]["detail"]
    assert list(pppoe_hypotheses([*base, session(3, 1050)], 3000)) == []


def test_explicit_signals_require_fresh_values_and_current_bindings():
    class DemoDatabase:
        def execute(self, *args):
            return self

        def fetchall(self):
            return [{"id": 3, "code": "ONU-DEMO", "pon_id": 10, "pon_label": "0/1/0", "olt_id": 2, "onu_id": 4}]

    rules = Rules(uplinks=[Uplink(link="BB-DEMO", key="uplink.status")],
                  optical=[Optical(onu="ONU-DEMO", key="onu.rx[{pon},{onu_id}]", minimum_dbm=-26, via_olt=True)])
    link = {"id": 4, "code": "BB-DEMO", "bound": True, "host_id": "demo:olt"}
    equipment = {2: ("online", 1000, "demo:olt")}
    common = {"active": True, "supported": True, "sample_at": 1000}
    items = {
        ("demo:olt", "uplink.status"): {**common, "value": "2", "units": ""},
        ("demo:olt", "onu.rx[0/1/0,4]"): {**common, "value": "-29", "units": "dBm"},
    }
    assert {row["kind"] for row in configured_signals(DemoDatabase(), rules, [link], equipment, items, {3: [10]}, 1050)} == {"uplink", "optical"}
    assert configured_signals(DemoDatabase(), rules, [link], equipment, items, {3: [10]}, 2000) == []
    assert configured_signals(DemoDatabase(), rules, [dict(link, bound=False)], equipment, items, {3: [11]}, 1050) == []
