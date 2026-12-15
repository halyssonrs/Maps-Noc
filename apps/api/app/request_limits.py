"""Bound API ingestion after access control and before parsing the request."""
import asyncio
import time
from collections import deque

from starlette.responses import JSONResponse

MAX_BODY_BYTES = 3_000_000  # Keep in sync with the 3 MB production ingress cap.
BODY_TIMEOUT_SECONDS = 25
MAX_BODY_READS = 8
MAX_IMPORTS = 2
MAX_REPORTS = 2
MAX_SOURCE_QUERIES = 4
MAX_MANUAL_PROBES = 12
PROBE_WINDOW_SECONDS = 60

IMPORT_PREFIXES = (
    "/api/v1/inventory/geogrid",
    "/api/v1/inventory/customer-locations",
    "/api/v1/correlation/onu-imports",
)
WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


def within(path, prefix):
    return path == prefix or path.startswith(prefix + "/")


class RequestLimits:
    def __init__(self, app):
        self.app = app
        self.readers = self.imports = self.queries = self.reports = 0
        self.probes = deque()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/api/v1/"):
            return await self.app(scope, receive, send)

        async def reject(status, detail, retry_after=None):
            headers = {"Cache-Control": "no-store"}
            if retry_after is not None:
                headers["Retry-After"] = str(retry_after)
            await JSONResponse({"detail": detail}, status, headers=headers)(scope, receive, send)

        method, path = scope["method"], scope["path"].rstrip("/")
        write = method in WRITE_METHODS
        is_import = write and any(within(path, prefix) for prefix in IMPORT_PREFIXES)
        report = method == "GET" and path == "/api/v1/noc/reports/management"
        probe = method == "POST" and within(path, "/api/v1/integrations") and path.endswith("/test")
        external = (
            probe
            or (write and within(path, "/api/v1/radius"))
            or (within(path, "/api/v1/netbox") and (
                path in ("/api/v1/netbox/status", "/api/v1/netbox/sites", "/api/v1/netbox/preview")
                or (write and path.endswith("/apply") and "/previews/" in path)
            ))
        )

        # These counters have no await between admission and acquisition and
        # are deliberately local to one ASGI worker. The production API uses one.
        if (is_import and self.imports >= MAX_IMPORTS or external and self.queries >= MAX_SOURCE_QUERIES
                or report and self.reports >= MAX_REPORTS):
            return await reject(429, "Operações em andamento. Tente novamente.", 3)
        if probe:
            now = time.monotonic()
            while self.probes and self.probes[0] <= now - PROBE_WINDOW_SECONDS:
                self.probes.popleft()
            if len(self.probes) >= MAX_MANUAL_PROBES:
                return await reject(429, "Limite de testes das integrações atingido. Aguarde.", 60)
            self.probes.append(now)

        if is_import:
            self.imports += 1
        if external:
            self.queries += 1
        if report:
            self.reports += 1
        try:
            lengths = [value for key, value in scope["headers"] if key == b"content-length"]
            if len(lengths) > 1 or (lengths and (len(lengths[0]) > 18 or not lengths[0].isdigit())):
                return await reject(400, "Tamanho da solicitação inválido.")
            declared = int(lengths[0]) if lengths else None
            if declared is not None and declared > MAX_BODY_BYTES:
                return await reject(413, "Solicitação excede o limite de 3 MB.")
            if not write and not declared:
                return await self.app(scope, receive, send)
            if self.readers >= MAX_BODY_READS:
                return await reject(429, "Há muitas solicitações em processamento.", 3)
            self.readers += 1
            try:
                await self._bounded_call(scope, receive, send, reject, declared)
            finally:
                self.readers -= 1
        finally:
            if is_import:
                self.imports -= 1
            if external:
                self.queries -= 1
            if report:
                self.reports -= 1

    async def _bounded_call(self, scope, receive, send, reject, declared):
        body = bytearray()
        try:
            async with asyncio.timeout(BODY_TIMEOUT_SECONDS):
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        return
                    chunk = message.get("body", b"")
                    if len(body) + len(chunk) > MAX_BODY_BYTES:
                        return await reject(413, "Solicitação excede o limite de 3 MB.")
                    body.extend(chunk)
                    if not message.get("more_body"):
                        break
        except TimeoutError:
            return await reject(408, "Tempo de envio da solicitação esgotado.")

        if declared is not None and len(body) != declared:
            return await reject(400, "Tamanho da solicitação inválido.")
        consumed = False

        async def replay():
            nonlocal consumed
            if not consumed:
                consumed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
