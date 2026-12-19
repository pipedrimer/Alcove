# MuxSweep

> **Unlimited `$0`-gas virtual deposit addresses (`W...`), 1-click cross-chain USDC via Circle CCTP Domain 27, auto-sweeping Blend v2.1 yield, and a YieldBlox-proof dual-oracle circuit breaker where user withdrawals never lock.**

**Built for Stellar Hacks: Full Orbit (December 2026)** — connecting four live 2026 Stellar Protocol 30 ("Bell") building blocks into a single institutional omnibus treasury rail.

---

## What Is MuxSweep?

**MuxSweep** lets any app issue millions of unique, deterministic **`W...` virtual deposit addresses (CAP-0084)** backed by a single Soroban `OmnibusVault` contract — eliminating the base-reserve XLM, trustline setup, and account-creation gas previously required for every user sub-account. Incoming native deposits and 1-click Circle CCTP V2 cross-chain USDC transfers (Base Sepolia → Stellar Domain 27) automatically pool into Blend v2.1 yield with **O(1) share-index accounting**, protected by a **SEP-40 dual-oracle safety guard** that freezes outbound sweeps during price manipulation while keeping permissionless user withdrawals open at all times.

---

## Who It Is For

- **Fintechs & Neobanks:** Issue instant, zero-cost `W...` deposit addresses for every retail or business customer while earning unified institutional yield on idle balances.
- **Remittance Corridors (`MGUSD`):** Route cross-border settlement flows with deterministic per-corridor or per-recipient `u64` sub-account IDs and zero trustline onboarding friction.
- **B2B Payroll & Invoicing Platforms:** Generate one unique `W...` address per invoice, contractor, or treasury department and reconcile every deposit on-chain in O(1).
- **RWA Treasuries (`YLDS` / `SWEEP`):** Allocate idle dollar liquidity across multi-dollar treasury sleeves (`USDC`, `USDT0`, `YLDS`, `MGUSD`) with auditable share-price math.
- **AI Agent Platforms:** Provision isolated virtual sub-accounts for autonomous agents on demand at `$0` gas and `0` bytes of ledger rent, with hardware-grade oracle circuit breakers capping downside risk.

---

## 2026 Stellar Mixtape: 4 Live Tracks Connected

| # | Track | Protocol / Stack | How MuxSweep Uses It |
| :-: | :--- | :--- | :--- |
| **1** | **Protocol 30 "Bell"** | **CAP-0084 (`W...` Muxed Contract Addresses)** (`soroban-sdk 30.1.0`, `@stellar/stellar-sdk 17.5.0`) | Encodes 64-bit sub-account IDs directly into the vault's `C...` address using StrKey version byte `0xB0` (`W...`). `OmnibusVault::deposit_muxed` extracts the `u64` sub-account ID natively on-chain at `$0` creation cost and `0` rent bytes. |
| **2** | **Cross-Chain Rails** | **Circle CCTP V2 — Domain 6 (Base Sepolia) → Domain 27 (Stellar Testnet)** via `CctpForwarder` | Encodes target `muxed_id` into CCTP `hookData` so users can bridge EVM USDC straight into a Stellar `W...` virtual vault with **0 XLM and 0 trustlines** via `OmnibusVault::on_cctp_receive`. |
| **3** | **DeFi & Yield** | **Blend v2.1 (`TestnetV2` Pool)** + **O(1) Omnibus Share Accounting** | Idle deposits auto-sweep into `YieldAdapter` (`sweep_threshold_bps = 1000`, keeping a 10% instant liquidity buffer). Yield harvests update a single global `share_price_ray` (`10^18` precision) in **O(1)** — crediting 10 or 10,000,000 sub-accounts in one constant-gas transaction. |
| **4** | **Oracles & Wallets** | **SEP-40 Dual-Oracle Safety Guard** (Reflector External + Stellar DEX) + **Varial Wallet (`@stellar/varial-sdk 7.0.0`)** | Inspired by real-world DeFi oracle exploits (such as thin-liquidity VWAP manipulation), `OracleGuard` cross-checks external and DEX SEP-40 price feeds for divergence, staleness, and single-step jumps. If tripped, **sweeps halt immediately, while user `withdraw` stays 100% permissionless**. The web UI connects natively with Varial Wallet v7 (with an instant fallback Demo Signer). |

