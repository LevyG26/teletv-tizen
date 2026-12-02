# Builds the TeleTV package and installs it on a Samsung TV in developer mode.
# Needs Tizen Studio (C:\tizen-studio) with a Samsung certificate profile named "TeleTV".
# Usage: powershell -ExecutionPolicy Bypass -File tools\install-tv.ps1 -TvIp 192.168.1.50
param(
    [Parameter(Mandatory = $true)][string]$TvIp,
    [string]$CertProfile = "TeleTV",
    [string]$TizenStudio = "C:\tizen-studio"
)
$ErrorActionPreference = "Stop"
$tizen = Join-Path $TizenStudio "tools\ide\bin\tizen.bat"
$sdb = Join-Path $TizenStudio "tools\sdb.exe"
if (-not (Test-Path $tizen)) { throw "Tizen Studio not found at $TizenStudio" }

$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root "tizen"

# Telegram app credentials: asked once, kept only in this gitignored file and in the TV package.
$cfg = Join-Path $src "config.local.js"
if (-not (Test-Path $cfg)) {
    $id = Read-Host "api_id (from my.telegram.org)"
    $hash = Read-Host "api_hash"
    if ($id -notmatch '^\d+$' -or $hash -notmatch '^[0-9a-fA-F]{32}$') { throw "api_id must be a number and api_hash 32 hex characters" }
    "window.TELETV_CREDENTIALS = { apiId: $id, apiHash: '$hash' };" | Out-File -Encoding utf8 $cfg
    Write-Host "Saved credentials to tizen\config.local.js (not committed)."
}

$work = Join-Path $env:TEMP "teletv-wgt"
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force $work | Out-Null
Copy-Item (Join-Path $src "*") $work -Recurse

Write-Host "Connecting to the TV at $TvIp..."
& $sdb connect $TvIp
$serial = "${TvIp}:26101"

Write-Host "Packaging..."
& $tizen package -t wgt -s $CertProfile -- $work
$wgt = Get-ChildItem $work -Filter *.wgt | Select-Object -First 1
if (-not $wgt) { throw "Packaging failed: no .wgt was created. Check the certificate profile '$CertProfile'." }

Write-Host "Installing $($wgt.Name)..."
& $tizen install -n $wgt.Name -s $serial -- $work
Write-Host "Done. TeleTV is in the TV's Apps list."
