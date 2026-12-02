# Builds the TeleTV launcher package, signs it and installs it on a Samsung TV in developer mode.
# Needs the Tizen extension for VS Code (Baseline SDK in %USERPROFILE%\.tizen-extension-platform)
# and a Samsung certificate profile named "TeleTV" (Certificate Manager, Samsung > TV, with the TV's DUID).
#
# Usage: powershell -ExecutionPolicy Bypass -File tools\install-tv.ps1 -TvIp 192.168.0.20
#
# Note for Hebrew TV menus: the Developer Mode "Host PC IP" fields are filled right to left, so the
# address must be typed reversed on screen (e.g. 192.168.0.16 is entered as 16 . 0 . 168 . 192).
param(
    [Parameter(Mandatory = $true)][string]$TvIp,
    [string]$CertProfile = "TeleTV",
    [string]$Sdk = "$env:USERPROFILE\.tizen-extension-platform\server\sdktools"
)
$ErrorActionPreference = "Stop"
$tz = Join-Path $Sdk "data\tools\tizen-core\tz.exe"
$sdb = Join-Path $Sdk "data\tools\sdb.exe"
$profiles = Join-Path $Sdk "sdk-data\profile\profiles.xml"
foreach ($f in @($tz, $sdb, $profiles)) { if (-not (Test-Path $f)) { throw "Not found: $f (install the Tizen extension for VS Code and create the certificate)" } }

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
New-Item -ItemType Directory -Force (Join-Path $work "app") | Out-Null
Copy-Item (Join-Path $src "*") (Join-Path $work "app") -Recurse
$unsigned = Join-Path $work "unsigned.zip"
Compress-Archive -Path (Join-Path $work "app\*") -DestinationPath $unsigned
$base = Join-Path $work "unsigned.wgt"
Move-Item $unsigned $base
$wgt = Join-Path $work "TeleTV.wgt"

Write-Host "Signing with profile '$CertProfile'..."
& $tz pack -t wgt -s $CertProfile -p $profiles -b $base -o $wgt
if (-not (Test-Path $wgt)) { throw "Signing failed." }

Write-Host "Connecting to the TV at $TvIp..."
& $sdb connect $TvIp | Out-Host
$serial = "${TvIp}:26101"

Write-Host "Installing..."
# "tz install" uninstalls first, which the TV refuses (error 132) once the app exists. Installing the
# signed package over the old one works and keeps the app's data (login, progress).
$app = "TlTvLevy26.TeleTV"
$remote = "/home/owner/share/tmp/sdk_tools/TeleTV.wgt"
& $sdb -s $serial shell 0 was_kill $app | Out-Null
& $sdb -s $serial push $wgt $remote | Out-Host
$out = & $sdb -s $serial shell 0 vd_appinstall $app $remote
$out | Out-Host
if (-not ($out -match "install completed")) { throw "Install failed." }
& $sdb -s $serial shell 0 execute $app | Out-Host
Write-Host "Done. TeleTV is in the TV's Apps list."
