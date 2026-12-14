from app.noc_snapshot import backbone_sample


NOW = 1_800_000_000
ROW = dict(id=1, code="BB-PILOTO", capacity_bps=100_000_000_000, site_a=1, site_z=2,
           host_id="1", rx_key="piloto.rx", tx_key="piloto.tx", unit="Gbps", max_age_seconds=45, bound=True)
SYNC = dict(mode="live", last_success=NOW - 10, failure=None)


def item(value, seconds):
    return dict(active=True, supported=True, value=value, sample_at=NOW - seconds)


def test_verified_link_expiry_is_limited_by_older_item():
    result = backbone_sample(ROW, {("1", "piloto.rx"): item("80", 20), ("1", "piloto.tx"): item("0", 5)}, NOW, SYNC)
    assert result["state"] == "high"
    assert result["rx_bps"] == 80_000_000_000
    assert result["tx_bps"] == 0
    assert result["traffic_expires_at"] == NOW + 25


def test_traffic_animation_metadata_removes_failed_stale_or_invalid_readings():
    items = {("1", "piloto.rx"): item("20", 20), ("1", "piloto.tx"): item("30", 5)}
    for sync in ({**SYNC, "failure": "offline"}, {**SYNC, "last_success": NOW - 180}, {**SYNC, "mode": None}):
        assert backbone_sample(ROW, items, NOW, sync)["traffic_expires_at"] is None

    for invalid in (item("3", 46), item("invalid", 5), item("NaN", 5), item("-10", 5)):
        result = backbone_sample(ROW, {**items, ("1", "piloto.tx"): invalid}, NOW, SYNC)
        assert result["state"] in ("unavailable", "stale")
        assert result["traffic_expires_at"] is None

    assert backbone_sample({**ROW, "bound": False}, items, NOW, SYNC)["traffic_expires_at"] is None


def test_synthetic_backbone_rates_only_exist_in_demo():
    row = {**ROW, "code": "BB-DEMO-100G", "host_id": None, "bound": False}
    assert backbone_sample(row, {}, NOW, SYNC)["traffic_expires_at"] is None
    result = backbone_sample(row, {}, NOW, {**SYNC, "mode": "demo"})
    assert result["rx_bps"] == 32_000_000_000
    assert result["traffic_expires_at"] == NOW + 170
