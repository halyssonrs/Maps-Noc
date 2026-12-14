#!/usr/bin/env bash
# Existing base installation only (Ubuntu API, Windows frontend).
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
umask 077
[[ $EUID != 0 ]] || { echo 'Execute como usuário do checkout; use SOUL_DOCKER_SUDO=1 para Docker com sudo.' >&2; exit 1; }
case "${1:-}:$#" in
    --prepare:1|--network:1|--check:1|--start:1|--status:1|--stop:1) action=$1 ;;
    *) echo 'Uso: bash scripts/zabbix-pilot.sh --prepare | --network | --check | --start | --status | --stop' >&2; exit 2 ;;
esac
envfile=.env.zabbix-pilot
fail() { printf 'Pare: %s\n' "$1" >&2; exit 1; }
[[ ! -L "$envfile" ]] || fail 'O arquivo local de configuração não pode ser um link simbólico.'
if [[ $action == --prepare ]]; then
    if [[ ! -e "$envfile" ]]; then
        (set -o noclobber; cat infra/integrations/zabbix-pilot.env.example > "$envfile")
        echo 'Arquivo .env.zabbix-pilot criado. Preencha a URL HTTPS e o ID do grupo piloto.'
    else
        [[ -f "$envfile" ]] || fail 'O caminho da configuração não é um arquivo.'
        echo 'Configuração existente preservada.'
    fi
    echo 'Siga docs/zabbix-vpn.md para preparar o token e a CA. Nenhum serviço iniciado.'
    exit 0
fi
[[ -f "$envfile" && -r "$envfile" ]] || fail 'Execute --prepare e preencha a configuração.'
project=${SOUL_VM_PROJECT:-soul-maps-noc-limpo}
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail 'Nome do projeto inválido.'
docker=(docker)
case "${SOUL_DOCKER_SUDO:-0}" in
    0) ;;
    1) docker=(sudo -n docker) ;;
    *) fail 'SOUL_DOCKER_SUDO deve ser 0 ou 1.' ;;
esac
for dependency in docker git flock timeout date; do
    command -v "$dependency" >/dev/null || fail "Ferramenta ausente: $dependency"
