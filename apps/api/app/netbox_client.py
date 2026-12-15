"""Cliente somente leitura para a API REST do NetBox.

O módulo expõe exclusivamente operações GET. Não existem métodos de escrita de
intenção: a integração nunca altera o NetBox, apenas lê recursos e publica
prévias no inventário local.
"""

from __future__ import annotations

import json
import os
import ssl
from urllib.parse import urljoin, urlsplit
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx


MAX_PAGE_BYTES = 8 * 1024 * 1024
MAX_COLLECTION_BYTES = 48 * 1024 * 1024
MAX_COLLECTION_ROWS = 100_000


INVENTORY_ENDPOINTS = {
    "sites": "dcim/sites/",
    "locations": "dcim/locations/",
    "racks": "dcim/racks/",
    "manufacturers": "dcim/manufacturers/",
    "device_types": "dcim/device-types/",
    "devices": "dcim/devices/",
    "interfaces": "dcim/interfaces/",
    "ip_addresses": "ipam/ip-addresses/",
    "prefixes": "ipam/prefixes/",
    "vlans": "ipam/vlans/",
    "cables": "dcim/cables/",
}


class NetBoxError(RuntimeError):
    """Falha de comunicação, validação ou resposta inesperada do NetBox."""


class NetBoxAuthError(NetBoxError):
    """O token informado não é aceito ou não tem permissão de leitura."""


class NetBoxNotFoundError(NetBoxError):
    """O recurso ou a instância do NetBox não foi encontrada."""


def token_from_environment() -> str:
    path = os.getenv("NETBOX_TOKEN_FILE", "").strip()
    if path:
        try:
            token = Path(path).read_text(encoding="utf-8-sig").strip()
        except OSError as error:
            raise NetBoxError("Não foi possível ler o arquivo de token do NetBox.") from error
        if token:
            return token
    return os.getenv("NETBOX_TOKEN", "").strip()


def ca_bundle_from_environment() -> str | bool:
    """Caminho para uma CA própria, quando o servidor usa certificado corporativo."""
    bundle = os.getenv("NETBOX_CA_BUNDLE", "").strip()
    return bundle or True


