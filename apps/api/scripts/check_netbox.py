#!/usr/bin/env python3
"""Verificação somente leitura da integração NetBox.

O script consulta apenas ``GET /api/status/`` e informa a versão do NetBox.
Não existe caminho de escrita neste programa. O token é lido de
``NETBOX_TOKEN_FILE`` ou ``NETBOX_TOKEN`` e nunca é impresso.

Uso:

    cd apps/api
    NETBOX_URL=https://10.167.59.30/api \
    NETBOX_TOKEN_FILE=/caminho/para/token \
    python scripts/check_netbox.py

O certificado é sempre verificado. Para uma CA interna, defina
``NETBOX_CA_BUNDLE`` com o caminho do PEM. Não há opção para desligar a
verificação.
"""

from __future__ import annotations

import argparse
import os
import socket
import ssl
import stat
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit

API_ROOT = Path(__file__).resolve().parents[1]
if str(API_ROOT) not in sys.path:
    sys.path.insert(0, str(API_ROOT))

DEFAULT_URL = "https://10.167.59.30/api"


def _host_and_port(url: str) -> tuple[str, int]:
    parsed = urlsplit(url)
    host = parsed.hostname or ""
    if not host:
        raise ValueError("A URL do NetBox precisa informar um host.")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    return host, port


def _certificate_text(der: bytes) -> str:
    """Mostra o certificado apresentado só para diagnóstico."""
    try:
        result = subprocess.run(
            [
                "openssl", "x509", "-inform", "DER", "-noout",
                "-subject", "-issuer", "-dates", "-ext", "subjectAltName",
            ],
            input=der,
            capture_output=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.SubprocessError) as error:
        return f"não foi possível inspecionar o certificado: {error}"
    output = result.stdout.decode("utf-8", "replace") or result.stderr.decode("utf-8", "replace")
    return output.strip() or "(sem detalhes)"


def _inspect_certificate(url: str) -> None:
    """Inspeciona o certificado sem confiar nele; a validação real é feita depois."""
    host, port = _host_and_port(url)
    context = ssl._create_unverified_context()
    try:
        with socket.create_connection((host, port), timeout=10) as raw:
            with context.wrap_socket(raw, server_hostname=host) as tls:
                der = tls.getpeercert(binary_form=True)
    except (OSError, ssl.SSLError) as error:
        print(f"Detalhe do TLS: {error}")
        return
    print("Certificado apresentado (diagnóstico, sem confiança):")
    print(_certificate_text(der) if der else "  (nenhum certificado)")


def _verify_tls(url: str, ca_bundle: str | None) -> tuple[bool, str]:
    host, port = _host_and_port(url)
    try:
        context = ssl.create_default_context(cafile=ca_bundle or None)
    except (OSError, ssl.SSLError) as error:
        return False, f"CA inválida: {error}"
    try:
        with socket.create_connection((host, port), timeout=10) as raw:
            with context.wrap_socket(raw, server_hostname=host):
                return True, ""
    except ssl.SSLCertVerificationError as error:
        return False, str(error)
    except (ssl.SSLError, OSError) as error:
        return False, str(error)


def _read_token() -> tuple[str | None, str, int | None]:
    path = os.getenv("NETBOX_TOKEN_FILE", "").strip()
    if path:
        token_path = Path(path).expanduser()
        try:
            mode = stat.S_IMODE(token_path.stat().st_mode)
            token = token_path.read_text(encoding="utf-8-sig").strip()
        except OSError:
            return None, f"não foi possível ler {path}", None
        if not token:
            return None, f"arquivo de token vazio: {path}", mode
        return token, f"arquivo {path}", mode
    token = os.getenv("NETBOX_TOKEN", "").strip()
    if token:
        return token, "variável NETBOX_TOKEN", None
    return None, "não configurado", None


def main() -> int:
    parser = argparse.ArgumentParser(description="Valida conectividade e versão do NetBox (somente leitura).")
    parser.add_argument("--url", default=os.getenv("NETBOX_URL", DEFAULT_URL), help="URL da API do NetBox.")
    args = parser.parse_args()
    url = args.url.rstrip("/")

    print(f"NetBox: {url}")
    ca_bundle = os.getenv("NETBOX_CA_BUNDLE", "").strip() or None
    verified, reason = _verify_tls(url, ca_bundle)
    if not verified:
        print("TLS: FALHA — nenhuma versão foi lida.")
        print(f"Detalhe: {reason}")
        _inspect_certificate(url)
        print("Escrita no NetBox: nenhuma (a verificação falhou antes da requisição HTTP).")
        return 1

    print("TLS: validado")
    token, source, mode = _read_token()
    if not token:
        print(f"Token: {source}. Configure NETBOX_TOKEN_FILE ou NETBOX_TOKEN.")
        print("Escrita no NetBox: nenhuma.")
        return 2

    if mode is not None and mode & 0o077:
        print(f"AVISO: permissão {mode:03o} em {source}; use chmod 600.")
    if source == "variável NETBOX_TOKEN":
        print("AVISO: token em variável de ambiente; prefira NETBOX_TOKEN_FILE.")

    from app.netbox_client import NetBoxClient, NetBoxError

    try:
        with NetBoxClient(url, token=token, verify=ca_bundle or True) as client:
            info = client.status()
            host = client.host
    except NetBoxError as error:
        print(f"API: falha — {error}")
        print("Escrita no NetBox: nenhuma.")
        return 1

    print(f"Host: {host}")
    print(f"Versão NetBox: {info.get('netbox_version') or 'não informada'}")
    print(f"Leitura apenas: {info.get('read_only', True)}")
    print("Escrita no NetBox: nenhuma (apenas GET /api/status/).")
    return 0


if __name__ == "__main__":
    sys.exit(main())