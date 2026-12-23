# AGENTS.md — Alcove Developer, Judge & AI Agent Guide

This file gives **Stellar Hacks: Full Orbit** judges and AI coding agents an exact, verified map of the **Alcove** repository, build/test commands, API endpoints, safety invariants, and live Stellar Testnet verification commands.

---

## 1. Repository Layout

```text
alcove/
├── Cargo.toml                         # Rust workspace for the 3 Soroban contracts
├── README.md                          # What it does, Testnet proofs, limits, path to Mainnet
├── AGENTS.md                          # This guide
├── netlify.toml                       # Netlify build and functions (base = apps/web)
├── config/
│   └── deployments.json               # Contract IDs, WASM hashes, recorded transactions; read by the web app, API and keeper
├── scripts/
│   ├── demo.ps1 / demo.sh             # Start API (:4001) and web (:5173)
│   ├── verify-testnet.mjs             # On-chain verifier, 28 checks, no keys or npm packages
│   └── deploy-testnet.mjs             # Fund, deploy, initialize, record the proof transactions
├── contracts/
│   ├── omnibus_vault/src/             # lib.rs, types.rs, events.rs, interfaces.rs, math.rs, test.rs
│   ├── oracle_guard/src/              # lib.rs, test.rs: two-price safety check
│   └── yield_adapter/src/             # lib.rs, test.rs: lends to a Blend v2 pool; fixed-rate mode for tests
└── apps/
    ├── api/                           # Simulated Express + SSE API (port 4001); the web app does not use it
    │   ├── scripts/verify-api.ts      # Address, hookData, HTTP and SSE checks
    │   └── src/
    │       ├── index.ts               # REST and SSE routes
    │       ├── lib/muxedAddress.ts    # CAP-0084 encoder and decoder
    │       └── services/
    │           ├── stellarService.ts  # Testnet RPC status and vault event poller
    │           ├── cctpService.ts     # Simulated Circle CCTP transfer and hookData
    │           └── treasuryEngine.ts  # Simulated accounts, sweeps, harvests and safety check
    └── web/                           # React 19 + Vite + Tailwind v4 (port 5173), reads Testnet directly
        ├── netlify/
        │   ├── lib/stellar.mts        # Read and send helpers for the functions
        │   └── functions/
        │       ├── oracle-keeper.mts  # Every 30 min: USDC prices into OracleGuard, then harvest
        │       └── credit-transfers.mts # Every 5 min: credits plain transfers as the vault operator
        └── src/
            ├── components/            # Layout, AccountDrawer, Holds, ActivityList, MoneyFlow, ui/Primitives
            ├── lib/
            │   ├── deployment.ts      # Typed access to config/deployments.json
            │   ├── sorobanTestnet.ts  # Contract reads and signed transactions
            │   ├── wallet.ts          # Varial wallet, Friendbot-funded browser wallet, demo shop wallet
            │   ├── cctp.ts            # Circle forwarder hookData
            │   ├── safety.ts          # Text for safety-check reasons
            │   └── muxedAddress.ts    # CAP-0084 helper
            ├── store/
            │   ├── treasuryStore.tsx  # Live Testnet state and actions
            │   ├── sandbox.ts         # Simulation mode, pure functions, no transactions
            │   └── routes.ts          # /, /accounts, /bridge, /yield, /safety, /proofs
            └── views/                 # One file per page
```

---

## 2. Core Engineering & Safety Invariants

Any modification to contracts, API, or UI **must preserve** these invariants:

1. **Withdrawals Never Lock:** `OmnibusVault::withdraw` needs the signature of the account owner, and nothing else. Only amounts the owner put on hold are left out. It MUST work while `OracleGuard` is tripped, unavailable, or the vault is paused. The safety check gates **sweeps to yield only**.
2. **O(1) Share Accounting:** `harvest_yield` updates one global share price (`i128`, `10^18` ray). Never add loops over sub-accounts, or a stored list of them, to deposit, sweep, harvest or withdraw.
3. **CAP-0084 Wire Format:** Muxed contract addresses use prefix `W` (`version byte = 22 << 3 = 0xB0`), followed by 32-byte contract hash, 8-byte big-endian `u64` muxed ID, and 2-byte little-endian CRC16-XModem checksum (43 raw bytes → 69 Base32 chars). Always validate byte-for-byte parity against `@stellar/stellar-sdk@17.5.0`.
4. **Label Simulated Data:** Anything not read from or sent to Testnet must be labelled as simulated and must never show a transaction hash or explorer link.
5. **Yield Must Be Backed:** `YieldAdapter` pays yield only from interest its Blend position has earned, or from its reserve in fixed-rate mode. Never from principal.
6. **No Admin Access To Customer Money:** Never add a way for the admin or operator to withdraw from an account, place or collect a hold on it, change its owner, or replace the guard or adapter contract.
7. **Plain Transfers Are Credited Once:** `credit_transfer` is keyed by transaction hash and the event index from the RPC event ID (`Number(id.split('-')[1])` of the `transfer` event, not the `fee` event), and never credits more than the vault's unallocated balance. The functions share one signing key, so their schedules must not overlap.
8. **Holds Take Only What Was Approved:** Only the owner can place a hold. Only the platform it names can collect it, once, up to its amount and before `expires_at`. The unused part and expired holds become free without a transaction. An account has at most 10 open holds of at most 30 days each, so the loop over them is bounded. Holds must stay collectable while the vault is paused or the breaker is tripped.
9. **Protocol 30 Toolchain Target:** All Soroban contracts target **`wasm32v1-none`** with **`soroban-sdk = "30.1.0"`** and **Stellar CLI `30.1.0`**.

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