### System Architecture

```mermaid
flowchart LR
    U["User / AI Agent / Fintech"] -->|"Direct deposit to W... (CAP-0084)"| V["OmnibusVault (Soroban P30)"]
    EVM["Base Sepolia USDC (Domain 6)"] -->|"Circle CCTP V2 + hookData"| F["CctpForwarder (Domain 27)"]
    F -->|"on_cctp_receive(muxed_id)"| V
    V -->|"Auto-sweep (90% idle) if safe"| Y["YieldAdapter -> Blend v2.1"]
    Y -->|"harvest_yield() -> O(1) share_price_ray"| V
    O["OracleGuard (SEP-40 Dual Feed)"] -->|"check_safety() gates sweeps ONLY"| V
    V -->|"Permissionless withdraw() ALWAYS OPEN"| U
```

---

## Verified Live Stellar Testnet Deployments & Transaction Proofs

All three core Soroban smart contracts are compiled with **`soroban-sdk 30.1.0`** (`wasm32v1-none`), deployed live on **Stellar Testnet (Protocol 30)**, and exercised end-to-end with real confirmed transactions.

### Deployed Contracts & Live CAP-0084 Address

| Component | Stellar Testnet Address / Contract ID | Explorer Proof |
| :--- | :--- | :--- |
| **`OmnibusVault`** | `CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A` | [View Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A) |
| **`OracleGuard`** | `CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F` | [View Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F) |
| **`YieldAdapter`** | `CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK` | [View Contract on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK) |
| **Live CAP-0084 `W...` Sub-Account `#1001`** | `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO` | Derived from `OmnibusVault` (`0xB0` + 32-byte hash + `u64(1001)` + CRC16) |

### Confirmed End-to-End Testnet Transactions

