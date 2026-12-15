#!/usr/bin/env bash
# Base installation: Windows frontend, inventory API on VM loopback.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077
[[ $EUID != 0 ]] || { echo 'Execute no usuário do checkout, sem sudo no script inteiro.' >&2; exit 1; }
docker=(docker)
if [[ "${SOUL_DOCKER_SUDO:-0}" == 1 ]]; then docker=(sudo -n docker); fi
project=${SOUL_VM_PROJECT:-soul-maps-noc-limpo}
export SOUL_INVENTORY_DEMO=false
case "${1:---check}" in
    --check) [[ $# -le 1 ]] || exit 2; apply= ;;
    --apply) [[ $# == 2 && "$2" =~ ^[a-f0-9]{40}$ ]] || { echo 'Informe o SHA completo revisado.' >&2; exit 2; }; apply=$2 ;;
    *) echo 'Uso: bash scripts/update-vm.sh [--check | --apply SHA_COMPLETO]' >&2; exit 2 ;;
esac
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || exit 2
for command in git docker flock curl age sha256sum python3 python3; do
    command -v "$command" >/dev/null || { echo "Ferramenta ausente: $command" >&2; exit 1; }
done
gitdir=$(git rev-parse --absolute-git-dir)
exec 9>"$gitdir/soul-update.lock"
flock -n 9 || { echo 'Já há uma atualização em andamento.' >&2; exit 1; }
[[ "$(git branch --show-current)" == main && -z "$(git status --porcelain)" ]] || {
    echo 'Pare: a branch deve ser main e a árvore limpa. Preserve alterações locais antes de atualizar.' >&2; exit 1;
}
compose=("${docker[@]}" compose --project-name "$project" -f compose.yaml)
# Preserve the explicitly enabled read-only API probe. Do not silently drop
# a production/custom overlay from an existing API container.
expected_files="$(pwd -P)/compose.yaml"
case "${SOUL_VM_INTEGRATION_PROBES:-0}" in
    0) ;;
    1) compose+=(-f compose.integration-probes.yaml); expected_files+=",$(pwd -P)/compose.integration-probes.yaml" ;;
    *) echo 'SOUL_VM_INTEGRATION_PROBES deve ser 0 ou 1.' >&2; exit 2 ;;
esac
case "${SOUL_VM_WINDOWS_SECURE:-0}" in
    0) ;;
    1) compose+=(-f compose.windows-secure.yaml); expected_files+=",$(pwd -P)/compose.windows-secure.yaml" ;;
    *) echo 'SOUL_VM_WINDOWS_SECURE deve ser 0 ou 1.' >&2; exit 2 ;;
