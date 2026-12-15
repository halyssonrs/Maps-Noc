import os
import secrets
from types import SimpleNamespace

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
import pytest

from app import mfa, security
from app.accounts import manage
from app.db import connect_database
from app.main import app


ORIGIN = "https://noc.example.test"
AUTH = "/api/v1/auth"


def test_totp_matches_rfc_6238_sha1_and_allows_only_unconsumed_steps():
    seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    # RFC 6238 SHA1, 59 seconds: 94287082 with eight digits.
    assert mfa.totp_code(seed, 1) == "287082"
    assert mfa.current_step(seed, "287082", now=59) == 1
    assert mfa.current_step(seed, "287082", now=59, last_step=1) is None
    assert mfa.current_step(seed, "287082", now=89) == 1
    assert mfa.current_step(seed, "287082", now=119) is None
    assert mfa.current_step(seed, "２８７０８２", now=59) is None


def test_encryption_is_random_authenticated_and_recovery_codes_are_high_entropy(tmp_path, monkeypatch):
    key = tmp_path / "mfa-key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("SOUL_MFA_KEY_FILE", str(key))
    seed = mfa.generate_secret()
    ciphertext = mfa.encrypt_secret(seed)
    assert ciphertext != mfa.encrypt_secret(seed) and seed not in ciphertext
    assert mfa.decrypt_secret(ciphertext) == seed
    key.write_bytes(Fernet.generate_key())
    with pytest.raises(OSError):
        mfa.decrypt_secret(ciphertext)
    codes = mfa.generate_recovery_codes()
    assert len(set(codes)) == 10
    assert {len(code) for code in codes} == {24}
    assert all(mfa.recovery_hash(code) != code for code in codes)


def client():
    return TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})


