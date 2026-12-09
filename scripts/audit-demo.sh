#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

case "${1:-}" in
  base) compose=(docker compose) ;;
  production) compose=(bash scripts/production.sh) ;;
  *) echo "Uso: bash scripts/audit-demo.sh base|production [--project-name PROJETO]" >&2; exit 2 ;;
esac
shift
if (( $# )); then
  if [[ $# != 2 || "$1" != --project-name || ! "$2" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
    echo "Parâmetro inválido. Use apenas --project-name PROJETO." >&2
    exit 2
  fi
  compose+=("$@")
fi

# Não inicia serviços, não imprime o segredo e usa a transação READ ONLY do relatório.
"${compose[@]}" exec -T postgres sh -ec '
  PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
  export PGPASSWORD
  exec psql -h 127.0.0.1 -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f -
' < infra/db/audit-demo.sql
