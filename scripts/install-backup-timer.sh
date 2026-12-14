#!/usr/bin/env bash
# Explicit opt-in. Writes only the invoking account's systemd user units, never grants Docker access.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ $# != 1 || "$1" != --enable || $EUID == 0 ]]; then
    echo 'Uso (como usuário não root, com acesso ao Docker): bash scripts/install-backup-timer.sh --enable' >&2
    exit 2
fi
project=${SOUL_VM_PROJECT:-soul-maps-noc-limpo}
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || exit 2
repo=$(pwd -P)
directory=$(realpath -m -- "${SOUL_BACKUP_DIR:-$HOME/.local/state/soul-maps-noc/backups}")
recipients=$(realpath -- "${SOUL_BACKUP_RECIPIENTS:-.secrets/backup-recipients.txt}")
[[ -s "$recipients" ]] || { echo 'Configure o arquivo de destinatários age.' >&2; exit 1; }
command -v age >/dev/null
command -v docker >/dev/null
[[ -n "$(docker compose --project-name "$project" -f compose.yaml --profile inventory ps --status running -q postgres)" ]] || {
    echo 'O PostgreSQL do projeto não foi localizado.' >&2; exit 1;
}
systemctl --user show-environment >/dev/null
case "$repo$directory$recipients" in
    *$'\n'*|*$'\r'*) echo 'Caminhos com quebras de linha não são aceitos.' >&2; exit 2 ;;
esac
quoted() {
    local value=$1
    value=${value//\\/\\\\}
    value=${value//\"/\\\"}
    value=${value//%/%%}
    printf '"%s"' "$value"
}
units=${XDG_CONFIG_HOME:-"$HOME/.config"}/systemd/user
mkdir -p -- "$units"
staging=$(mktemp -d)
trap 'rm -f -- "$staging/soul-maps-backup.service" "$staging/soul-maps-backup.timer"; rmdir -- "$staging"' EXIT
cat >"$staging/soul-maps-backup.service" <<UNIT
[Unit]
Description=Backup cifrado do Maps NOC (perfil base)

[Service]
Type=oneshot
WorkingDirectory=$(quoted "$repo")
Environment=$(quoted "SOUL_BACKUP_DIR=$directory")
Environment=$(quoted "SOUL_BACKUP_RECIPIENTS=$recipients")
UMask=0077
ExecStart=:/usr/bin/bash $(quoted "$repo/scripts/backup.sh") base --project-name $project
UNIT
cat >"$staging/soul-maps-backup.timer" <<'UNIT'
[Unit]
Description=Backup diário do Maps NOC (03:00 UTC)

[Timer]
OnCalendar=*-*-* 03:00:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
UNIT
for unit in soul-maps-backup.service soul-maps-backup.timer; do
    if [[ -e "$units/$unit" || -L "$units/$unit" ]]; then
        cmp -s -- "$staging/$unit" "$units/$unit" || {
            echo "Já existe $unit diferente; nenhuma unidade será sobrescrita." >&2; exit 1;
        }
    fi
done
for unit in soul-maps-backup.service soul-maps-backup.timer; do
    if [[ ! -e "$units/$unit" && ! -L "$units/$unit" ]]; then
        (set -C; cat -- "$staging/$unit" >"$units/$unit")
    fi
done
systemctl --user daemon-reload
systemctl --user enable --now soul-maps-backup.timer
systemctl --user list-timers soul-maps-backup.timer
echo 'Para execução sem sessão de login, peça ao administrador para conferir o linger deste usuário.'
