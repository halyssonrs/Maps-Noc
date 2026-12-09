from types import SimpleNamespace

import psycopg
import pytest
from fastapi.testclient import TestClient

from app import security
from app.db import database
from app.main import app

ORIGIN = "https://noc.example.test"
ROUTE = "/api/v1/auth/users"
BODY = {"username": "conta-piloto", "password": "Senha-ficticia-longa", "role": "viewer"}


@pytest.fixture
def web(monkeypatch):
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "true")
    monkeypatch.setenv("SOUL_PUBLIC_ORIGIN", ORIGIN)
    calls = []

    def authorize(token, method, path, request_id):
        role = {"a": "admin", "v": "viewer", "o": "operator"}.get(token[0])
        if role is None:
            return None, 401
        return {"id": 1, "username": "teste", "role": role}, (
            200 if security.can_access(role, method, path) else 403
        )

    class CapacityError(psycopg.errors.CheckViolation):
        @property
        def diag(self):
            return SimpleNamespace(constraint_name="operator_account_admin_capacity")

    class DB:
        def execute(self, query, params):
            calls.append((query, params))
            if "create_web_account" in query and params[1] == "quarta-admin":
                raise CapacityError()
            return self

        def fetchone(self):
            if "count(*)" in calls[-1][0]:
                return {"admin_count": 3}
            return {"account_id": 12 if calls[-1][1][1] != "duplicada" else None}

        def fetchall(self):
            return [{"id": 12, "username": "conta-piloto", "role": "viewer", "active": True}]

    monkeypatch.setattr(security, "authorize", authorize)
    monkeypatch.setattr(security, "audit_result", lambda *args: None)
    app.dependency_overrides[database] = DB
    try:
        with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
            yield client, calls
    finally:
        del app.dependency_overrides[database]


@pytest.mark.parametrize("credential,status", [(None, 401), ("v", 403), ("o", 403)])
def test_nao_admin_nao_lista_nem_cria(web, credential, status):
    client, calls = web
    if credential:
        client.cookies.set(security.cookie_name, credential * 43)
    assert client.get(ROUTE).status_code == status
    assert client.post(ROUTE, json=BODY).status_code == status
    assert calls == []


@pytest.mark.parametrize("role", ["admin", "viewer"])
def test_admin_cria_perfil_permitido_sem_expor_credenciais(web, role):
    client, calls = web
    client.cookies.set(security.cookie_name, "a" * 43)
    response = client.post(ROUTE, json={**BODY, "role": role})
    assert response.status_code == 201, response.text
    assert response.json() == {"id": 12, "username": BODY["username"], "role": role, "active": True}
    stmt, params = calls[-1]
    assert "noc.create_web_account" in stmt
    assert params[0] == security.digest("a" * 43)
    assert security.hasher.verify(params[2], BODY["password"])
    assert BODY["password"] not in response.text
    users = client.get(ROUTE).json()
    assert users["admin_count"] == users["admin_limit"] == 3
    assert set(users["users"][0]) == {"id", "username", "role", "active"}
    assert "password_hash" not in calls[-1][0]


def test_cadastro_recusa_origem_perfil_indevido_e_senha_invalida(web):
    client, calls = web
    client.cookies.set(security.cookie_name, "a" * 43)
    assert client.post(ROUTE, json=BODY, headers={"Origin": "https://outro.example.test"}).status_code == 403
    assert client.post(ROUTE, json={**BODY, "role": "operator"}).status_code == 422
    for password in ("SEGREDOcurto", {"value": "SEGREDOaninhado"}):
        response = client.post(ROUTE, json={**BODY, "password": password})
        assert response.status_code == 422, response.text
        assert "SEGREDO" not in response.text
    assert calls == []


def test_nao_cria_duplicada_e_nao_funciona_sem_autenticacao(web, monkeypatch):
    client, calls = web
    client.cookies.set(security.cookie_name, "a" * 43)
    assert client.post(ROUTE, json={**BODY, "username": "duplicada"}).status_code == 409
    monkeypatch.setenv("SOUL_AUTH_REQUIRED", "false")
    assert client.get(ROUTE).status_code == 404
    assert client.post(ROUTE, json=BODY).status_code == 404
    assert len(calls) == 1


def test_quarta_conta_admin_recebe_conflito_claro_sem_bloquear_leitura(web):
    client, _ = web
    client.cookies.set(security.cookie_name, "a" * 43)
    denied = client.post(ROUTE, json={**BODY, "username": "quarta-admin", "role": "admin"})
    assert denied.status_code == 409
    assert denied.json()["detail"]["code"] == "admin_limit"
    assert client.post(ROUTE, json=BODY).status_code == 201
