# AGENTS.md — MuxSweep Developer, Judge & AI Agent Guide

This file gives **Stellar Hacks: Full Orbit** judges and AI coding agents an exact, verified map of the **MuxSweep** repository, build/test commands, API endpoints, safety invariants, and live Stellar Testnet verification commands.

---

## 1. Repository Layout

```text
muxsweep/
├── Cargo.toml                         # Root Rust workspace for all 3 Soroban Protocol 30 crates
├── LICENSE                            # MIT License
├── README.md                          # Pitch, Mixtape tracks, live Testnet proofs, mainnet roadmap
├── AGENTS.md                          # This guide (commands, invariants, live CLI verification)
├── netlify.toml                       # Netlify build & Functions config (base = apps/web)
├── config/
│   └── deployments.json               # Network metadata, external Protocol 30 contracts, deploy manifest
├── scripts/
│   ├── demo.ps1                       # 1-command Windows PowerShell launcher (API :4001 + Web :5173)
│   ├── demo.sh                        # 1-command macOS/Linux/Git Bash launcher (API :4001 + Web :5173)
│   ├── verify-testnet.mjs             # Zero-key live RPC + Horizon verifier (21/21 checks)
│   └── deploy-testnet.mjs             # Zero-dependency Node script: Friendbot fund, deploy, init, verify
├── contracts/                         # 3 Soroban crates in root Cargo workspace
│   ├── omnibus_vault/                 # CAP-0084 W... deposit router, O(1) share accounting, CCTP hook
│   │   ├── Cargo.toml                 # soroban-sdk = "30.1.0"
│   │   └── src/lib.rs
│   ├── oracle_guard/                  # SEP-40 dual-oracle (External + DEX) circuit breaker
│   │   ├── Cargo.toml                 # soroban-sdk = "30.1.0"
│   │   └── src/lib.rs
│   └── yield_adapter/                 # Blend v2.1 yield adapter & real-token yield reserve
│       ├── Cargo.toml                 # soroban-sdk = "30.1.0"
│       └── src/lib.rs
└── apps/
    ├── api/                           # @muxsweep/api — Express + TypeScript + SSE (port 4001)
    │   ├── package.json               # @stellar/stellar-sdk ^17.5.0, express, zod, tsx
    │   ├── scripts/verify-api.ts      # End-to-end CAP-0084 StrKey + HTTP + SSE smoke test
    │   └── src/
    │       ├── index.ts               # REST & SSE route definitions
    │       ├── lib/muxedAddress.ts    # CAP-0084 (0xB0 / W...) encoder, decoder & CRC16 verifier
    │       └── services/
    │           ├── stellarService.ts  # Live Soroban Testnet RPC poller
    │           ├── cctpService.ts     # Circle CCTP V2 Domain 6 -> Domain 27 forwarder payload engine
    │           └── treasuryEngine.ts  # Virtual sub-accounts, O(1) sweep/harvest, oracle defense state
    └── web/                           # @muxsweep/web — React 19 + Vite + Tailwind v4 (port 5173)
        ├── package.json               # @stellar/stellar-sdk ^17.5.0, @stellar/varial-sdk ^7.0.0
        ├── netlify/functions/
        │   └── oracle-keeper.mts      # 30-min Netlify Scheduled Function keeping Testnet OracleGuard fresh
        └── src/
            ├── lib/wallet.ts          # Varial Wallet v7 + 1-click Friendbot Testnet Wallet + Demo Signer
            ├── lib/sorobanTestnet.ts  # Direct browser-to-Testnet Soroban RPC & tx signing client
            ├── lib/muxedAddress.ts    # Client-side CAP-0084 W... helper
            ├── store/treasuryStore.tsx# Live Testnet + optional Sandbox state store
            └── views/                 # Overview, VirtualAccountFactory, CctpBridge, YieldEngine,
                                       # OracleDefense, ProtocolInspector
```

---

## 2. Core Engineering & Safety Invariants

Any modification to contracts, API, or UI **must preserve** these invariants:

1. **Withdrawals Never Lock:** `OmnibusVault::withdraw` MUST remain permissionless and executable even when `OracleGuard` has tripped the circuit breaker (`oracle_healthy == false`). Circuit breakers gate **outbound `sweep_to_yield` only**, never user exits.
2. **O(1) Share Accounting:** Yield distribution in `OmnibusVault::harvest_yield` updates a single global `share_price_ray` (`10^18` fixed-point ray). Never introduce O(N) loops over sub-accounts on deposit, sweep, or harvest.
3. **CAP-0084 Wire Format:** Muxed contract addresses use prefix `W` (`version byte = 22 << 3 = 0xB0`), followed by 32-byte contract hash, 8-byte big-endian `u64` muxed ID, and 2-byte little-endian CRC16-XModem checksum (43 raw bytes → 69 Base32 chars). Always validate byte-for-byte parity against `@stellar/stellar-sdk@17.5.0`.
4. **Protocol 30 Toolchain Target:** All Soroban contracts target **`wasm32v1-none`** with **`soroban-sdk = "30.1.0"`** and **Stellar CLI `30.1.0`**.

---

## 3. Exact Build & Test Commands

### 1-Command Local Startup (API + Web)

```powershell
# Windows (PowerShell)
.\scripts\demo.ps1
# Optional: .\scripts\demo.ps1 -OpenBrowser -SkipInstall
```

