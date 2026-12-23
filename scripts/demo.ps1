#!/usr/bin/env pwsh
<#
.SYNOPSIS
  MuxSweep 1-command Judge Demo Launcher (Windows PowerShell)
.DESCRIPTION
  Ensures dependencies and environment files are ready, starts apps/api (port 4001)
  and apps/web (port 5173), prints live local + Stellar Testnet verification URLs,
  and cleanly shuts down both services on Ctrl+C.
#>
param(
  [switch]$SkipInstall,
  [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot  = Split-Path -Parent $ScriptDir
$ApiDir    = Join-Path $RepoRoot 'apps\api'
$WebDir    = Join-Path $RepoRoot 'apps\web'
$DeployJson = Join-Path $RepoRoot 'config\deployments.json'

function Write-Header($msg) {
  Write-Host ""
  Write-Host "================================================================" -ForegroundColor Cyan
  Write-Host "  $msg" -ForegroundColor Cyan
  Write-Host "================================================================" -ForegroundColor Cyan
}

Write-Header "MuxSweep -- Stellar Testnet Institutional Treasury Demo"

# 1. Verify Node.js & npm
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js is required (>= 22.12). Install from https://nodejs.org/"
  exit 1
}
$nodeVer = (& node -v).Trim()
Write-Host "[env] Node.js: $nodeVer" -ForegroundColor DarkGray

# 2. Ensure apps/api/.env exists
$apiEnv        = Join-Path $ApiDir '.env'
$apiEnvExample = Join-Path $ApiDir '.env.example'
if (-not (Test-Path $apiEnv) -and (Test-Path $apiEnvExample)) {
  Copy-Item $apiEnvExample $apiEnv
  Write-Host "[env] Created apps/api/.env from .env.example" -ForegroundColor Yellow
}

# 3. Install dependencies if missing
if (-not $SkipInstall) {
  if ((Test-Path (Join-Path $ApiDir 'package.json')) -and -not (Test-Path (Join-Path $ApiDir 'node_modules'))) {
    Write-Host "[setup] Installing @muxsweep/api dependencies..." -ForegroundColor Yellow
    Push-Location $ApiDir
    try { npm install --no-audit --no-fund } finally { Pop-Location }
  }
  if ((Test-Path (Join-Path $WebDir 'package.json')) -and -not (Test-Path (Join-Path $WebDir 'node_modules'))) {
    Write-Host "[setup] Installing @muxsweep/web dependencies..." -ForegroundColor Yellow
    Push-Location $WebDir
    try { npm install --no-audit --no-fund } finally { Pop-Location }
  }
}

# 4. Print Stellar Testnet deployment metadata if available
if (Test-Path $DeployJson) {
  try {
    $dep = Get-Content $DeployJson -Raw | ConvertFrom-Json
    Write-Host ""
    Write-Host "[testnet] Status: $($dep.status)  |  Network: $($dep.network)" -ForegroundColor Green
    if ($dep.contracts.oracleGuard.contractId) {
      Write-Host "  OracleGuard   : $($dep.contracts.oracleGuard.contractId)" -ForegroundColor Gray
      Write-Host "                  $($dep.contracts.oracleGuard.explorerUrl)" -ForegroundColor DarkCyan
    }
    if ($dep.contracts.yieldAdapter.contractId) {
      Write-Host "  YieldAdapter  : $($dep.contracts.yieldAdapter.contractId)" -ForegroundColor Gray
      Write-Host "                  $($dep.contracts.yieldAdapter.explorerUrl)" -ForegroundColor DarkCyan
    }
    if ($dep.contracts.omnibusVault.contractId) {
      Write-Host "  OmnibusVault  : $($dep.contracts.omnibusVault.contractId)" -ForegroundColor Gray
      Write-Host "                  $($dep.contracts.omnibusVault.explorerUrl)" -ForegroundColor DarkCyan
    }
    if ($dep.muxedDemo -and $dep.muxedDemo.muxedAddress) {
      $muxAddr = $dep.muxedDemo.muxedAddress
      $muxId   = $dep.muxedDemo.subAccountId
      Write-Host ("  CAP-0084 Muxed: {0} (sub-account #{1})" -f $muxAddr, $muxId) -ForegroundColor Magenta
    }
    if ($dep.transactions -and $dep.transactions.Count -gt 0) {
      Write-Host "  Live Txns     : $($dep.transactions.Count) verified on Stellar Testnet (see config/deployments.json)" -ForegroundColor Green
    }
  } catch {
    Write-Host "[testnet] Could not parse config/deployments.json: $_" -ForegroundColor Yellow
  }
}

# 5. Start API and Web processes
$npmCmd = (Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not $npmCmd) { $npmCmd = 'npm' }

Write-Host ""
Write-Host "[start] Launching @muxsweep/api on http://localhost:4001 ..." -ForegroundColor Cyan
$apiProc = Start-Process -FilePath $npmCmd -ArgumentList @('run', 'dev') -WorkingDirectory $ApiDir -PassThru -NoNewWindow

Write-Host "[start] Launching @muxsweep/web on http://localhost:5173 ..." -ForegroundColor Cyan
$webProc = Start-Process -FilePath $npmCmd -ArgumentList @('run', 'dev') -WorkingDirectory $WebDir -PassThru -NoNewWindow

# 6. Wait briefly for readiness
Start-Sleep -Seconds 3

Write-Header "MuxSweep Demo Services Running"
Write-Host "  Web Dashboard : http://localhost:5173" -ForegroundColor Green
Write-Host "  Backend API   : http://localhost:4001" -ForegroundColor Green
Write-Host "  API Health    : http://localhost:4001/api/health" -ForegroundColor Green
Write-Host "  Testnet RPC   : https://soroban-testnet.stellar.org" -ForegroundColor DarkCyan
Write-Host "  Deployments   : config/deployments.json" -ForegroundColor Gray
Write-Host ""
Write-Host "Press Ctrl+C to stop both services." -ForegroundColor Yellow

if ($OpenBrowser) {
  Start-Process "http://localhost:5173"
}

try {
  while (-not $apiProc.HasExited -and -not $webProc.HasExited) {
    Start-Sleep -Milliseconds 500
  }
} finally {
  Write-Host ""
  Write-Host "[stop] Shutting down MuxSweep demo services..." -ForegroundColor Yellow
  foreach ($proc in @($apiProc, $webProc)) {
    if ($proc -and -not $proc.HasExited) {
      try {
        # Kill entire process tree on Windows so child tsx/vite processes do not linger
        & taskkill /PID $proc.Id /T /F 2>$null | Out-Null
      } catch {
        Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      }
    }
  }
  Write-Host "[stop] Done." -ForegroundColor Green
}
