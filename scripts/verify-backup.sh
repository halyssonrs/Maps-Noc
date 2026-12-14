#!/usr/bin/env bash
# Non-destructive restore rehearsal, never against the deployment's PostgreSQL.
set -euo pipefail
umask 077
docker=(docker)
if [[ "${SOUL_DOCKER_SUDO:-0}" == 1 ]]; then docker=(sudo -n docker); fi
if [[ $# != 2 || "$1" != *.dump.age ]]; then
    printf 'Uso: bash scripts/verify-backup.sh BACKUP.dump.age IDENTIDADE_AGE\n' >&2
    exit 2
fi
archive=$(realpath -- "$1")
identity=$(realpath -- "$2")
[[ -s "$archive" && -s "$identity" && -s "$archive.sha256" ]]
# Check this archive, not whatever pathname a sidecar happens to reference.
read -r expected _ <"$archive.sha256"
[[ "$expected" =~ ^[a-f0-9]{64}$ ]]
read -r actual _ < <(sha256sum <"$archive")
[[ "$actual" == "$expected" ]] || { echo 'Checksum inválido; restauração não iniciada.' >&2; exit 1; }
command -v age >/dev/null
size=${SOUL_RESTORE_TMPFS_SIZE:-1g}
[[ "$size" =~ ^[1-9][0-9]*[mg]$ ]] || { echo 'Tamanho tmpfs inválido.' >&2; exit 2; }
# No named volumes, host paths, network or ports. Removal targets only the newly returned ID.
container=$("${docker[@]}" run -d --pull=never --network none --tmpfs "/var/lib/postgresql/data:rw,nosuid,nodev,size=$size" \
    -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=soul_rehearsal -e POSTGRES_DB=soul_rehearsal \
    postgis/postgis:17-3.5)
[[ "$container" =~ ^[a-f0-9]{64}$ ]] || exit 1
trap '"${docker[@]}" rm -f "$container" >/dev/null' EXIT
ready=
# TCP inside the no-network container is available only after initdb has completed.
for (( i=0; i<60; i++ )); do
    if "${docker[@]}" exec "$container" pg_isready -h 127.0.0.1 -U soul_rehearsal -d soul_rehearsal >/dev/null 2>&1; then
        ready=1; break
    fi
    sleep 1
done
[[ "$ready" ]] || { echo 'O banco descartável não ficou pronto.' >&2; exit 1; }
age -d -i "$identity" -- "$archive" | "${docker[@]}" exec -i "$container" pg_restore -U soul_rehearsal -d soul_rehearsal \
    --single-transaction --exit-on-error --no-owner --no-acl
"${docker[@]}" exec "$container" psql -U soul_rehearsal -d soul_rehearsal -X -v ON_ERROR_STOP=1 -c \
    'SELECT max(version) AS versao_esquema, PostGIS_Version() AS postgis FROM noc.schema_migration;' -c \
    'SELECT (SELECT count(*) FROM noc.asset) AS ativos, (SELECT count(*) FROM noc.access_service) AS servicos;'
printf 'Ensaio concluído no PostgreSQL descartável. Nenhum banco operacional foi sobrescrito.\n'
