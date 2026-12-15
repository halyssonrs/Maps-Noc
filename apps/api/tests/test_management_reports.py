import io
import os
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from psycopg.types.json import Jsonb

from app import management_reports as reports
from app.db import connect_database
from app.management_report_export import pdf_report, workbook_report
from app.pon_availability import DAY, persist_observations

URL = "/api/v1/noc/reports/management"
requires_db = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável PostgreSQL/PostGIS.")


def fixture_report():
    row = reports.summarize(dict(site="=2+2", olt="OLT Teste", pon="PON Teste", online_seconds=60,
                                 offline_seconds=20, opened=2, recovered=1, unresolved=1,
                                 planned_opened=0, recurrences=1, repair_seconds=120, registered_onus=11), 160)
    return {"from": 0, "until": 160, "sites": [], "pons": [row]}


def test_unknown_and_present_coverage_contract():
    assert reports.summarize(dict(online_seconds=0, offline_seconds=0, repair_seconds=0, recovered=0), 86400) == {
        "online_seconds": 0, "offline_seconds": 0, "repair_seconds": 0, "recovered": 0,
        "coverage_percent": 0, "availability_percent": None, "unknown_seconds": 86400, "mttr_seconds": None,
    }
    row = fixture_report()["pons"][0]
    assert (row["availability_percent"], row["coverage_percent"], row["mttr_seconds"]) == (75, 50, 120)


def test_real_formats_and_no_formula():
    report = fixture_report()
    excel = load_workbook(io.BytesIO(workbook_report(report)), read_only=True)
    assert excel.sheetnames == ["Metodologia", "POPs", "PONs"]
    cells = list(excel["PONs"].iter_rows())[1]
    assert (cells[0].value, cells[0].data_type, cells[3].value) == ("=2+2", "s", 75)
    excel.close()
    pdf = pdf_report(report)
    assert pdf.startswith(b"%PDF-") and pdf.endswith(b"%%EOF\n")


def app_for_role(role):
    app = FastAPI()
    app.include_router(reports.router)

    @app.middleware("http")
    async def identity(request, call_next):
        request.state.account = {"role": role}
        return await call_next(request)

    return app


@requires_db
def test_consecutive_evidence_midnight_gaps_and_replay():
    port = int(uuid4().hex[:14], 16)
    midnight = 42000 * DAY
    def row(at, *, online=True, identity="a"*64):
        return dict(port_id=port,olt_id=port+1,site_id=port+2,identity=identity,observed_at=at,
                    sample_at=at-10,valid_until=at+120,online=online)

    with connect_database() as db:
        if os.getenv("SOUL_REPORT_TEST_API_DSN"):
            db.execute("SET LOCAL ROLE soul_api")
        persist_observations(db, [row(midnight-20)], midnight-20)
        # A repeated source timestamp neither accrues nor advances the baseline.
        persist_observations(db, [{**row(midnight), "sample_at": midnight-30}], midnight)
        persist_observations(db, [row(midnight+30)], midnight+30)
        persist_observations(db, [row(midnight+30)], midnight+30)
        # Contradictory state and an expired observation must not count.
        persist_observations(db, [row(midnight+60, online=False)], midnight+60)
        persist_observations(db, [row(midnight+120, online=False)], midnight+120)
        persist_observations(db, [row(midnight+300, online=False)], midnight+300)
        persist_observations(db, [row(midnight+330, identity="b"*64, online=False)], midnight+330)
        persist_observations(db, [row(midnight+360, identity="b"*64, online=False)], midnight+360, interrupted=True)
        rows = db.execute("""SELECT online_seconds,offline_seconds FROM noc.pon_availability_daily
                             WHERE port_id=%s ORDER BY utc_day""", (port,)).fetchall()
        assert rows == [{"online_seconds":20,"offline_seconds":0}, {"online_seconds":20,"offline_seconds":50}]
        db.rollback()