done
# Explicitly use the pilot file rather than accidental exported shell values.
unset ZABBIX_URL ZABBIX_GROUP_IDS ZABBIX_CA_FILE ZABBIX_INTERVAL_SECONDS
compose=("${docker[@]}" compose --project-name "$project")
[[ ! -f .env ]] || compose+=(--env-file .env)
compose+=(--env-file "$envfile" -f compose.yaml -f compose.zabbix-pilot.yaml --profile inventory --profile zabbix)
# Do not start migrations, the API, PostgreSQL, Redis, or an incident worker.
# Avoid simultaneous manual updater/pilot operation.
gitdir=$(git rev-parse --absolute-git-dir)
exec 9>"$gitdir/soul-update.lock"
flock -n 9 || fail 'Já há atualização ou ativação em andamento.'
"${docker[@]}" info --format '{{.ServerVersion}}' </dev/null >/dev/null || fail 'Sem acesso ao Docker. Se usa sudo, rode sudo -v.'
"${compose[@]}" config --quiet </dev/null
# Check the exact existing inventory stack, not a same-named different checkout.
repo=$(pwd -P)
api=$("${docker[@]}" ps -aq --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=api')
postgres=$("${docker[@]}" ps -aq --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=postgres')
id_re='^[a-f0-9]{12,64}$'
[[ "$api" =~ $id_re && "$postgres" =~ $id_re ]] || fail 'API ou PostgreSQL do projeto existente não encontrado, ou há duplicidade.'
for id in "$api" "$postgres"; do
    [[ "$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$id")" == "$repo" ]] ||
        fail 'O projeto aponta para outro checkout.'
    files=$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")
    case "$files" in
        "$repo/compose.yaml"|"$repo/compose.yaml,$repo/compose.integration-probes.yaml"|"$repo/compose.yaml,$repo/compose.zabbix-pilot.yaml") ;;
        *) fail 'Este roteiro é apenas para Compose base (ou sobreposições de piloto/sonda conhecidas), não para produção/customizado.' ;;
    esac
done
[[ "$("${docker[@]}" inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$postgres")" == "${project}_postgres_data" ]] ||
    fail 'O volume de dados não corresponde ao projeto esperado.'
poller=$("${docker[@]}" ps -aq --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=zabbix-poller' --filter 'label=com.docker.compose.oneoff=False')
if [[ -n "$poller" ]]; then
    [[ "$poller" =~ $id_re ]] || fail 'Há mais de um coletor no projeto.'
    [[ "$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$poller")" == "$repo" ]] ||
        fail 'O coletor existente aponta para outro checkout.'
    files=$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$poller")
    case "$files" in
        "$repo/compose.yaml"|"$repo/compose.yaml,$repo/compose.integration-probes.yaml"|"$repo/compose.yaml,$repo/compose.zabbix-pilot.yaml") ;;
        *) fail 'O coletor existente usa configuração customizada.' ;;
    esac
fi
printf 'Projeto: %s | checkout: %s\n' "$project" "$(git rev-parse --short HEAD)"
if [[ $action == --stop ]]; then
    [[ -n "$poller" ]] || { echo 'Nenhum coletor no projeto.'; exit 0; }
    "${compose[@]}" stop zabbix-poller </dev/null
    echo 'Somente o coletor foi parado. O cache anterior perde validade naturalmente.'
    exit 0
fi
[[ "$("${docker[@]}" inspect --format '{{.State.Health.Status}}' "$postgres")" == healthy ]] ||
    fail 'PostgreSQL não está saudável; confira a instalação antes de prosseguir.'
[[ "$("${docker[@]}" inspect --format '{{.State.Running}}' "$api")" == true ]] ||
    fail 'API local parada. Inicie a instalação existente primeiro.'
if [[ $action == --status ]]; then
    [[ -n "$poller" && "$("${docker[@]}" inspect --format '{{.State.Running}}' "$poller")" == true ]] ||
        fail 'O coletor não está rodando.'
    [[ "$("${docker[@]}" inspect --format '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$poller")" == "$repo/compose.yaml,$repo/compose.zabbix-pilot.yaml" ]] ||
        fail 'O coletor não foi criado pelo roteiro de VPN. Confira-o antes de trocar a configuração.'
    "${compose[@]}" exec -T zabbix-poller python -m app.zabbix_pilot status </dev/null
    exit 0
fi
if [[ $action == --start ]]; then
    [[ -z "$("${docker[@]}" ps -q --filter 'label=com.docker.compose.service=zabbix-poller')" ]] ||
        fail 'Há um coletor Zabbix em execução. Confira o projeto e pare-o explicitamente antes do primeiro piloto.'
    [[ -z "$("${docker[@]}" ps -q --filter "label=com.docker.compose.project=$project" --filter 'label=com.docker.compose.service=incident-worker')" ]] ||
        fail 'Há um worker de incidentes ativo; planeje o piloto sem envio Telegram e pare esse worker antes.'
fi
echo 'Preparando somente a imagem do coletor (sem iniciar serviços)...'
"${compose[@]}" build zabbix-poller </dev/null
echo 'Conferindo API HTTPS de dentro da rede Docker, sem autenticar...'
timeout 45s "${compose[@]}" run --rm --no-deps -T zabbix-poller python -m app.zabbix_pilot network </dev/null
[[ $action != --network ]] || exit 0
echo 'Conferindo migrações locais, token, grupo e permissões de leitura...'
timeout 120s "${compose[@]}" run --rm --no-deps -T zabbix-poller python -m app.zabbix_pilot check </dev/null
[[ $action == --start ]] || { echo 'Pré-teste concluído. Nenhum coletor iniciado.'; exit 0; }
# Avoid counting a previous snapshot created within the same timestamp second.
since=$(( $(date +%s) + 1 ))
sleep 1
echo 'Ativando exclusivamente zabbix-poller...'
"${compose[@]}" up -d --no-deps --no-build zabbix-poller </dev/null
echo 'Aguardando uma coleta live nova (até aproximadamente 2 minutos)...'
deadline=$((SECONDS + 120))
while (( SECONDS < deadline )); do
    if timeout 10s "${compose[@]}" exec -T zabbix-poller python -m app.zabbix_pilot status --since "$since" </dev/null; then
        echo 'Coleta confirmada. Abra Zabbix → Assistente no Maps NOC e revise os vínculos.'
        exit 0
    fi
    sleep 5
done
echo 'A primeira coleta não foi confirmada. O coletor foi deixado em execução para diagnóstico.' >&2
echo 'Use --status ou examine os logs; --stop para interromper apenas o coletor.' >&2
exit 1
