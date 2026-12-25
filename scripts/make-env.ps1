# Writes .env from .env.example, replacing every CHANGEME with a fresh random secret.
# Usage (from the repo root):  powershell -ExecutionPolicy Bypass -File scripts/make-env.ps1
$root = Split-Path -Parent $PSScriptRoot
$target = Join-Path $root ".env"
if (Test-Path $target) { Write-Host ".env already exists; delete it first to regenerate."; exit 1 }
function New-Secret([int]$bytes) {
    $b = New-Object byte[] $bytes
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
    -join ($b | ForEach-Object { $_.ToString("x2") })
}
$lines = Get-Content (Join-Path $root ".env.example") | ForEach-Object {
    if ($_ -match '^LANGFUSE_ENCRYPTION_KEY=') { "LANGFUSE_ENCRYPTION_KEY=$(New-Secret 32)" }          # 64 hex chars
    elseif ($_ -match '^(LANGFUSE_INIT_PROJECT_PUBLIC_KEY)=') { "$($Matches[1])=pk-lf-$(New-Secret 16)" }
    elseif ($_ -match '^(LANGFUSE_INIT_PROJECT_SECRET_KEY)=') { "$($Matches[1])=sk-lf-$(New-Secret 16)" }
    elseif ($_ -match '^([A-Z_]+)=CHANGEME') { "$($Matches[1])=$(New-Secret 24)" }
    else { $_ }
}
[IO.File]::WriteAllLines($target, [string[]]$lines)   # UTF-8 without BOM on both PowerShell 5.1 and 7
Write-Host "Wrote $target with random secrets. Grafana login: admin / GRAFANA_ADMIN_PASSWORD from .env"
