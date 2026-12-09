param([string]$ComposeExecutable)

$ErrorActionPreference = 'Stop'
$priorDemo = $env:SOUL_INVENTORY_DEMO
$env:SOUL_INVENTORY_DEMO = 'true'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $projectRoot
try {
    & (Join-Path $PSScriptRoot 'init-dev.ps1')

    if ($ComposeExecutable) {
        $composeCommand = $ComposeExecutable
        $composePrefix = @()
    } else {
        $composeCommand = 'docker'
        $composePrefix = @('compose')
    }

    & $composeCommand @composePrefix -p soul-maps-noc-stage1 config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Configuração do Compose inválida.' }

    & $composeCommand @composePrefix -p soul-maps-noc-stage1 up -d --wait --wait-timeout 180
    if ($LASTEXITCODE -ne 0) { throw 'Os serviços do Compose não ficaram saudáveis.' }

    # Use the migration owner inside the local container over its Unix socket.
    Get-Content -Raw -LiteralPath 'tests/stage1/database.sql' |
        & $composeCommand @composePrefix -p soul-maps-noc-stage1 exec -T postgres psql -X -v ON_ERROR_STOP=1 -U soul_admin -d soul_maps_noc -f -
    if ($LASTEXITCODE -ne 0) { throw 'Falha nos testes SQL da etapa 1.' }

    $redisKey = 'test:stage1:' + [Guid]::NewGuid().ToString('N')
    $stored = & $composeCommand @composePrefix -p soul-maps-noc-stage1 exec -T redis redis-cli SET $redisKey ready EX 60
    if ($LASTEXITCODE -ne 0 -or $stored -cne 'OK') { throw 'Falha na escrita do Redis.' }
    $value = & $composeCommand @composePrefix -p soul-maps-noc-stage1 exec -T redis redis-cli GET $redisKey
    if ($LASTEXITCODE -ne 0 -or $value -cne 'ready') { throw 'Falha na leitura do Redis.' }
    & $composeCommand @composePrefix -p soul-maps-noc-stage1 exec -T redis redis-cli DEL $redisKey | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao remover a chave de teste.' }

    Write-Output 'Testes da etapa 1 concluídos com sucesso.'
} finally {
    $env:SOUL_INVENTORY_DEMO = $priorDemo
    Pop-Location
}
