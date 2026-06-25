<#
.SYNOPSIS
  Start Chrome with remote debugging for GLM purchase monitoring.
.DESCRIPTION
  Launches Chrome with --remote-debugging-port and a dedicated persistent
  profile. Log in once in that Chrome window and the session will be reused.
#>

param(
    [int]$Port = 9222,
    [string]$UserDataDir = "$PSScriptRoot\.chrome-debug",
    [string]$ProfileDirectory = "Default",
    [string]$Url = "https://bigmodel.cn/glm-coding",
    [string]$ChromePath = ""
)

$ErrorActionPreference = "Stop"
$debugUrl = "http://127.0.0.1:$Port/json/version"

try {
    $version = Invoke-RestMethod -Uri $debugUrl -TimeoutSec 2
    Write-Host "[OK] Chrome debugging already available: $debugUrl" -ForegroundColor Green
    Write-Host "     Browser: $($version.Browser)" -ForegroundColor Green
    Write-Host "Now run: node index.mjs" -ForegroundColor Yellow
    exit 0
} catch {
    # Not running yet.
}

if (!$ChromePath) {
    $candidates = @(
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe"
    )
    $ChromePath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}

if (!$ChromePath -or !(Test-Path $ChromePath)) {
    throw "Chrome.exe not found. Pass -ChromePath explicitly."
}

New-Item -ItemType Directory -Force -Path $UserDataDir | Out-Null
$resolvedUserDataDir = (Resolve-Path -LiteralPath $UserDataDir).Path

$argsList = @(
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=$Port",
    "--user-data-dir=$resolvedUserDataDir",
    "--profile-directory=$ProfileDirectory",
    "--no-first-run",
    "--no-default-browser-check",
    $Url
)

Write-Host "[*] Starting Chrome with remote debugging..." -ForegroundColor Cyan
Write-Host "    Chrome:  $ChromePath"
Write-Host "    Profile: $resolvedUserDataDir"
Write-Host "    Debug:   $debugUrl"
Write-Host "    URL:     $Url"
Write-Host ""
Write-Host "If this profile is not logged in, log in once in the opened Chrome window." -ForegroundColor Yellow

Start-Process -FilePath $ChromePath -ArgumentList $argsList

Write-Host "[*] Waiting for debug port..." -ForegroundColor Cyan
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    try {
        $version = Invoke-RestMethod -Uri $debugUrl -TimeoutSec 2
        Write-Host "[OK] Chrome debugging ready: $debugUrl" -ForegroundColor Green
        Write-Host "     Browser: $($version.Browser)" -ForegroundColor Green
        Write-Host "Now run: node index.mjs" -ForegroundColor Yellow
        exit 0
    } catch {
        Write-Host "." -NoNewline
    }
}

Write-Host ""
Write-Host "[!] Debug port not reachable after 30s." -ForegroundColor Red
Write-Host "    Try another port, for example: .\start_chrome.ps1 -Port 9223" -ForegroundColor Red
exit 1