@requires_db
def test_report_reads_only_live_coverage_and_resolved_incidents(monkeypatch):
    stamp = 30_000 * DAY + 600
    monkeypatch.setattr(reports, "time", lambda: stamp)
    tag = uuid4().hex[:10]
    with connect_database() as db:
        site = db.execute("INSERT INTO noc.site(code,name) VALUES(%s,%s) RETURNING id",
                          ("REP-"+tag, "POP sintético")).fetchone()["id"]
        olt = db.execute("INSERT INTO noc.asset(code,kind,site_id) VALUES(%s,'olt',%s) RETURNING id",
                         ("REP-OLT-"+tag, site)).fetchone()["id"]
        pon = db.execute("INSERT INTO noc.port(asset_id,kind,label,direction) VALUES(%s,'pon','A1','out') RETURNING id",
                         (olt,)).fetchone()["id"]
        no_reading = db.execute("INSERT INTO noc.port(asset_id,kind,label,direction) VALUES(%s,'pon','A2','out') RETURNING id",
                                (olt,)).fetchone()["id"]
        db.execute("""INSERT INTO noc.pon_availability_daily VALUES(%s,%s,%s,%s,90,30)""",
                   (stamp//DAY, pon, olt, site))
        for mode, opened, closed in (("live",stamp-300,stamp-180),("live",stamp-80,None),
                                     ("demo",stamp-70,stamp-50)):
            db.execute(
                """INSERT INTO noc.optical_incident(source_mode,olt_id,pon_id,opened_at,evaluated_at,last_stop_at,
                                                     resolved_at,affected_onu_ids,details)
                   VALUES(%s,%s,%s,%s,%s,%s,%s,ARRAY[1,2]::bigint[],%s)""",
                (mode,olt,pon,opened,stamp,opened,closed,Jsonb({"technical_hint": "PPPoE-SINTETICO-PRIVADO"})),
            )
    restricted_url = os.getenv("SOUL_REPORT_TEST_API_DSN")
    if restricted_url:
        monkeypatch.setenv("SOUL_DATABASE_URL", restricted_url)
    with TestClient(app_for_role("operator")) as http:
        filters = {"days": 7, "site_id": site}
        response = http.get(URL, params=filters)
        assert response.is_success, response.text
        assert "PPPoE-SINTETICO" not in response.text
        report = response.json()
        pons = {row["pon_id"]: row for row in report["pons"]}
        monitored = pons[pon]
        assert (monitored["opened"], monitored["recovered"], monitored["unresolved"], monitored["recurrences"]) == (2,1,1,1)
        assert monitored["availability_percent"] == 75 and monitored["mttr_seconds"] == 120
        assert pons[no_reading]["availability_percent"] is None
        assert report["sites"][0]["unknown_seconds"] == 2 * (6 * DAY + 600) - 120
        assert http.get(URL, params={**filters, "pon_id": no_reading}).json()["pons"][0]["pon_id"] == no_reading
        assert http.get(URL, params={**filters, "format": "pdf"}).content.startswith(b"%PDF-")
        assert http.get(URL, params={**filters, "format": "xlsx"}).content.startswith(b"PK")
        assert http.get(URL, params={"site_id": 0}).status_code == 422
    with TestClient(app_for_role("viewer")) as http:
        assert http.get(URL, params={"site_id": site}).status_code == 403


@requires_db
def test_capture_uses_validated_live_pon_item_and_breaks_discontinuities():
    from app.pon_availability import capture_live

    tag = uuid4().hex[:10]
    now = 30_001 * DAY + 600
    with connect_database() as db:
        site = db.execute("INSERT INTO noc.site(code,name) VALUES(%s,%s) RETURNING id",
                          ("CAP-"+tag, "POP sintético")).fetchone()["id"]
        olt = db.execute("INSERT INTO noc.asset(code,kind,site_id,vendor) VALUES(%s,'olt',%s,'Huawei') RETURNING id",
                         ("CAP-OLT-"+tag, site)).fetchone()["id"]
        port = db.execute("INSERT INTO noc.port(asset_id,kind,label,direction) VALUES(%s,'pon','A1','out') RETURNING id",
                          (olt,)).fetchone()["id"]
        host_id, item_id, template = "live:test:" + tag, "live:item:" + tag, "OLT Fictícia " + tag
        db.execute("""INSERT INTO noc.zabbix_host VALUES(%s,%s,%s,true,'online',%s,'{}',ARRAY[%s])""",
                   (host_id, "TEST-"+tag, "Host sintético", now, template))
        db.execute("""INSERT INTO noc.external_reference(source_id,object_kind,external_key,asset_id)
                      SELECT id,'host',%s,%s FROM noc.integration_source WHERE code='ZABBIX-NOC'""", (host_id, olt))
        db.execute("""INSERT INTO noc.zabbix_mapping (vendor,template,metric,item_key,max_age_seconds,online_value,offline_value)
                      VALUES('Huawei',%s,'pon_state','pon.status[{target}]',120,'10','20')""", (template,))
        db.execute("""INSERT INTO noc.zabbix_item VALUES(%s,%s,'pon.status[A1]','Teste','',true,true,%s,'10')""",
                   (item_id, host_id, now))

        if os.getenv("SOUL_REPORT_TEST_API_DSN"):
            db.execute("SET LOCAL ROLE soul_api")

        def frame(at, sample_at, mode="live", *, failure=None, value="10", interrupted=False):
            db.execute("UPDATE noc.zabbix_sync SET mode=%s,last_success=%s,failure=%s", (mode,at,failure))
            db.execute("UPDATE noc.zabbix_item SET sample_at=%s,value=%s WHERE id=%s", (sample_at,value,item_id))
            capture_live(db, at, interrupted=interrupted)

        frame(now, now)
        frame(now+60, now+55)
        frame(now+90, now+84, mode="demo")
        frame(now+120, now+115, interrupted=True)
        frame(now+150, now+145, failure="Falha sintética")
        frame(now+180, now+175, interrupted=True)
        frame(now+210, now+20)  # stale
        frame(now+240, now+235, value="20")  # first new offline observation
        frame(now+270, now+265, value="20")
        assert db.execute("""SELECT online_seconds,offline_seconds FROM noc.pon_availability_daily WHERE port_id=%s""",
                          (port,)).fetchone() == {"online_seconds":55, "offline_seconds":25}
        db.rollback()
