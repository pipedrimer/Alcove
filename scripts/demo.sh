#!/usr/bin/env bash
set -euo pipefail

# MuxSweep 1-command Judge Demo Launcher (macOS / Linux / Git Bash)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
API_DIR="$REPO_ROOT/apps/api"
WEB_DIR="$REPO_ROOT/apps/web"
DEPLOY_JSON="$REPO_ROOT/config/deployments.json"

SKIP_INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --skip-install) SKIP_INSTALL=1 ;;
  esac
done

echo ""
echo "================================================================"
echo "  MuxSweep — Stellar Testnet Institutional Treasury Demo"
echo "================================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 22.12) is required. Install from https://nodejs.org/" >&2
  exit 1
fi
echo "[env] Node.js: $(node -v)"

# Ensure apps/api/.env exists
if [[ ! -f "$API_DIR/.env" && -f "$API_DIR/.env.example" ]]; then
  cp "$API_DIR/.env.example" "$API_DIR/.env"
  echo "[env] Created apps/api/.env from .env.example"
fi

# Install dependencies if missing
if [[ "$SKIP_INSTALL" -eq 0 ]]; then
  if [[ -f "$API_DIR/package.json" && ! -d "$API_DIR/node_modules" ]]; then
    echo "[setup] Installing @muxsweep/api dependencies..."
    (cd "$API_DIR" && npm install --no-audit --no-fund)
  fi
  if [[ -f "$WEB_DIR/package.json" && ! -d "$WEB_DIR/node_modules" ]]; then
    echo "[setup] Installing @muxsweep/web dependencies..."
    (cd "$WEB_DIR" && npm install --no-audit --no-fund)
  fi
fi

# Print Stellar Testnet deployment metadata if available
if [[ -f "$DEPLOY_JSON" ]]; then
  node -e '
    const fs = require("fs");
    const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    console.log("");
    console.log(`[testnet] Status: ${d.status}  |  Network: ${d.network}`);
    for (const [label, key] of [["OracleGuard ", "oracleGuard"], ["YieldAdapter", "yieldAdapter"], ["OmnibusVault", "omnibusVault"]]) {
      const c = d.contracts && d.contracts[key];
      if (c && c.contractId) {
        console.log(`  ${label}: ${c.contractId}`);
        if (c.explorerUrl) console.log(`                ${c.explorerUrl}`);
      }
    }
    if (d.muxedDemo && d.muxedDemo.muxedAddress) {
      console.log(`  CAP-0084 Muxed: ${d.muxedDemo.muxedAddress} (sub-account #${d.muxedDemo.subAccountId})`);
    }
    if (Array.isArray(d.transactions) && d.transactions.length > 0) {
      console.log(`  Live Txns   : ${d.transactions.length} verified on Stellar Testnet (see config/deployments.json)`);
    }
  ' "$DEPLOY_JSON" || true
fi

API_PID=""
WEB_PID=""

cleanup() {
  echo ""
  echo "[stop] Shutting down MuxSweep demo services..."
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
  fi
  if [[ -n "$WEB_PID" ]] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  echo "[stop] Done."
}
trap cleanup EXIT INT TERM

echo ""
echo "[start] Launching @muxsweep/api on http://localhost:4001 ..."
(cd "$API_DIR" && npm run dev) &
API_PID=$!

echo "[start] Launching @muxsweep/web on http://localhost:5173 ..."
(cd "$WEB_DIR" && npm run dev) &
WEB_PID=$!

sleep 3

echo ""
echo "================================================================"
echo "  MuxSweep Demo Services Running"
echo "================================================================"
echo "  Web Dashboard : http://localhost:5173"
echo "  Backend API   : http://localhost:4001"
echo "  API Health    : http://localhost:4001/api/health"
echo "  Testnet RPC   : https://soroban-testnet.stellar.org"
echo "  Deployments   : config/deployments.json"
echo ""
echo "Press Ctrl+C to stop both services."

wait
