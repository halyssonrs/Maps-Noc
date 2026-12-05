#!/usr/bin/env bash
set -euo pipefail
origin=${1:?Informe a URL HTTPS da instalação}
[[ "$origin" == https://* ]]
curl_args=(--silent --show-error --max-time 15 --proto "=https")
status() {
    curl "${curl_args[@]}" -o /dev/null -w '%{http_code}' "$origin$1"
}
test "$(status /)" = 200
test "$(status /api/v1/health)" = 200
test "$(status /api/v1/auth/session)" = 401
test "$(status /api/v1/inventory)" = 401
test "$(status /api/v1/correlation)" = 401
test "$(status /internal/metrics)" = 404
test "$(status /internal/ready)" = 404
headers=$(curl "${curl_args[@]}" -D - -o /dev/null "$origin/api/v1/inventory")
grep -qi '^strict-transport-security:' <<<"$headers"
grep -qi '^cache-control: no-store' <<<"$headers"
printf 'HTTPS, cabeçalhos, isolamento e autenticação verificados.\n'
