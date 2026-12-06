from .zabbix_sync import Snapshot


VENDORS = ("Huawei", "Parks", "ZTE", "Intelbras")
SITE_CODES = ("OLT-HW-01", "OLT-PKS-01", "OLT-ZTE-01", "OLT-INT-01")


def demo_snapshot(now):
    hosts, items = [], []
    for offset, (vendor, state, port) in enumerate(zip(
        VENDORS, ("online", "offline", "online", "unavailable"), ("0/1/0", "1", "1/1/1", "1"),
    )):
        host_id = f"demo:{offset + 1}"
        observed = now - 1200 if vendor == "ZTE" else now
        hosts.append({
            "id": host_id, "code": SITE_CODES[offset], "name": f"OLT {vendor} · demonstração", "monitored": True,
            "availability": state, "availability_at": observed, "group_ids": ["demo:g1"],
            "templates": [f"SOUL Demo {vendor}"],
        })
        samples = [
            (f"net.if.in[uplink-1]", "Tráfego RX", "bps", "1854000000"),
            (f"net.if.out[uplink-1]", "Tráfego TX", "bps", "412000000"),
            (f"pon.state[{port}]", f"Estado da PON {port}", "", "2" if vendor == "Parks" else "1"),
            (f"pon.onu.online[{port}]", f"ONUs online na PON {port}", "", "0" if vendor == "Parks" else "30"),
            (f"pon.onu.offline[{port}]", f"ONUs offline na PON {port}", "", "32" if vendor == "Parks" else "2"),
        ]
        if vendor == "Huawei":
            samples.append(("onu.rx[0/1/0,0]", "Potência RX da ONU fictícia", "dBm", "-17.4"))
        if vendor == "Intelbras":
            samples = [(f"pon.state[{port}]", f"Estado da PON {port}", "", None)]
        for index, (key, name, units, value) in enumerate(samples, start=1):
            items.append({
                "id": f"{host_id}:i{index}", "host_id": host_id, "key": key, "name": name, "units": units,
                "active": True, "supported": True, "sample_at": observed - 20 if value is not None else None, "value": value,
            })
    return Snapshot([{"id": "demo:g1", "name": "OLTs de demonstração"}], hosts, items, [{
        "id": "demo:p1", "host_id": "demo:2", "name": "OLT Parks sem resposta SNMP",
        "severity": 4, "opened_at": now - 600, "acknowledged": False,
    }])


def initialize_demo(db):
    changed = db.execute(
        "UPDATE noc.zabbix_sync SET demo_initialized = true WHERE NOT demo_initialized RETURNING singleton"
    ).fetchone()
    if not changed:
        return
    specifications = [
        ("traffic_in", "net.if.in[{target}]", "bps", None, None),
        ("traffic_out", "net.if.out[{target}]", "bps", None, None),
        ("pon_state", "pon.state[{target}]", None, "1", "2"),
        ("onu_online", "pon.onu.online[{target}]", None, None, None),
        ("onu_offline", "pon.onu.offline[{target}]", None, None, None),
    ]
    for index, (vendor, code) in enumerate(zip(VENDORS, SITE_CODES), start=1):
        for metric, key, unit, online, offline in specifications:
            db.execute(
                """INSERT INTO noc.zabbix_mapping
                   (vendor, template, metric, item_key, max_age_seconds, traffic_unit, online_value, offline_value)
                   VALUES (%s, %s, %s, %s, 300, %s, %s, %s) ON CONFLICT DO NOTHING""",
                (vendor, f"SOUL Demo {vendor}", metric, key, unit, online, offline),
            )
        db.execute(
            """INSERT INTO noc.external_reference (source_id, object_kind, external_key, asset_id)
               SELECT i.id, 'host', %s, a.id FROM noc.integration_source i CROSS JOIN noc.asset a
               WHERE i.code = 'ZABBIX-NOC' AND a.code = %s
               AND NOT EXISTS (SELECT FROM noc.external_reference e WHERE e.source_id = i.id AND e.asset_id = a.id)
               ON CONFLICT DO NOTHING""",
            (f"demo:{index}", code),
        )
