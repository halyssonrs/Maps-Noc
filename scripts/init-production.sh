#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

if (( EUID != 0 )); then
  echo "Execute com sudo: sudo bash scripts/init-production.sh" >&2
  exit 1
fi

umask 077
for path in .env.production .secrets .secrets/{radius,zabbix,netbox} .secrets/{postgres_password,inventory_db_password}; do
  if [[ -L "$path" ]]; then
    echo "Não use links simbólicos na configuração: $path" >&2
    exit 1
  fi
done
if [[ ! -e .env.production ]]; then
  (set -o noclobber; cat infra/production/production.env.example > .env.production)
elif [[ ! -f .env.production ]]; then
  echo ".env.production precisa ser um arquivo." >&2
  exit 1
fi

install -d -m 0700 .secrets
install -d -m 0750 -o root -g 10001 .secrets/{radius,zabbix,netbox}

create_secret() {
  local path=$1 mode=$2 group=$3 secret
  if [[ ! -e "$path" ]]; then
    secret=$(openssl rand -hex 32)
    (set -o noclobber; printf '%s' "$secret" > "$path")
  fi
  if [[ ! -f "$path" || ! -s "$path" ]]; then
    echo "Arquivo inválido ou vazio: $path. Verifique antes de prosseguir." >&2
    exit 1
  fi
  chown "root:$group" "$path"
  chmod "$mode" "$path"
}

create_secret .secrets/postgres_password 0600 0
create_secret .secrets/inventory_db_password 0640 10001
printf '%s\n' 'Preparação pronta. Preencha .env.production e siga docs/piloto-zabbix-netbox.md.'
