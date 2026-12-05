#!/usr/bin/env bash
# The inner shell expands the container's environment.
# shellcheck disable=SC2016
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ $# != 3 || ! "$3" =~ ^soul_restore_[a-z0-9_]{1,45}$ ]]; then
    printf 'Uso: bash scripts/restore.sh BACKUP.dump.age IDENTIDADE_AGE soul_restore_NOME\n' >&2
    exit 2
fi
archive=$(realpath -- "$1")
identity=$(realpath -- "$2")
target=$3
cd -- "$(dirname -- "$archive")"
sha256sum -c -- "$(basename -- "$archive").sha256"
cd - >/dev/null
compose=(bash scripts/production.sh)
"${compose[@]}" exec -T postgres sh -ec '
    test "$1" != "$POSTGRES_DB"
    export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    exec createdb -h 127.0.0.1 -U "$POSTGRES_USER" --template=template0 "$1"
' sh "$target"
age -d -i "$identity" -- "$archive" | "${compose[@]}" exec -T postgres sh -ec '
    export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    exec pg_restore -h 127.0.0.1 -U "$POSTGRES_USER" --dbname="$1" --single-transaction --exit-on-error --no-owner --no-acl
' sh "$target"
"${compose[@]}" run --rm --no-deps -e "SOUL_DATABASE_NAME=$target" inventory-migrate
"${compose[@]}" exec -T postgres sh -ec '
    export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    exec psql -h 127.0.0.1 -U "$POSTGRES_USER" -d "$1" -X -v ON_ERROR_STOP=1         -c "TRUNCATE noc.operator_session, noc.login_attempt"         -c "SELECT version FROM noc.schema_migration ORDER BY version"
' sh "$target"
printf 'Restauração verificada no banco %s.\n' "$target"