### On-Chain Verification (28 Checks, No Keys)

```bash
node scripts/verify-testnet.mjs
```

### Soroban Smart Contracts (`soroban-sdk 30.1.0`, `wasm32v1-none`)

**Run all 46 contract tests from the workspace root:**
```bash
cargo test --workspace
```
*(Windows hosts without MSVC `link.exe`: `cargo +stable-x86_64-pc-windows-gnu test --workspace`)*

**Compile release WASMs (needs Stellar CLI 30.1.0 and `rustup target add wasm32v1-none`):**
```bash
stellar contract build
```
*(Windows hosts without MSVC: set `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` first.)*

Run it from the workspace root. Do not use plain `cargo build` for release WASMs; it fails with `soroban-sdk 30.1`. The files are written to `target/wasm32v1-none/release/<crate>.wasm`.

### Backend API (`apps/api`, Node >= 22.12)

```bash
cd apps/api
npm install
npm run typecheck     # tsc --noEmit
npm run verify        # CAP-0084 and hookData checks, then HTTP and SSE tests
npm run dev           # Hot-reload server on http://localhost:4001
```

### Web Dashboard (`apps/web`, Node >= 22.12)

```bash
cd apps/web
npm install
npm run typecheck     # tsc --noEmit
npm run build         # tsc -b && vite build
npm run dev           # Vite dev server on http://localhost:5173
```

---

## 4. API Health & Endpoint Reference (`http://localhost:4001`)

Accounts, balances, transfers and prices from this API are **simulated**; no route sends a transaction. Only the network status in `/api/health` and the vault event poller read Testnet.

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Testnet RPC status, latest ledger, contract IDs, and a notice that the rest is simulated |
| `GET` | `/api/overview` | Simulated treasury snapshot |
| `GET` | `/api/accounts` | List the simulated `W...` accounts |
| `GET` | `/api/accounts/:muxedId` | One account and the byte breakdown of its address |
| `POST` | `/api/accounts/spawn` | Compute up to 50 new addresses |
| `POST` | `/api/accounts/:muxedId/deposit` | Simulated deposit (`native_w`, `cctp_base` or `cctp_eth`) |
| `POST` | `/api/accounts/:muxedId/withdraw` | Simulated withdrawal; returns `200` even while the breaker is tripped |
| `POST` | `/api/sweep` | Simulated sweep; returns `423 Locked` while the breaker is tripped |
| `POST` | `/api/harvest` | Simulated harvest |
| `GET` | `/api/oracle/status` | Simulated prices checked with the contract's formulas and limits |
| `POST` | `/api/oracle/simulate-attack` | `price_spike`, `depeg` or `stale` |
| `POST` | `/api/oracle/reset` | Restore normal simulated prices |
| `GET` | `/api/cctp/transfers` | Simulated bridge transfers |
| `POST` | `/api/cctp/initiate` | Build a `CctpForwarder` payload and simulate the transfer |
| `GET` | `/api/inspect/:wAddress` | Decode and validate a `W...` address |
| `POST` | `/api/inspect/encode` | Encode `{ contractId?, muxedId }` into a `W...` address |
| `GET` | `/api/events` | Recent activity (`?limit=50`) |
| `GET` | `/api/stream` | Server-Sent Events stream |

Quick health check:
```bash
curl -s http://localhost:4001/api/health
```

---

## 5. Live Stellar Testnet Verification Commands

All commands below use `--send no` (read-only simulation against live Testnet RPC) and require **no secret keys**. Live hosted frontend: **https://usealcove.netlify.app**.

### Deployed Testnet Contract IDs
- **`OmnibusVault`:** `CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62`
- **`OracleGuard`:** `CBFP3PFOVFVVQO7YWIKEXIA5JQADAHLU4TXI3EWBZ6VH2QVYRSECWGXE`
- **`YieldAdapter`:** `CDBDJWXFCL2KSOXYDZTDU5HNSEF5C5CMHFAAHYYIKLNBHP5Y5E4QZI74`
- **`W...` address of account `#1001`:** `WAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGAAAAAAAAAAD5ETBE`

### 1. Read Live `OmnibusVault` Metrics (`share_price_ray`, TVL, Oracle State)
```bash
stellar contract invoke \
  --id CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62 \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_vault_metrics
```

### 2. Inspect Live CAP-0084 Sub-Account `#1001` Balance & Shares
```bash
stellar contract invoke \
  --id CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62 \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_sub_account --muxed_id 1001
```

### 3. Check Live `OracleGuard` Safety Report
```bash
stellar contract invoke \
  --id CBFP3PFOVFVVQO7YWIKEXIA5JQADAHLU4TXI3EWBZ6VH2QVYRSECWGXE \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- check_safety
```

### 4. Inspect Live `YieldAdapter` Strategy & Reserve State
```bash
stellar contract invoke \
  --id CDBDJWXFCL2KSOXYDZTDU5HNSEF5C5CMHFAAHYYIKLNBHP5Y5E4QZI74 \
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