@pytest.mark.skipif(os.getenv("SOUL_INVENTORY_TEST_DB") != "1", reason="Requer banco descartável com migração 051.")
def test_mfa_enrollment_replay_recovery_revocation_and_required_policy(monkeypatch, tmp_path, request):
    key = tmp_path / "mfa-key"
    key.write_bytes(Fernet.generate_key())
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", ORIGIN)
    monkeypatch.setenv("SOUL_MFA_KEY_FILE", str(key))
    monkeypatch.setenv("SOUL_MFA_ADMIN_REQUIRED", "false")
    clock = SimpleNamespace(now=1_700_000_010)
    monkeypatch.setattr(mfa, "time", SimpleNamespace(time=lambda: clock.now))

    username = f"mfa-admin-{secrets.token_hex(4)}"
    viewer_name = f"mfa-view-{secrets.token_hex(4)}"
    password = secrets.token_urlsafe(25)
    password_hash = security.hasher.hash(password)
    with connect_database() as db:
        manage(db, username, "create", "admin", password_hash)
        manage(db, viewer_name, "create", "viewer", password_hash)
        db.execute("DELETE FROM noc.login_attempt")
    setup_database_url = os.getenv("SOUL_DATABASE_URL")

    def clean_fixtures():
        with monkeypatch.context() as env:
            if setup_database_url is not None:
                env.setenv("SOUL_DATABASE_URL", setup_database_url)
            else:
                env.delenv("SOUL_DATABASE_URL", raising=False)
            with connect_database() as db:
                IDS = "SELECT id FROM noc.operator_account WHERE username = ANY(%s)"
                names = ([username, viewer_name],)
                db.execute(f"DELETE FROM noc.operator_session WHERE account_id IN ({IDS})", names)
                db.execute(f"DELETE FROM noc.audit_event WHERE actor_id IN ({IDS})", names)
                db.execute("DELETE FROM noc.operator_account WHERE username = ANY(%s)", names)
                db.execute("DELETE FROM noc.login_attempt")

    request.addfinalizer(clean_fixtures)
    api_role = os.getenv("SOUL_AUTH_TEST_API_DATABASE_URL")
    if api_role:
        monkeypatch.setenv("SOUL_DATABASE_URL", api_role)
    credentials = {"username": username, "password": password}
    with client() as first, client() as second, client() as anonymous, client() as viewer:
        assert anonymous.post(AUTH + "/mfa/setup", json={"password": password}).status_code == 401
        assert viewer.post(AUTH + "/login", json={"username": viewer_name, "password": password}).is_success
        assert viewer.get(AUTH + "/mfa/status").status_code == 403
        assert first.post(AUTH + "/login", json=credentials).is_success
        assert second.post(AUTH + "/login", json=credentials).is_success
        assert first.get(AUTH + "/mfa/status").json() == {"available": True, "enrolled": False, "required": False}
        monkeypatch.setenv("SOUL_MFA_ADMIN_REQUIRED", "true")
        assert first.get(AUTH + "/session").status_code == 401
        denied = anonymous.post(AUTH + "/login", json=credentials)
        assert denied.status_code == 403 and denied.json()["detail"]["code"] == "mfa_enrollment_required"
        assert "set-cookie" not in denied.headers
        monkeypatch.setenv("SOUL_MFA_ADMIN_REQUIRED", "false")
        # A new test window is not required; clear the isolated throttle buckets.
        with connect_database() as db:
            db.execute("DELETE FROM noc.login_attempt")
        assert first.post(AUTH + "/mfa/setup", headers={"Origin": "https://outside.example.test"}, json={"password": password}).status_code == 403
        wrong = first.post(AUTH + "/mfa/setup", json={"password": password[::-1]})
        assert wrong.status_code == 401 and password not in wrong.text
        setup_response = first.post(AUTH + "/mfa/setup", json={"password": password})
        assert setup_response.is_success, setup_response.text
        assert setup_response.headers["cache-control"] == "no-store"
        setup = setup_response.json()
        seed = setup["secret"]
        assert setup["otpauth_uri"].startswith("otpauth://totp/Maps%20NOC:")
        otp = mfa.totp_code(seed, clock.now // 30)
        confirm = {"password": password, "setup_token": setup["setup_token"], "otp": otp}
        assert second.post(AUTH + "/mfa/confirm", json=confirm).status_code == 409
        confirmed = first.post(AUTH + "/mfa/confirm", json=confirm)
        assert confirmed.is_success, confirmed.text
        codes = confirmed.json()["recovery_codes"]
        assert len(set(codes)) == 10
        assert "secure" in confirmed.headers["set-cookie"].lower()
        assert first.get(AUTH + "/session").status_code == 200
        assert second.get(AUTH + "/session").status_code == 401
        assert first.post(AUTH + "/mfa/setup", json={"password": password}).status_code == 409

        monkeypatch.setenv("SOUL_MFA_ADMIN_REQUIRED", "true")
        assert first.get(AUTH + "/mfa/status").json() == {"available": True, "enrolled": True, "required": True}
        assert viewer.get(AUTH + "/session").status_code == 200

        require = second.post(AUTH + "/login", json=credentials)
        assert require.status_code == 401 and require.json()["detail"]["code"] == "mfa_required"
        assert second.post(AUTH + "/login", json={**credentials, "otp": otp}).status_code == 401
        clock.now += 30
        fresh = mfa.totp_code(seed, clock.now // 30)
        assert second.post(AUTH + "/login", json={**credentials, "otp": fresh}).status_code == 200
        assert anonymous.post(AUTH + "/login", json={**credentials, "otp": fresh}).status_code == 401
        assert anonymous.post(AUTH + "/login", json={**credentials, "otp": codes[0]}).status_code == 200
        replay = anonymous.post(AUTH + "/login", json={**credentials, "otp": codes[0]})
        assert replay.status_code == 401
        assert anonymous.post(AUTH + "/login", json={**credentials, "otp": codes[1]}).status_code == 200
        assert anonymous.post(AUTH + "/login", json={**credentials, "otp": codes[1]}).status_code == 401
        assert anonymous.post(AUTH + "/login", json={**credentials, "otp": codes[2]}).status_code == 429

        events = first.get(AUTH + "/audit").text
        assert "mfa_enrolled" in events
        assert all(secret not in events for secret in (password, seed, setup["setup_token"], *codes))
        with connect_database() as db:
            row = db.execute(
                """SELECT m.encrypted_secret FROM noc.operator_mfa m JOIN noc.operator_account a ON a.id = m.account_id
                   WHERE a.username = %s""", (username,)
            ).fetchone()
            assert seed not in row["encrypted_secret"]