esac
compose+=(--profile inventory)
"${docker[@]}" info --format '{{.ServerVersion}}' </dev/null >/dev/null || {
    echo 'Sem acesso não interativo ao Docker. Confira a sessão e, se necessário, rode sudo -v antes.' >&2; exit 1;
}
"${compose[@]}" config --quiet </dev/null
existing_api=$("${docker[@]}" ps -aq --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=api')
if [[ -n "$existing_api" ]]; then
    [[ "$existing_api" =~ ^[a-f0-9]{12,64}$ ]] || { echo 'Há mais de uma API no projeto; confira manualmente.' >&2; exit 1; }
    actual_files=$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$existing_api")
    [[ "$actual_files" == "$expected_files" ]] || {
        echo 'Arquivos Compose da API não coincidem. Preserve sondas com SOUL_VM_INTEGRATION_PROBES=1 ou HTTPS Windows com SOUL_VM_WINDOWS_SECURE=1. Outras sobreposições exigem atualização própria.' >&2; exit 1;
    }
    current_flags=$("${docker[@]}" inspect --format '{{range .Config.Env}}{{if eq . "SOUL_AUTH_REQUIRED=true"}}auth {{end}}{{if eq . "SOUL_MFA_ADMIN_REQUIRED=true"}}mfa {{end}}{{end}}' "$existing_api")
fi
verify_security_flags() {
    local flags
    # Read only the two security switches; never print any Compose values.
    flags=$("${compose[@]}" config --format json </dev/null | python3 -c '
import json, sys
env = json.load(sys.stdin)["services"]["api"]["environment"]
print(" ".join(label for key, label in (
    ("SOUL_AUTH_REQUIRED", "auth"), ("SOUL_MFA_ADMIN_REQUIRED", "mfa")
) if env.get(key) == "true"))
')
    if [[ "${SOUL_VM_WINDOWS_SECURE:-0}" == 1 && " $flags " != *" auth "* ]]; then
        echo 'Modo HTTPS do Windows exige autenticação da API.' >&2; exit 1
    fi
    if [[ "${current_flags:-}" == *"auth "* && " $flags " != *" auth "* ||
          "${current_flags:-}" == *"mfa "* && " $flags " != *" mfa "* ]]; then
        echo 'Atualização interrompida: a nova configuração desativaria login ou 2FA obrigatório.' >&2; exit 1
    fi
}
verify_security_flags
postgres=$("${compose[@]}" ps --status running -q postgres)
[[ "$postgres" =~ ^[a-f0-9]{12,64}$ ]] || { echo 'PostgreSQL do projeto não está em execução.' >&2; exit 1; }
# Require a healthy, already provisioned inventory volume in this checkout. Never create a stack by accident.
[[ "$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$postgres")" == "$(pwd -P)" ]]
[[ "$("${docker[@]}" inspect --format '{{.State.Health.Status}}' "$postgres")" == healthy ]]
[[ "$("${docker[@]}" inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$postgres")" == "${project}_postgres_data" ]] || {
    echo 'Volume do banco não corresponde ao projeto esperado; nenhuma alteração realizada.' >&2; exit 1;
}
if [[ -n "$("${docker[@]}" ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=zabbix-poller')" ||
      -n "$("${docker[@]}" ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=incident-worker')" ||
      -n "$("${docker[@]}" ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=netbox-sync')" ]]; then
    echo 'Há coletores em execução. Use uma janela de manutenção para atualizar e restaurar esses perfis explicitamente.' >&2
    exit 1
fi
recipients=${SOUL_BACKUP_RECIPIENTS:-.secrets/backup-recipients.txt}
[[ -s "$recipients" ]] || { echo 'Não há destinatário age configurado para o backup obrigatório.' >&2; exit 1; }
git fetch origin main
current=$(git rev-parse HEAD)
target=$(git rev-parse FETCH_HEAD)
git merge-base --is-ancestor "$current" "$target" || { echo 'A atualização não é fast-forward.' >&2; exit 1; }
printf 'Projeto: %s\nCommit atual: %s\nCommit disponível: %s\n' "$project" "$current" "$target"
[[ -n "$apply" ]] || { echo 'Conferência concluída. Para aplicar, forneça --apply e o SHA completo revisado.'; exit 0; }
[[ "$apply" == "$target" ]] || { echo 'O commit informado não coincide com o main remoto consultado. Revise a alteração.' >&2; exit 1; }
export SOUL_BACKUP_DIR=${SOUL_BACKUP_DIR:-"$HOME/.local/state/soul-maps-noc/backups"}
bash scripts/backup.sh base --project-name "$project"
[[ "$(git branch --show-current)" == main && "$(git rev-parse HEAD)" == "$current" &&
   -z "$(git status --porcelain)" ]] || {
    echo 'Checkout mudou durante o backup; atualização interrompida. Backup foi preservado.' >&2; exit 1;
}
git merge --ff-only "$target"
"${compose[@]}" config --quiet
verify_security_flags
"${compose[@]}" build api </dev/null
"${compose[@]}" run -T --rm --no-deps inventory-migrate </dev/null
"${compose[@]}" up -d --no-deps api </dev/null
"${compose[@]}" port api 8000 | grep -Fxq '127.0.0.1:8000' || {
    echo 'A API não publicou a porta local esperada.' >&2; exit 1;
}
curl --noproxy '*' --fail --silent --show-error --connect-timeout 2 --max-time 5 --retry 8 --retry-delay 2 \
    --retry-all-errors --retry-max-time 35 http://127.0.0.1:8000/internal/ready
printf '\nAPI verificada na VM. Atualize agora o Windows para o mesmo commit.\n'
