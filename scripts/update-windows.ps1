[CmdletBinding()]
param(
    [switch]$Apply,
    [ValidatePattern('^[0-9a-f]{40}$')][string]$Commit
)

$ErrorActionPreference = 'Stop'
if ($Apply -and -not $Commit) { throw 'Informe -Commit com o SHA completo revisado.' }
$Root = Split-Path -Parent $PSScriptRoot
$Web = Join-Path $Root 'apps\web'
foreach ($Command in @('git', 'node', 'npm.cmd')) {
    if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) { throw "Ferramenta ausente: $Command" }
}
function Invoke-RepoGit {
    & git -C $Root @args
    if ($LASTEXITCODE -ne 0) { throw 'Falha no Git. Nenhum comando posterior será executado.' }
}

if ((Invoke-RepoGit branch --show-current) -ne 'main' -or (Invoke-RepoGit status --porcelain)) {
    throw 'Pare: a branch deve ser main e a árvore limpa. Preserve as alterações locais antes de atualizar.'
}
Invoke-RepoGit fetch origin main
$Current = Invoke-RepoGit rev-parse HEAD
$Target = Invoke-RepoGit rev-parse FETCH_HEAD
Invoke-RepoGit merge-base --is-ancestor $Current $Target
Write-Host "Commit atual: $Current"
Write-Host "Commit disponivel: $Target"
if (-not $Apply) {
    Write-Host 'Conferencia concluida. Para aplicar, informe -Apply e -Commit.'
    return
}
if ($Commit -ne $Target) { throw 'O SHA informado não coincide com o main remoto consultado. Revise a alteração.' }

# Do not stop processes. Avoid npm ci while this checkout's Vite owns native modules.
$VitePath = Join-Path $Web 'node_modules\vite\bin\vite.js'
$ViteProcesses = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.IndexOf($VitePath, [StringComparison]::OrdinalIgnoreCase) -ge 0
})
if ($ViteProcesses.Count) {
    $ViteIds = $ViteProcesses.ProcessId -join ', '
    throw "Feche apenas o Vite deste Maps NOC (PID $ViteIds), pelo terminal/atalho, e tente novamente."
}
Invoke-RepoGit merge --ff-only $Target
Push-Location -LiteralPath $Web
try {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou. Nenhum build foi iniciado.' }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Build falhou. Não inicie a versão até corrigir.' }
}
finally { Pop-Location }

Write-Host 'Build pronto. Reabra seu atalho do Maps NOC para iniciar Vite e tunel SSH.'
Write-Host 'Verifique http://127.0.0.1:5173 e http://127.0.0.1:18000/api/v1/health'
