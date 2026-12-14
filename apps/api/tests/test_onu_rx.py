import pytest

from app.onu_rx import read_onu_rx, rx_sample


NOW = 1_700_000_000
ITEM = dict(units="dBm", key="fictitious.rx", value="-23.40", active=True, supported=True,
            sample_at=NOW - 20, host="ONT-TEST")
SYNC = dict(mode="live", last_success=NOW - 5, failure=None)


@pytest.mark.parametrize("altered,quality", [
    ({}, "fresh"), (dict(sample_at=NOW - 301), "stale"), (dict(sample_at=NOW + 61), "unavailable"),
    (dict(units="dB"), "unavailable"), (dict(units="mW"), "unavailable"), (dict(value="-999"), "unavailable"),
    (dict(value="NaN"), "unavailable"), (dict(active=False), "unavailable"), (dict(supported=False), "unavailable"),
])
def test_rx_accepts_only_valid_dbm(altered, quality):
    sample = rx_sample({**ITEM, **altered}, SYNC, NOW, 300, origin="onu")
    assert sample["quality"] == quality
    if quality == "fresh":
        assert sample["dbm"] == -23.4
        assert sample["sample_at"] == NOW - 20
        assert sample["expires_at"] == NOW + 280


@pytest.mark.parametrize("sync,quality", [
    (dict(failure="failed"), "stale"),
    (dict(last_success=NOW - 300), "stale"),
    (dict(last_success=None), "stale"),
    (dict(mode=None), "unavailable"),
    (dict(mode="demo"), "fresh"),
])
def test_cache_quality_and_mode(sync, quality):
    sample = rx_sample(ITEM, {**SYNC, **sync}, NOW, 300, origin="onu")
    assert sample["quality"] == quality
    assert sample["mode"] == sync.get("mode", "live")


def test_passive_or_output_ports_do_not_read_onu_rx():
    assert read_onu_rx(None, dict(kind="optical", direction="out"), dict(kind="ont"), None) is None
    assert read_onu_rx(None, dict(kind="optical", direction="in"), dict(kind="cto"), None) is None
