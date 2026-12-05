#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077
directory=${SOUL_BACKUP_DIR:-/var/lib/soul-maps/backups}
recipients=${SOUL_BACKUP_RECIPIENTS:-.secrets/backup-recipients.txt}
mkdir -p -- "$directory"
exec 9>"$directory/.backup.lock"
flock -n 9
stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="$directory/soul-$stamp.dump.age"
temporary=$(mktemp "$directory/.partial.XXXXXXXX")
trap 'rm -f -- "$temporary"' EXIT
bash scripts/production.sh exec -T postgres sh -ec '
    export PGPASSWORD="$(cat "$POSTGRES_PASSWORD_FILE")"
    exec pg_dump -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl
' | age -R "$recipients" >"$temporary"
mv --no-clobber -- "$temporary" "$file"
test ! -e "$temporary"
(cd "$directory" && sha256sum -- "$(basename -- "$file")" >"$(basename -- "$file").sha256")
printf 'Backup cifrado concluído em %s\n' "$file"
