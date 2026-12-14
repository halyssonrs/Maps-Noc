"""Zabbix JSON-RPC reader. This module is the only external transport."""

import json
import os
import ssl
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import HTTPSHandler, HTTPRedirectHandler, Request, build_opener


READ_METHODS = frozenset({"apiinfo.version", "hostgroup.get", "host.get", "item.get", "problem.get", "trigger.get"})
MAX_RESPONSE = 16 * 1024 * 1024


class ZabbixError(Exception):
    pass


def group_ids_from_env(*, required=False):
    groups = [value.strip() for value in os.getenv("ZABBIX_GROUP_IDS", "").split(",") if value.strip()]
    if any(not value.isascii() or not value.isdigit() or not value.strip("0") for value in groups):
        raise ZabbixError("ZABBIX_GROUP_IDS aceita IDs numéricos positivos separados por vírgula.")
    if required and not groups:
        raise ZabbixError("Defina ZABBIX_GROUP_IDS com o grupo piloto antes de ativar o Zabbix.")
    return list(dict.fromkeys(value.lstrip("0") for value in groups))


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def endpoint_for(url):
    parts = urlsplit(url)
    local = parts.hostname in {"localhost", "127.0.0.1", "::1"}
    if (parts.scheme != "https" and not (parts.scheme == "http" and local)) or not parts.hostname:
        raise ZabbixError("Configure uma URL HTTPS para o Zabbix.")
    if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
        raise ZabbixError("A URL do Zabbix deve conter somente o endereço do frontend.")
    path = parts.path.rstrip("/")
    if not path.endswith("/api_jsonrpc.php"):
        path += "/api_jsonrpc.php"
    return urlunsplit((parts.scheme, parts.netloc, path, "", ""))


class ZabbixClient:
    def __init__(self, url, token, ca_file=None, *, timeout=10):
        self.endpoint = endpoint_for(url)
        self.token = token.strip()
        if not self.token or any(char.isspace() for char in self.token):
            raise ZabbixError("Configure um token de leitura do Zabbix em arquivo.")
        self.opener = build_opener(NoRedirect(), HTTPSHandler(context=ssl.create_default_context(cafile=ca_file)))
        self.version = ()
        self.request_id = 0
        self.timeout = timeout

    @classmethod
    def from_env(cls, *, timeout=10):
        path = os.getenv("ZABBIX_TOKEN_FILE", "")
        try:
            token = Path(path).read_text(encoding="utf-8-sig") if path else ""
        except OSError:
            token = ""
        return cls(os.getenv("ZABBIX_URL", ""), token, os.getenv("ZABBIX_CA_FILE") or None, timeout=timeout)

    def call(self, method, params=None):
        if method not in READ_METHODS:
            raise ZabbixError("Método externo bloqueado pelo conector de leitura.")
        if method != "apiinfo.version" and not self.version:
            version = self.call("apiinfo.version")
            try:
                self.version = tuple(int(part) for part in version.split(".")[:2])
            except (ValueError, AttributeError) as error:
                raise ZabbixError("Versão da API do Zabbix não reconhecida.") from error
            if self.version < (6, 0):
                raise ZabbixError("Use Zabbix 6.0 ou posterior.")

        self.request_id += 1
        request_id = self.request_id
        body = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": [] if params is None else params}
        headers = {"Content-Type": "application/json-rpc", "Accept": "application/json"}
        if method != "apiinfo.version":
            if self.version < (6, 4):
                body["auth"] = self.token
            else:
                headers["Authorization"] = f"Bearer {self.token}"
        try:
            request = Request(self.endpoint, json.dumps(body).encode(), headers)
            with self.opener.open(request, timeout=self.timeout) as response:
                raw = response.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise ZabbixError("Resposta do Zabbix excedeu o limite de coleta.")
            data = json.loads(raw)
        except HTTPError as error:
            if error.code in (401, 403):
                raise ZabbixError("Acesso HTTP recusado pelo Zabbix/reverse proxy. Confira autenticação e permissões.") from error
            if error.code == 404 or 300 <= error.code < 400:
                raise ZabbixError("Endpoint JSON-RPC não encontrado ou redirecionado. Confira a URL HTTPS do frontend.") from error
            raise ZabbixError(f"Endpoint do Zabbix retornou HTTP {error.code}. Confira o serviço.") from error
        except URLError as error:
            if isinstance(error.reason, ssl.SSLCertVerificationError):
                raise ZabbixError("Certificado HTTPS do Zabbix inválido. Confira o nome e a CA.") from error
            if isinstance(error.reason, ssl.SSLError):
                raise ZabbixError("Não foi possível negociar HTTPS com o Zabbix. Confira TLS e porta (não use HTTP com token).") from error
            raise ZabbixError("Falha de conexão com o Zabbix. Confira URL, porta e rede.") from error
        except (json.JSONDecodeError, UnicodeDecodeError) as error:
            raise ZabbixError("Resposta JSON-RPC vazia ou inválida. Confira o frontend/API do Zabbix.") from error
        except (OSError, ValueError) as error:
            raise ZabbixError("Falha de conexão ou de resposta do Zabbix.") from error
        if not isinstance(data, dict) or data.get("id") != request_id or "result" not in data or data.get("error"):
            raise ZabbixError(f"Zabbix recusou {method}. Confira a versão, o token e as permissões de leitura.")
        result = data["result"]
        if method != "apiinfo.version" and not isinstance(result, list):
            raise ZabbixError(f"Resposta inesperada para {method}.")
        return result
