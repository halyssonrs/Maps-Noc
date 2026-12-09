$ErrorActionPreference = 'Stop'

$secretDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) '.secrets'
[void][IO.Directory]::CreateDirectory($secretDirectory)
[void][IO.Directory]::CreateDirectory((Join-Path $secretDirectory 'zabbix'))
[void][IO.Directory]::CreateDirectory((Join-Path $secretDirectory 'radius'))
[void][IO.Directory]::CreateDirectory((Join-Path $secretDirectory 'netbox'))
$random = [Security.Cryptography.RandomNumberGenerator]::Create()
try {
    foreach ($secretName in @('postgres_password', 'inventory_db_password')) {
        $secretPath = Join-Path $secretDirectory $secretName
        if (Test-Path -LiteralPath $secretPath -PathType Leaf) {
            Write-Output "Segredo local existente: $secretName"
            continue
        }
        $bytes = New-Object byte[] 32
        $random.GetBytes($bytes)
        $password = [Text.Encoding]::ASCII.GetBytes([Convert]::ToBase64String($bytes))
        $file = [IO.File]::Open($secretPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try {
            $file.Write($password, 0, $password.Length)
        } finally {
            $file.Dispose()
        }
        Write-Output "Segredo local criado: $secretName"
    }
} finally {
    $random.Dispose()
}