| Step | Action | On-Chain Result | Confirmed Testnet Transaction |
| :-: | :--- | :--- | :--- |
| **1** | `deposit_muxed` via `W...` | Deposited **100 XLM** into CAP-0084 sub-account `#1001`; auto-swept **90 XLM** to `YieldAdapter` (10% liquid buffer retained) | [`889106d7...725308d`](https://stellar.expert/explorer/testnet/tx/889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d) |
| **2** | `fund_yield_reserve` | Funded `YieldAdapter` with **50 XLM** real token yield reserve | [`8f69454c...eb053e0`](https://stellar.expert/explorer/testnet/tx/8f69454c9476d843d76ff969e4bfb4b76d6671ff04094c13229cefc7beb053e0) |
| **3** | `harvest_yield` | O(1) harvest accrued yield globally, advancing `share_price_ray` → **`1000000431000000000`** | [`f1fc97c7...163a9a5`](https://stellar.expert/explorer/testnet/tx/f1fc97c7054013d046e4f2ced428e9db68e38a8c4a029d5a0d0c05053163a9a5) |
| **4** | `trip_circuit_breaker("DIVERGE")` | Simulated oracle divergence attack; halted outbound `sweep_to_yield` | [`dbf35487...6c9949e`](https://stellar.expert/explorer/testnet/tx/dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e) |
| **5** | **Permissionless `withdraw` WHILE Breaker Tripped** | Exited **25 XLM** with `oracle_healthy_at_exit: false` — proving user funds **never lock** during an oracle incident | [`174edb01...b225115`](https://stellar.expert/explorer/testnet/tx/174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115) |
| **6** | `reset_circuit_breaker` | Restored healthy dual-oracle state and re-enabled automated sweeping | [`3f4808ee...f5ec90c`](https://stellar.expert/explorer/testnet/tx/3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c) |

### Verify Live On-Chain State in One Command

You can query the live `OmnibusVault` on Stellar Testnet right now with zero private keys required:

```bash
stellar contract invoke \
  --id CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_vault_metrics
```

---

## How to Run (1-Command Judge Demo)

**Prerequisites:** Node.js >= 18 (and Rust + `wasm32v1-none` only if rebuilding/testing Soroban contracts).

### Option A: 1-Command Launcher (Recommended)

**Windows (PowerShell):**
```powershell
.\scripts\demo.ps1
# Optional flags: .\scripts\demo.ps1 -OpenBrowser  |  .\scripts\demo.ps1 -SkipInstall
```

**macOS / Linux / Git Bash:**
```bash
./scripts/demo.sh
# Optional flag: ./scripts/demo.sh --skip-install
```

This installs any missing dependencies, creates `apps/api/.env` from `.env.example`, prints Stellar Testnet deployment metadata, and starts both services cleanly (press `Ctrl+C` to stop both):
- **Web Dashboard:** http://localhost:5173
- **Backend API:** http://localhost:4001
- **Live RPC Health Check:** http://localhost:4001/api/health

### Option B: Manual Development & Verification Commands

**1. Start Backend API (`apps/api`, port `4001`):**
```bash
cd apps/api
npm install
npm run dev
```
Run the automated CAP-0084 StrKey + HTTP + SSE smoke test suite:
```bash
cd apps/api
npm run verify
```

**2. Start Web Frontend (`apps/web`, port `5173`):**
```bash
cd apps/web
npm install
npm run dev
```

**3. Run Soroban Smart Contract Unit Tests (3 standalone Rust crates under `contracts/`):**

*PowerShell:*
```powershell
foreach ($c in 'omnibus_vault','oracle_guard','yield_adapter') {
  Push-Location "contracts\$c"; cargo test; Pop-Location
}
```

*macOS / Linux / Bash:*
```bash
for c in omnibus_vault oracle_guard yield_adapter; do
  (cd "contracts/$c" && cargo test)
done
```

---

## Honest Transparency: What Runs Live on Testnet vs. Interactive Sandbox

We strongly share SDF's Full Orbit engineering standard: *"If something is unfinished or mocked, say so. We'd rather see an honest work-in-progress than a polished mystery."*

### 100% Live on Stellar Testnet (Protocol 30)
- **All 3 Soroban Contracts (`OmnibusVault`, `OracleGuard`, `YieldAdapter`)** built with `soroban-sdk 30.1.0` and deployed live on Testnet (see Contract IDs above).
- **CAP-0084 `W...` Virtual Sub-Account Deposit (`deposit_muxed`)** routing native tokens directly into sub-account `#1001` with automatic 90% yield sweeping.
- **On-Chain Yield Reserve & O(1) Harvest (`fund_yield_reserve`, `harvest_yield`)** incrementing `share_price_ray` in constant time.
- **On-Chain Circuit Breaker & Non-Locking Exit (`trip_circuit_breaker`, `withdraw` while tripped with `oracle_healthy_at_exit: false`, `reset_circuit_breaker`)** — every single step verified on Stellar Expert above.
- **Live CAP-0084 StrKey Codec & Inspector:** Uses real `@stellar/stellar-sdk@17.5.0` native muxed-contract encoding/decoding cross-checked against our spec-verified `0xB0` + CRC16-XModem byte inspector.
- **Live Testnet RPC Polling:** `apps/api` polls `https://soroban-testnet.stellar.org` continuously to report live Protocol 30 ledger numbers and RPC latency in `/api/health`.

### Interactive Sandbox Mode (Built for Instant Judge Testing)
- **Base Sepolia → Domain 27 CCTP Attestation Progress:** The dashboard generates real, spec-accurate CCTP `CctpForwarder` payloads (`mintRecipient`, `destinationCaller`, `hookData` encoding the `W...` sub-account ID) and simulates the Circle Iris attestation progression in real time so judges without funded Base Sepolia EVM wallets can experience the full cross-chain UX immediately.
- **Multi-Sleeve Dollar Yield Visualizations (`USDC`, `USDT0`, `YLDS`, `MGUSD`):** The live Testnet vault operates on real Testnet XLM SAC (`CDLZ...`) so any Friendbot account can interact with zero issuer friction; the dashboard's multi-dollar sleeve allocations, live APY ticker, and one-click YieldBlox VWAP / depeg / stale-feed attack buttons run in the interactive treasury engine (`apps/api`) so judges can trigger attacks, verify HTTP `423` sweep blocks, and execute permissionless withdrawals without waiting for external oracle downtime.
- **Varial Wallet Fallback:** The web UI integrates `@stellar/varial-sdk@7.0.0` directly; if the Varial browser extension is not installed in the judge's browser, it transparently falls back to an Institutional Demo Signer so every view remains clickable.

---

## Documentation for Agents & Judges

See [`AGENTS.md`](./AGENTS.md) for the complete repository map, Soroban `wasm32v1-none` build instructions, API route reference, and copy-pasteable Stellar CLI verification commands.
