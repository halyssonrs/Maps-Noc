#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077

usage() { printf 'Uso: bash scripts/backup.sh [production | base --project-name NOME]\n' >&2; exit 2; }
docker=(docker)
if [[ "${SOUL_DOCKER_SUDO:-0}" == 1 ]]; then docker=(sudo -n docker); fi
project=
case "${1:-production}" in
    production)
        (( $# <= 1 )) && [[ "${SOUL_DOCKER_SUDO:-0}" != 1 ]] || usage
        compose=(bash scripts/production.sh)
        ;;
    base)
        [[ $# == 3 && "$2" == --project-name && "$3" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || usage
        project=$3
        compose=("${docker[@]}" compose --project-name "$project" -f compose.yaml --profile inventory)
        ;;
    *) usage ;;
esac
directory=${SOUL_BACKUP_DIR:-/var/lib/soul-maps/backups}
recipients=${SOUL_BACKUP_RECIPIENTS:-.secrets/backup-recipients.txt}
[[ -s "$recipients" ]] || { echo 'Configure o arquivo de destinatários públicos do age antes do backup.' >&2; exit 1; }
for command in age flock sha256sum; do command -v "$command" >/dev/null; done
if [[ -n "${project:-}" ]]; then
    postgres=$("${compose[@]}" ps --status running -q postgres)
    [[ "$postgres" =~ ^[a-f0-9]{12,64}$ &&
       "$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$postgres")" == "$(pwd -P)" ]] || {
        echo 'O PostgreSQL do projeto não pertence a este checkout.' >&2; exit 1;
    }
fi
mkdir -p -- "$directory"
exec 9>"$directory/.backup.lock"
flock -n 9 || { echo 'Já há um backup em andamento.' >&2; exit 1; }
stamp=$(date -u +%Y%m%dT%H%M%SZ)
temporary=$(mktemp -d "$directory/.partial.XXXXXXXX")
trap 'rm -f -- "$temporary/$name" "$temporary/$name.sha256"; rmdir -- "$temporary"' EXIT
name="soul-$stamp-${temporary##*.}.dump.age"
"${compose[@]}" exec -T postgres sh -ec '
    export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    exec pg_dump -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl
' </dev/null | age -R "$recipients" >"$temporary/$name"
test -s "$temporary/$name"
(cd "$temporary" && sha256sum -- "$name" >"$name.sha256" && sha256sum --status -c "$name.sha256")
mv --no-clobber -- "$temporary/$name" "$directory/$name"
test ! -e "$temporary/$name"
mv --no-clobber -- "$temporary/$name.sha256" "$directory/$name.sha256"
test ! -e "$temporary/$name.sha256"
printf 'Backup cifrado concluído em %s\n' "$directory/$name"
