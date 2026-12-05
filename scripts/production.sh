#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
exec docker compose --env-file "${SOUL_ENV_FILE:-.env.production}" -f compose.yaml -f compose.production.yaml --profile inventory "$@"