class NetBoxClient:
    """Cliente mínimo e somente leitura para o NetBox."""

    def __init__(
        self,
        base_url: str,
        token: str | None = None,
        timeout: float = 20.0,
        verify: bool | str | ssl.SSLContext = True,
    ) -> None:
        if not base_url or not base_url.strip():
            raise ValueError("Informe a URL do NetBox.")
        token = token_from_environment() if token is None else token.strip()
        if not token:
            raise ValueError("Informe o token de leitura do NetBox (NETBOX_TOKEN_FILE ou NETBOX_TOKEN).")
        base = base_url.strip().rstrip("/")
        if base.endswith("/api"):
            base = base[: -len("/api")]
        parsed = urlsplit(base)
        loopback = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        if (
            not parsed.hostname or parsed.username is not None or parsed.password is not None
            or parsed.query or parsed.fragment
            or (parsed.scheme != "https" and not (parsed.scheme == "http" and loopback))
            or verify is False
        ):
            raise ValueError("Use uma URL HTTPS do NetBox com verificação de certificado.")
        self.base_url = base + "/api"
        self.timeout = timeout
        self.verify = verify
        auth_scheme = "Bearer" if token.startswith("nbt_") else "Token"
        self._client = httpx.Client(
            base_url=self.base_url,
            headers={"Authorization": f"{auth_scheme} {token}", "Accept": "application/json",
                     "Accept-Encoding": "identity"},
            timeout=timeout,
            verify=verify,
            follow_redirects=False,
            trust_env=False,
        )

    @property
    def host(self) -> str:
        """Host e porta da base, sem credenciais e sem caminho."""
        return self.base_url.split("/api", 1)[0]

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "NetBoxClient":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    @staticmethod
    def _is_tls_failure(error: BaseException) -> bool:
        cause: BaseException | None = error
        for _ in range(6):
            if isinstance(cause, ssl.SSLCertVerificationError):
                return True
            if "CERTIFICATE_VERIFY_FAILED" in str(cause):
                return True
            cause = cause.__cause__
        return False

    def _get(
        self, path: str, params: dict[str, Any] | None = None, *,
        max_bytes: int = MAX_PAGE_BYTES, budget: list[int] | None = None,
    ) -> Any:
        raw = bytearray()
        limit = min(max_bytes, budget[0]) if budget is not None else max_bytes
        try:
            with self._client.stream("GET", path, params=params) as response:
                if response.is_success:
                    if response.headers.get("Content-Encoding", "identity").strip().lower() != "identity":
                        raise NetBoxError("O NetBox respondeu com compactação não solicitada.")
                    for chunk in response.iter_bytes(chunk_size=16_384):
                        if len(raw) + len(chunk) > limit:
                            raise NetBoxError("A resposta excedeu o limite de leitura do NetBox.")
                        raw.extend(chunk)
        except httpx.TimeoutException as error:
            raise NetBoxError("Tempo esgotado ao consultar o NetBox.") from error
        except httpx.ConnectError as error:
            if self._is_tls_failure(error):
                raise NetBoxError(
                    "Certificado HTTPS inválido ou não confiável. "
                    "Renove o certificado do NetBox ou informe NETBOX_CA_BUNDLE com a CA corporativa."
                ) from error
            raise NetBoxError("Falha de conexão com o NetBox. Verifique URL, porta e rede.") from error
        except httpx.HTTPError as error:
            raise NetBoxError("Falha de conexão com o NetBox.") from error
        if response.status_code in (401, 403):
            raise NetBoxAuthError("O token do NetBox não é válido ou não tem permissão de leitura.")
        if response.status_code == 404:
            raise NetBoxNotFoundError("O recurso ou a instância do NetBox não foi encontrada.")
        if not response.is_success:
            raise NetBoxError(f"O NetBox respondeu com o status {response.status_code}.")
        if budget is not None:
            budget[0] -= len(raw)
        try:
            return json.loads(raw)
        except ValueError as error:
            raise NetBoxError("O NetBox retornou uma resposta não JSON.") from error

    def paginate(self, path: str, params: dict[str, Any] | None = None, max_pages: int = 200) -> list[Any]:
        """Percorre a paginação do NetBox (cursor em `next`) e devolve a lista plana."""
        url: str | None = path
        query = dict(params or {})
        start = urljoin(self.base_url + "/", path)
        origin = urlsplit(start)
        budget = [MAX_COLLECTION_BYTES]
        items: list[Any] = []
        total = None
        seen = set()
        for _ in range(max_pages):
            if url is None:
                break
            # NetBox returns absolute next links. Never send the token to an
            # address or path outside the configured API.
            if not isinstance(url, str) or not url or url in seen:
                raise NetBoxError("O NetBox retornou uma paginação inválida ou repetida.")
            candidate = urljoin(start if url.startswith("?") else self.base_url + "/", url)
            page = urlsplit(candidate)
            if (page.scheme, page.netloc, page.path) != (origin.scheme, origin.netloc, origin.path) or page.fragment:
                raise NetBoxError("O endereço de paginação saiu da API NetBox configurada.")
            if candidate in seen:
                raise NetBoxError("O NetBox retornou uma paginação inválida ou repetida.")
            seen.add(candidate)
            data = self._get(candidate, query, budget=budget)
            if isinstance(data, list):
                if items or total is not None or any(not isinstance(row, dict) for row in data):
                    raise NetBoxError("O NetBox alterou o formato no meio da paginação.")
                if len(data) > MAX_COLLECTION_ROWS:
                    raise NetBoxError("A coleção do NetBox excedeu o limite de registros.")
                return data
            if (not isinstance(data, dict) or "next" not in data or not isinstance(data.get("results"), list)
                or any(not isinstance(row, dict) for row in data["results"])):
                raise NetBoxError("A resposta do NetBox não tem o formato esperado de lista.")
            count = data.get("count")
            if count is not None:
                if type(count) is not int or count < 0 or (total is not None and total != count):
                    raise NetBoxError("O total do NetBox mudou durante a paginação.")
                total = count
            if (total is not None and total > MAX_COLLECTION_ROWS) or len(items) + len(data["results"]) > MAX_COLLECTION_ROWS:
                raise NetBoxError("A coleção do NetBox excedeu o limite de registros.")
            items.extend(data["results"])
            url = data.get("next")
            query = None
            if url is None:
                if total is not None and len(items) != total:
                    raise NetBoxError("A lista do NetBox está incompleta. Gere nova análise.")
                return items
        raise NetBoxError("A paginação do NetBox excedeu o limite de páginas.")

    def status(self) -> dict[str, Any]:
        data = self._get("status/")
        if not isinstance(data, dict):
            raise NetBoxError("A resposta de status do NetBox é inválida.")
        return data

    def check_inventory_access(self, *, resources: tuple[str, ...] = tuple(INVENTORY_ENDPOINTS)) -> None:
        """Valida as permissões de leitura sem baixar o inventário."""
        for resource in resources:
            path = INVENTORY_ENDPOINTS[resource]
            try:
                data = self._get(path, {"limit": 1}, max_bytes=512 * 1024)
                rows = data.get("results") if isinstance(data, dict) else data
                if not isinstance(rows, list):
                    raise NetBoxError("A resposta não é uma lista de inventário.")
                if resource == "sites" and not rows:
                    raise NetBoxError("Nenhum POP visível para este token.")
            except NetBoxError as error:
                raise type(error)(f"/api/{path}: {error}") from error

    def sites(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["sites"])

    def locations(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["locations"])

    def racks(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["racks"])

    def manufacturers(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["manufacturers"])

    def device_types(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["device_types"])

    def devices(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["devices"])

    def interfaces(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["interfaces"])

    def ip_addresses(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["ip_addresses"])

    def prefixes(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["prefixes"])

    def vlans(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["vlans"])

    def cables(self) -> list[dict[str, Any]]:
        return self.paginate(INVENTORY_ENDPOINTS["cables"])