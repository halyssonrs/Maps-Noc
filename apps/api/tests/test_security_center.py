import os
import secrets
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.accounts import manage
from app.db import connect_database
from app.main import app
from app.security import hasher, cookie_name

pytestmark = pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Banco descartável necessário.")
origin = "https://noc.example.test"
base = "/api/v1/auth/security"


@pytest.fixture
def account_pair(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", origin)
    monkeypatch.setenv("SOUL_MFA_ADMIN_REQUIRED", "false")
    suffix = uuid4().hex[:10]
    names = ("admin-sec-" + suffix, "viewer-sec-" + suffix)
    password = secrets.token_urlsafe(24)
    hashed = hasher.hash(password)
    with connect_database() as db:
        for name, role in zip(names, ("admin", "viewer")):
            manage(db, name, "create", role, hashed)
        db.execute("DELETE FROM noc.login_attempt")
    original_url = os.environ.get("SOUL_DATABASE_URL", "")
    api_role = os.getenv("SOUL_AUTH_TEST_API_DATABASE_URL")
    if api_role:
        monkeypatch.setenv("SOUL_DATABASE_URL", api_role)
    try:
        yield names, password
    finally:
        monkeypatch.setenv("SOUL_DATABASE_URL", original_url)
        # Keep audit identity but release admin slot for other tests.
        with connect_database() as db:
            for name in names:
                db.execute("DELETE FROM noc.operator_session WHERE account_id=(SELECT id FROM noc.operator_account WHERE username=%s)", (name,))
            db.execute("UPDATE noc.operator_account SET role='viewer', active=false WHERE username=%s", (names[0],))


def login(api, name, password):
    return api.post("/api/v1/auth/login", json={"username":name,"password":password})


def client():
    return TestClient(app, base_url=origin, headers={"Origin":origin})


def test_admin_sessions_and_single_use_step_up(account_pair):
    (admin,viewer),password=account_pair
    with client() as api, client() as other, client() as reader:
        assert api.get(base).status_code==401
        assert login(reader,viewer,password).status_code==200
        assert reader.get(base).status_code==403
        assert reader.post(base+"/reauth",json={"password":password}).status_code==403
        assert login(api,admin,password).status_code==200
        assert login(other,admin,password).status_code==200
        info=api.get(base)
        assert info.status_code==200,info.text
        assert cookie_name not in info.text and api.cookies.get(cookie_name) not in info.text
        sessions = [s for s in info.json()["sessions"] if s["username"]==admin]
        assert len(sessions)==2
        current = next(s for s in sessions if s["current"])
        target = next(s for s in sessions if not s["current"])
        path=base+"/sessions/"+target["id"]
        assert api.delete(path).status_code==403
        assert api.post(base+"/reauth",json={"password":"wrong"}).status_code==401
        assert api.delete(path).status_code==403
        assert api.post(base+"/reauth",json={"password":password},headers={"Origin":"https://wrong.example.test"}).status_code==403
        assert api.post(base+"/reauth",json={"password":password}).status_code==200
        assert api.delete(path).status_code==200
        assert other.get("/api/v1/auth/session").status_code==401
        assert api.delete(base+"/sessions/"+current["id"]).status_code==403
        assert api.post(base+"/reauth",json={"password":password}).status_code==200
        assert api.delete(base+"/sessions/"+current["id"]).status_code==422
        assert api.get("/api/v1/auth/session").status_code==200
        assert any(e["action"]=="security_revoke_session" for e in api.get(base).json()["events"])


def test_permanent_deletion_requires_recent_confirmation(account_pair):
    (admin,_),password=account_pair
    with client() as api:
        assert login(api,admin,password).status_code==200
        code="LOCAL-SEC-"+uuid4().hex[:10]
        created=api.post("/api/v1/inventory/assets",json={"code":code,"name":"Poste sintético","kind":"pole","point":[-46.6,-23.55]})
        assert created.status_code==201,created.text
        rid=created.json()["id"]
        asset=f"/api/v1/inventory/assets/{rid}"
        assert api.delete(asset).status_code==204
        # Both individual deletion and bulk delete must reject unauthenticated step-up.
        assert api.delete(asset+"/permanent",params={"confirm":code}).status_code==403
        assert api.post("/api/v1/inventory/geogrid/imports/1/undo").status_code==403
        assert api.post("/api/v1/inventory/trash/empty",json={"confirmation":"ESVAZIAR","token":"x"*64}).status_code==403
        assert api.post(base+"/reauth",json={"password":password}).status_code==200
        with connect_database() as db:
            db.execute("UPDATE noc.operator_session SET reauthenticated_at=now()-interval '3 minutes' WHERE account_id=(SELECT id FROM noc.operator_account WHERE username=%s)",(admin,))
        assert api.delete(asset+"/permanent",params={"confirm":code}).status_code==403
        assert api.post(base+"/reauth",json={"password":password}).status_code==200
        assert api.delete(asset+"/permanent",params={"confirm":code}).status_code==204
        assert api.post("/api/v1/inventory/trash/empty",json={"confirmation":"ESVAZIAR","token":"x"*64}).status_code==403


def test_enrolled_admin_requires_second_factor_for_sensitive_action(account_pair, monkeypatch, tmp_path):
    from cryptography.fernet import Fernet
    from app import mfa
    import time

    (admin,_),password=account_pair
    key=tmp_path/"mfa.key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("SOUL_MFA_KEY_FILE",str(key))
    with client() as api:
        assert login(api,admin,password).status_code==200
        setup=api.post("/api/v1/auth/mfa/setup",json={"password":password})
        assert setup.status_code==200,setup.text
        data=setup.json()
        confirmation=api.post("/api/v1/auth/mfa/confirm",json={
            "password":password,"setup_token":data["setup_token"],
            "otp":mfa.totp_code(data["secret"],int(time.time())//30)
        })
        assert confirmation.status_code==200,confirmation.text
        code=confirmation.json()["recovery_codes"][0]
        assert api.post(base+"/reauth",json={"password":password}).status_code==401
        assert api.post(base+"/reauth",json={"password":password,"otp":code}).status_code==200
        assert api.post(base+"/reauth",json={"password":password,"otp":code}).status_code==401
