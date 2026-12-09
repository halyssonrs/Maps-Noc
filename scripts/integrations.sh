#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

case "${1:-}:${2:-both}:$#" in
  check:both:1|check:both:2|check:zabbix:2|check:netbox:2|start:both:1) ;;
  *) echo 'Uso: bash scripts/integrations.sh check [zabbix|netbox|both] | start' >&2; exit 2 ;;
esac

compose() {
  bash scripts/production.sh --profile zabbix "$@"
}

if [[ ! -r "${SOUL_ENV_FILE:-.env.production}" ]]; then
  echo "Configuração de produção ausente ou ilegível. Execute sudo bash scripts/init-production.sh." >&2
  exit 1
fi

compose config --quiet
selected=${2:-both}
status=0
if [[ "$selected" != netbox ]]; then
  compose run --rm --no-deps --build -T zabbix-poller python -m app.integrations_check zabbix || status=1
fi
if [[ "$selected" != zabbix ]]; then
  compose run --rm --no-deps --build -T api python -m app.integrations_check netbox || status=1
fi
(( status == 0 )) || exit "$status"
if [[ "$1" == start ]]; then
  compose up -d --build --wait
fi