```bash
# macOS / Linux / Git Bash
./scripts/demo.sh
# Optional: ./scripts/demo.sh --skip-install
```

### Zero-Key On-Chain Verification (`21/21` Checks)

```bash
node scripts/verify-testnet.mjs
```

### Soroban Smart Contracts (`soroban-sdk 30.1.0`, `wasm32v1-none`)

**Run all 24 Rust unit tests from the workspace root:**
```bash
cargo test --workspace
```
*(Windows hosts without MSVC `link.exe`: `cargo +stable-x86_64-pc-windows-gnu test --workspace`)*

**Compile release WASMs (`wasm32v1-none`):**
```powershell
# PowerShell (ensure target installed: rustup target add wasm32v1-none)
foreach ($c in 'omnibus_vault','oracle_guard','yield_adapter') {
  Push-Location "contracts\$c"
  cargo build --target wasm32v1-none --release
  Pop-Location
}
```
```bash
# Bash
for c in omnibus_vault oracle_guard yield_adapter; do
  (cd "contracts/$c" && cargo build --target wasm32v1-none --release)
done
```
Compiled WASMs are emitted to `contracts/<crate>/target/wasm32v1-none/release/<crate>.wasm`.

### Backend API (`apps/api`, Node >= 18)

```bash
cd apps/api
npm install
npm run typecheck     # tsc --noEmit
npm run verify        # Runs CAP-0084 StrKey parity checks + live HTTP & SSE smoke tests on :4001
npm run dev           # Hot-reload server on http://localhost:4001
```

### Web Dashboard (`apps/web`, Node >= 18)

```bash
cd apps/web
npm install
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build
npm run dev           # Vite dev server on http://localhost:5173
```

---

## 4. API Health & Endpoint Reference (`http://localhost:4001`)

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Live Stellar Testnet RPC connection status, latest Protocol 30 ledger, latency, CAP-0084 codec status, and CCTP Domain 27 contracts |
| `GET` | `/api/overview` | Full treasury snapshot (TVL, active accounts, 4 dollar sleeves, Blend APY, oracle status) |
| `GET` | `/api/accounts` | List all CAP-0084 `W...` virtual sub-accounts |
| `GET` | `/api/accounts/:muxedId` | Sub-account detail + raw CAP-0084 StrKey byte breakdown |
| `POST` | `/api/accounts/spawn` | Batch-spawn up to 50 `W...` sub-accounts at `$0` gas / `0` rent bytes |
| `POST` | `/api/accounts/:muxedId/deposit` | Deposit via `native_w`, `cctp_base`, or `cctp_eth` |
| `POST` | `/api/accounts/:muxedId/withdraw` | Permissionless withdrawal (returns `200` even while oracle breaker is tripped) |
| `POST` | `/api/sweep` | O(1) idle liquidity sweep to yield (returns `423 Locked` when oracle breaker is tripped) |
| `POST` | `/api/harvest` | O(1) yield harvest updating global share index |
| `GET` | `/api/oracle/status` | Current SEP-40 dual-oracle status & deviation metrics |
| `POST` | `/api/oracle/simulate-attack` | Trigger `yieldblox_vwap`, `depeg`, or `stale` attack simulation |
| `POST` | `/api/oracle/reset` | Reset oracle guard to healthy state |
| `GET` | `/api/cctp/transfers` | List Circle CCTP V2 transfers & Domain 27 contract map |
| `POST` | `/api/cctp/initiate` | Generate CCTP V2 `CctpForwarder` payload & start attestation tracker |
| `GET` | `/api/inspect/:wAddress` | Decode and validate any `W...` CAP-0084 address (`0xB0`, contract ID, `u64`, CRC16) |
| `POST` | `/api/inspect/encode` | Encode `{ contractId?, muxedId }` into a `W...` address |
| `GET` | `/api/events` | Recent activity log (`?limit=50`) |
| `GET` | `/api/stream` | Server-Sent Events (SSE) live stream (`hello`, 1s `tick`, deposit/sweep/oracle events) |

Quick health check:
```bash
curl -s http://localhost:4001/api/health
```

---

## 5. Live Stellar Testnet Verification Commands

All commands below use `--send no` (read-only simulation against live Testnet RPC) and require **no secret keys**. Live hosted frontend: **https://muxsweep.netlify.app**.

### Deployed Testnet Contract IDs
- **`OmnibusVault`:** `CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A`
- **`OracleGuard`:** `CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F`
- **`YieldAdapter`:** `CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK`
- **CAP-0084 Demo `W...` Address (`#1001`):** `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO`

### 1. Read Live `OmnibusVault` Metrics (`share_price_ray`, TVL, Oracle State)
```bash
stellar contract invoke \
  --id CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_vault_metrics
```

### 2. Inspect Live CAP-0084 Sub-Account `#1001` Balance & Shares
```bash
stellar contract invoke \
  --id CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_sub_account --muxed_id 1001
```

### 3. Check Live `OracleGuard` Safety Report
```bash
stellar contract invoke \
  --id CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- check_safety
```

### 4. Inspect Live `YieldAdapter` Strategy & Reserve State
```bash
stellar contract invoke \
  --id CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_strategy_info
```

### 5. Re-Deploy & Re-Verify Fresh Contracts on Testnet (Optional)
```bash
node scripts/deploy-testnet.mjs
```
(Supports `--fund-only`, `--fresh`, `--skip-demo-txs`, and `--asset <C...>`.)
