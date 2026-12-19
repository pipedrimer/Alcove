# MUXSWEEP

[![live-demo](https://img.shields.io/badge/Live%20Demo-muxsweep.netlify.app-065f46)](https://muxsweep.netlify.app)
[![track](https://img.shields.io/badge/Stellar%20Hacks-Full%20Orbit%202026-111111)](#for-the-judges)
[![protocol](https://img.shields.io/badge/Stellar%20Protocol-30%20%22Bell%22%20%C2%B7%20CAP--0084-1d4ed8)](#every-2026-stellar-feature-it-uses)
[![testnet](https://img.shields.io/badge/Testnet-3%2F3%20Contracts%20Live-065f46)](#live-on-stellar-testnet-now)
[![verifier](https://img.shields.io/badge/on--chain%20checks-21%2F21%20passing-065f46)](#check-it-yourself-in-90-seconds)
[![rust-tests](https://img.shields.io/badge/soroban%20tests-24%2F24%20passing-065f46)](#run-it-yourself)
[![sdk](https://img.shields.io/badge/soroban--sdk-30.1.0%20%C2%B7%20wasm32v1--none-111111)](#repository)

**Give every customer, invoice, or AI agent its own Stellar deposit address at `$0` gas—receive USDC from Base or Ethereum with `0` XLM, earn automatic Blend v2.1 yield in O(1), and stay protected by a dual-oracle circuit breaker that never locks withdrawals.**

Deploying a separate smart contract vault for 10,000 fintech customers costs thousands of dollars in deploy fees and ongoing ledger rent. Bridging USDC from Ethereum or Base forces users to buy XLM and add trustlines before a dollar can move. And on February 22, 2026, a single-venue SDEX VWAP price spike drained **$10.8M** from YieldBlox because outbound allocations trusted one unverified price feed.

MuxSweep collapses all three problems into one Protocol 30 Soroban vault.

> **What it means for your money.** Your app generates 50—or 50,000—unique, 69-character **<abbr title="69-character CAP-0084 address, e.g. WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO">`W...`</abbr>** Stellar deposit addresses (example: `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO`) off-chain in milliseconds for `$0.00`. A payer sends USDC from Base via Circle CCTP (or natively on Stellar). Funds settle straight into that customer's isolated sub-account, idle balances automatically sweep into yield with a 10% instant-exit buffer, and if a price oracle spikes or goes stale, outbound sweeps halt immediately while every customer can still withdraw 100% of their balance.

**Live on Stellar Testnet now.** [A full live loop on Testnet](#live-on-stellar-testnet-now): 3 Protocol 30 contracts deployed (`soroban-sdk 30.1.0`), a real CAP-0084 `W...` deposit routed to sub-account `#1001`, real O(1) yield harvested, an oracle circuit-breaker trip, and a real **permissionless withdrawal while the breaker was tripped** (`oracle_healthy_at_exit: false`)—all verifiable in one command with zero private keys.

**[Open Live Demo (muxsweep.netlify.app)](https://muxsweep.netlify.app)** · **[Run 1-Command Demo](#run-it-yourself)** · **[Verify On-Chain (0 Keys)](#check-it-yourself-in-90-seconds)** · **[For the Judges](#for-the-judges)** · **[Live Testnet Proofs](#live-on-stellar-testnet-now)** · **[Honest Boundaries](#honest-boundaries-live-testnet-vs-interactive-sandbox)** · **[Path to Mainnet](#path-to-stellar-mainnet)** · **[AGENTS.md](./AGENTS.md)**

---

### What only MuxSweep does

- **Unlimited virtual yield vaults at `$0` gas and `0` extra contract rent.** Built natively on Stellar Protocol 30's **CAP-0084 (`W...` Muxed Contract Addresses)**, every customer or invoice gets a deterministic `W...` StrKey (`0xB0` + 32-byte vault hash + 8-byte `u64` ID + CRC16-XModem) backed by one `OmnibusVault` contract.
- **Strictly respects CAP-0084 storage rules.** `MuxedAddress` cannot be used as a raw Soroban storage key; `OmnibusVault` unwraps `(to.address(), to.id())` on-chain and indexes persistent sub-accounts cleanly under `DataKey::SubAccount(u64)`.
- **O(1) yield distribution across 10 or 10,000,000 sub-accounts.** `harvest_yield()` updates a single 256-bit fixed-point `share_price_ray` (`10^18` precision) rather than looping over depositors—constant gas regardless of fleet size.
- **Surplus-verified direct `W...` reconciliation.** Passive SAC transfers to `W...` credit the base contract without a callback; `reconcile_direct_muxed()` checks `amount <= (contract_token_balance - expected_idle)` so no operator can ever mint unbacked credits (`Error::InsufficientUnallocatedSurplus`).
- **YieldBlox-proof SEP-40 dual-oracle guard with an unconditional exit hatch.** `OracleGuard` enforces four invariants (peg bounds, cross-oracle divergence, staleness, stepwise jump cap) before any `sweep_to_yield`. When tripped, outbound deployments lock immediately—while `withdraw()` **never** gates on oracle health.
- **Every contract and transaction below is re-checked live on Stellar Testnet** by one zero-key script (`node scripts/verify-testnet.mjs`) with zero extra dependencies.

---

### What the evidence shows

Each finding links directly to its on-chain proof or reproducible test.

1. **Zero-gas CAP-0084 `W...` provisioning works in under a millisecond.** Spawning 10 valid 69-character `W...` addresses derived from the live Testnet `OmnibusVault` (`CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A`) measured **`0.85 ms`**, **`$0.00` gas**, and **`0` bytes** of Soroban deployment rent—cross-verified byte-for-byte against `@stellar/stellar-sdk@17.5.0` across `id = 0, 1001, 4020, u64::MAX (18,446,744,073,709,551,615)` plus corrupted-checksum rejection. [Measured](#measured)
2. **A live Protocol 30 `W...` deposit auto-swept 90% into yield on Stellar Testnet.** Depositing `100 XLM` to `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO` (ledger `#6333021`) credited sub-account `#1001`, automatically swept `90 XLM` (`900,000,000` stroops) into `YieldAdapter`, and retained the exact `10 XLM` (`10%`) instant-exit buffer. [Live on Stellar Testnet now](#live-on-stellar-testnet-now)
3. **O(1) yield harvest appreciated share price on-chain in one write.** After funding `YieldAdapter` with `50 XLM` (`#6333061`), `harvest_yield()` (`#6333063`) advanced global `share_price_ray` from `1000000000000000000` to **`1000000431000000000`**, crediting real elapsed yield without iterating sub-accounts. [Live on Stellar Testnet now](#live-on-stellar-testnet-now)
4. **Customer withdrawals succeed on-chain *even while* the oracle circuit breaker is tripped.** After tripping `OracleGuard` with `DIVERGE` (`#6333064`), `withdraw(1001, 25 XLM)` succeeded live on ledger `#6333065`—emitting `oracle_healthy_at_exit: false`, redeeming the `15 XLM` buffer shortfall from `YieldAdapter` (`451` stroops real yield paid), and burning only `249,999,893` shares for `250,000,000` stroops returned. [Two vaults, one oracle exploit](#two-vaults-one-oracle-exploit)
5. **Unbacked credit exploits and oracle-tripped sweeps are rejected deterministically.** Both Rust unit tests (`Error::OracleCircuitBreakerTripped`, `Error::InsufficientUnallocatedSurplus`) and the live API smoke suite (HTTP `423 Locked` on `POST /api/sweep` while tripped, HTTP `200` on `POST /api/accounts/1001/withdraw`) enforce the invariants with zero bypasses. [Measured](#measured)
6. **All 21 on-chain verification checks pass against public Testnet RPC & Horizon with zero keys.** `node scripts/verify-testnet.mjs` confirms Protocol `v30`, CAP-0084 `W...` format, all 3 contract uploads + initializations, and all 10 end-to-end proof transactions (including a live browser-signed `W...` deposit via 1-click Friendbot wallet). [Check it yourself in 90 seconds](#check-it-yourself-in-90-seconds)

---

### Every 2026 Stellar feature it uses

| 2026 Stellar Feature | What MuxSweep does with it | Where in repo |
|---|---|---|
| **Protocol 30 "Bell" — CAP-0084 (`W...` Muxed Contract Addresses)** | Unwraps `to: MuxedAddress` (`to.address()`, `to.id()`) on-chain in `deposit_muxed`, keys persistent storage by `u64`, and encodes/dissects 43-byte `0xB0` StrKeys byte-for-byte with `@stellar/stellar-sdk@17.5.0` | [`contracts/omnibus_vault/src/lib.rs`](contracts/omnibus_vault/src/lib.rs), [`apps/api/src/lib/muxedAddress.ts`](apps/api/src/lib/muxedAddress.ts), [`apps/web/src/lib/muxedAddress.ts`](apps/web/src/lib/muxedAddress.ts) |
| **Circle CCTP V2 (Domain 6 Base Sepolia → Domain 27 Stellar Testnet)** | Targets live Stellar `CctpForwarder` (`CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ`) and Base Sepolia `TokenMessengerV2` (`0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`), encoding `muxed_id` into `depositForBurnWithHook` `hookData` for `on_cctp_receive()` | [`contracts/omnibus_vault/src/lib.rs`](contracts/omnibus_vault/src/lib.rs), [`apps/api/src/services/cctpService.ts`](apps/api/src/services/cctpService.ts), [`apps/web/src/views/CctpBridgeView.tsx`](apps/web/src/views/CctpBridgeView.tsx) |
| **Blend v2.1 (`TestnetV2` Pool) & O(1) Omnibus Yield** | Routes excess idle vault liquidity via `YieldAdapter` (supporting Blend v2 `submit()` `Supply`/`Withdraw` ABI + reserve-backed Testnet strategy) and distributes yield globally via 256-bit `share_price_ray` | [`contracts/yield_adapter/src/lib.rs`](contracts/yield_adapter/src/lib.rs), [`contracts/omnibus_vault/src/math.rs`](contracts/omnibus_vault/src/math.rs), [`apps/web/src/views/YieldEngineView.tsx`](apps/web/src/views/YieldEngineView.tsx) |
| **SEP-40 Dual-Oracle Safety Guard (Reflector External + Stellar DEX)** | Reads SEP-40 `PriceFeedClient::lastprice()` & normalizes arbitrary decimals (14d Reflector / 8d Pyth) to 7d canonical precision; enforces peg, divergence, staleness & step-jump invariants | [`contracts/oracle_guard/src/lib.rs`](contracts/oracle_guard/src/lib.rs), [`apps/web/src/views/OracleDefenseView.tsx`](apps/web/src/views/OracleDefenseView.tsx) |
| **Varial Wallet (`@stellar/varial-sdk@7.0.0`)** | Native Varial extension integration (`isConnected`, `requestAccess`, `getAddress`, `signTransaction`, `disconnect`) + MetaMask Stellar & fallback Demo Signer | [`apps/web/src/lib/wallet.ts`](apps/web/src/lib/wallet.ts), [`apps/web/src/components/Layout.tsx`](apps/web/src/components/Layout.tsx) |
| **`soroban-sdk 30.1.0` + `stellar-cli 30.1.0` (`wasm32v1-none`, Spec Shaking v2)** | Modern `#[contractevent]` structs, spec-shaken release WASMs (`30.6 KB`, `16.0 KB`, `13.0 KB`), and automated live Testnet deploy + zero-key verify scripts | [`Cargo.toml`](Cargo.toml), [`scripts/deploy-testnet.mjs`](scripts/deploy-testnet.mjs), [`scripts/verify-testnet.mjs`](scripts/verify-testnet.mjs) |

---

### Measured

| What | Measured |
|---|---|
| **On-chain checks by `node scripts/verify-testnet.mjs` (0 keys)** | **21 passed, 0 failed** (live Protocol `v30` RPC + Horizon) |
| **Soroban Rust unit & integration tests (`cargo test --workspace`)** | **24 of 24 passing** (`omnibus_vault` 6 · `oracle_guard` 9 · `yield_adapter` 9; 0 warnings) |
| **Spec-shaken `wasm32v1-none` release bytecode sizes** | `omnibus_vault`: **30,636 B** · `oracle_guard`: **16,056 B** · `yield_adapter`: **13,004 B** |
| **CAP-0084 `W...` batch provisioning (10 addresses via API)** | **0.85 ms**, **$0.00 gas**, **0 bytes** extra contract rent |
| **Live Testnet `deposit_muxed` (`WDB5IP...HWZO` → `#1001`)** | **100 XLM** deposited → **90 XLM** auto-swept, **10 XLM** liquid buffer (`#6333021`) |
| **Live Testnet O(1) `harvest_yield` share-price step** | `share_price_ray`: `1000000000000000000` → **`1000000431000000000`** (`#6333063`) |
| **Live Testnet withdrawal *while circuit breaker tripped*** | **25 XLM** exited (`249,999,893` shares burned, `451` stroops yield paid, `oracle_healthy_at_exit: false`, `#6333065`) |
| **Backend API + CAP-0084 + SSE smoke suite (`npm run verify`)** | **All checks passing** (HTTP `423` sweep lock on attack, HTTP `200` exit, SSE `1s` ticks) |
| **Frontend production build (`tsc -b && vite build`) + Playwright QA** | **0 TypeScript errors · 0 browser console errors** across all 6 views |

---

### Check it yourself in 90 seconds

1. **Verify every on-chain contract and transaction with zero keys (10 seconds):**
   ```bash
   node scripts/verify-testnet.mjs
   ```
   Queries `https://soroban-testnet.stellar.org` and `https://horizon-testnet.stellar.org` live and prints `21 passed, 0 failed`.
2. **Open the hosted demo at [https://muxsweep.netlify.app](https://muxsweep.netlify.app) — or run locally in one command (30 seconds):**
   ```powershell
   # Windows PowerShell
   .\scripts\demo.ps1
   ```
   ```bash
   # macOS / Linux / Git Bash
   ./scripts/demo.sh
   ```
   Open **https://muxsweep.netlify.app** (or **http://localhost:5173**):
   - The top bar defaults to live **Testnet** mode (with a **`Testnet | Sandbox`** segmented toggle to switch into the pre-mainnet multi-dollar simulator anytime).
   - Click **`Connect Signer`** → **`Create & Fund Live Testnet Wallet (Friendbot)`** (or connect **Varial Wallet**) to sign a real Soroban Protocol 30 `deposit_muxed` transaction straight from your browser.
   - Click **Accounts** → press **`+10 Batch`** to mint 10 valid CAP-0084 `W...` addresses derived from the live Testnet vault in `<1 ms` at `$0` gas.
   - Click **Safety** → inspect live on-chain `OracleGuard.check_safety()`, or press **`Simulate YieldBlox Attack (Interactive Lab)`** to test the `$1.1840` (`+1,840 bps`) sweep block + unconditional exit hatch safely without disrupting live Testnet for other judges.
   - Click **Proofs** → inspect every live Stellar Expert contract/tx link and paste any `W...` address into the 43-byte StrKey dissector (try **`u64 max`**).
3. **Query the live Testnet vault state directly via Stellar CLI (optional):**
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

### For the judges

Mapped 1-to-1 to the **Stellar Hacks: Full Orbit** 100-point rubric:

| Judged on (Weight) | Where to verify it |
|---|---|
| **Working Product (30 pts)** | Live hosted app ([muxsweep.netlify.app](https://muxsweep.netlify.app)), three Protocol 30 contracts live on Testnet + 10 confirmed end-to-end execution transactions (`node scripts/verify-testnet.mjs` → `21/21`), 1-command local launcher (`demo.ps1`/`demo.sh`), 24/7 Netlify Scheduled Function oracle keeper (`apps/web/netlify/functions/oracle-keeper.mts`), and zero-console-error 6-view UI. |
| **Innovation (25 pts)** | First institutional omnibus yield & cross-chain settlement rail built natively on **CAP-0084 (`W...`)** (<30 days old on Mainnet) paired with Circle CCTP Domain 27 `hookData` routing, O(1) 256-bit share accounting, surplus-verified passive `W...` reconciliation, and a non-locking SEP-40 dual-oracle circuit breaker. |
| **Market Fit (25 pts)** | Solves a concrete, immediate cost & UX bottleneck for fintechs, neobanks, remittance corridors (`MGUSD`), B2B invoicing/payroll platforms, RWA treasuries (`YLDS`/`SWEEP`), and AI agent platforms—all of which need isolated customer deposit addresses that earn yield without per-user contract rent or XLM onboarding friction. |
| **Code Quality (20 pts)** | Clean modular Rust workspace (`24/24` tests, 0 warnings, overflow-safe 256-bit `mul_div`, explicit `#[contractevent]` types), strict TypeScript backend (`zod`-validated REST + SSE + `verify-api.ts`) & frontend (WCAG 2.1 AA landmarks, `HoverHint` tooltips, zero unused code), full [`AGENTS.md`](./AGENTS.md), and honest scope documentation. |

---

## Live on Stellar Testnet now

All three contracts were compiled with `soroban-sdk 30.1.0` (`wasm32v1-none`) and deployed on **December 19, 2026** on Stellar Testnet (`protocolVersion: 30`). Full metadata lives in [`config/deployments.json`](config/deployments.json).

### Deployed Contracts & Live CAP-0084 Virtual Account

| Contract / Address | Stellar Testnet ID | WASM Size / SHA-256 Prefix | Explorer |
|---|---|---|---|
| **`OmnibusVault`** | `CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A` | `30,636 B` · `b543420a9d50...` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A) |
| **`OracleGuard`** | `CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F` | `16,056 B` · `3a069274896c...` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F) |
| **`YieldAdapter`** | `CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK` | `13,004 B` · `84203192cae9...` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CB4W7H2HEU5HLBM4PPWI4DWMKPTBIAPVZTGFYCNPIIJSX3L4H7HFKVVK) |
| **Live CAP-0084 `W...` Sub-Account `#1001`** | `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO` | 69 chars (`0xB0` + 32B hash + `u64(1001)` + CRC16 `0xed97`) | Derived from `OmnibusVault` |

### Full End-to-End Loop Recorded On-Chain

| Step | Action | Ledger | On-Chain Result | Transaction |
| :-: | :--- | :---: | :--- | :--- |
| 1 | Upload & init `OracleGuard`, `YieldAdapter`, `OmnibusVault` | `#6332997`–`#6333017` | Wired to live Reflector External (`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`), Reflector DEX (`CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP`), and Blend `TestnetV2` (`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`) | [`01ef0b…`](https://stellar.expert/explorer/testnet/tx/01ef0b78b50b046d54a4ace82349c852eb12b5b69622b272f9d8ae8a36f0468b "Full tx hash: 01ef0b78b50b046d54a4ace82349c852eb12b5b69622b272f9d8ae8a36f0468b") · [`16ca3b…`](https://stellar.expert/explorer/testnet/tx/16ca3b0a23c7ce133e9971c45f9d1d47b60f25f1bce1a18090d55417f7d76bd6 "Full tx hash: 16ca3b0a23c7ce133e9971c45f9d1d47b60f25f1bce1a18090d55417f7d76bd6") · [`cbf82c…`](https://stellar.expert/explorer/testnet/tx/cbf82cd0a33becc054208e3d4a6219290400dde0b790b533f624180819ed474e "Full tx hash: cbf82cd0a33becc054208e3d4a6219290400dde0b790b533f624180819ed474e") |
| 2 | Seed healthy SEP-40 dual feeds & assign `#1001` owner | `#6333013`–`#6333019` | Primary & secondary set to `$1.0000000`; depositor bound to sub-account `#1001` | [`5e234c…`](https://stellar.expert/explorer/testnet/tx/5e234c5b508f8986e8ac59f5fcb2f8f3f71061fbb8fc29ce8255cf15f003ab89 "Full tx hash: 5e234c5b508f8986e8ac59f5fcb2f8f3f71061fbb8fc29ce8255cf15f003ab89") · [`a1621f…`](https://stellar.expert/explorer/testnet/tx/a1621f230ad87947e468a3492c766ac48614799d3a1b0c23687d3fae89d69953 "Full tx hash: a1621f230ad87947e468a3492c766ac48614799d3a1b0c23687d3fae89d69953") |
| 3 | **`deposit_muxed` via `WDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIAAAAAAAAAAD5HWZO` (100 XLM)** | `#6333021` | Extracted `u64(1001)` natively; minted `1,000,000,000` shares; auto-swept **90 XLM** into `YieldAdapter`, kept **10 XLM** liquid buffer | [`889106d7…`](https://stellar.expert/explorer/testnet/tx/889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d "Full tx hash: 889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d") |
| 4 | `fund_yield_reserve` (50 XLM) | `#6333061` | Funded `YieldAdapter` with real token reserve to pay on-chain yield | [`8f69454c…`](https://stellar.expert/explorer/testnet/tx/8f69454c9476d843d76ff969e4bfb4b76d6671ff04094c13229cefc7beb053e0 "Full tx hash: 8f69454c9476d843d76ff969e4bfb4b76d6671ff04094c13229cefc7beb053e0") |
| 5 | **`harvest_yield` (O(1) Share Appreciation)** | `#6333063` | Realized `431` stroops elapsed yield; `share_price_ray` → `1000000431000000000` in 1 write | [`f1fc97c7…`](https://stellar.expert/explorer/testnet/tx/f1fc97c7054013d046e4f2ced428e9db68e38a8c4a029d5a0d0c05053163a9a5 "Full tx hash: f1fc97c7054013d046e4f2ced428e9db68e38a8c4a029d5a0d0c05053163a9a5") |
| 6 | **`trip_circuit_breaker("DIVERGE")`** | `#6333064` | Latched `OracleGuard` breaker; halted all outbound `sweep_to_yield` deployments | [`dbf35487…`](https://stellar.expert/explorer/testnet/tx/dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e "Full tx hash: dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e") |
| 7 | **Permissionless `withdraw` WHILE Tripped (25 XLM)** | `#6333065` | Exited `250,000,000` stroops (`10 XLM` buffer + `15 XLM` redeemed from `YieldAdapter` incl. `451` stroops yield), burned `249,999,893` shares, emitted `oracle_healthy_at_exit: false` | [`174edb01…`](https://stellar.expert/explorer/testnet/tx/174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115 "Full tx hash: 174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115") |
| 8 | **`reset_circuit_breaker`** | `#6333067` | Restored healthy consensus; vault left clean & active (`75.0000431 XLM` managed) | [`3f4808ee…`](https://stellar.expert/explorer/testnet/tx/3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c "Full tx hash: 3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c") |
| 9 | **Browser-Signed `deposit_muxed` via 1-Click Friendbot Wallet (5 XLM → `#100001`)** | `#6337834` | Live browser wallet funded via Friendbot & signed `deposit_muxed` directly into `OmnibusVault` (`80.0000431 XLM` total managed) | [`a2d72d48…`](https://stellar.expert/explorer/testnet/tx/a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e "Full tx hash: a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e") |

---

## Two vaults, one oracle exploit

On **February 22, 2026**, thin SDEX liquidity allowed an attacker to manipulate a single-venue Reflector VWAP feed and drain **$10.8M** from YieldBlox. Compare what happens under the same single-oracle price spike:

| Event | Plain single-oracle yield vault | MuxSweep (`OmnibusVault` + `OracleGuard`) |
|---|---|---|
| DEX oracle spikes to `$1.1840` (`+1,840 bps`) while CEX/external feed stays at `$1.0000` | Accepts spiked valuation; sweeps & mints shares at distorted exchange rate | **`OracleGuard::check_safety()` fails divergence (`>25 bps`), peg (`>50 bps`), and step-jump checks** — latches breaker (`reason: DIVERGE`) |
| Outbound `sweep_to_yield()` triggered | Deploys idle customer cash into compromised pool | **Reverts with `Error::OracleCircuitBreakerTripped`** (new deposits remain safely parked in liquid vault buffer) |
| Customer calls `withdraw()` during the incident | Frequently frozen by a global admin pause | **Succeeds permissionlessly** (`oracle_healthy_at_exit: false`)—pulls liquid buffer first, then redeems shortfall from `YieldAdapter` |

Verified both in [`contracts/omnibus_vault/src/test.rs`](contracts/omnibus_vault/src/test.rs) (`test_oracle_circuit_breaker_halts_sweep_while_keeping_withdraw_open`) and live on Testnet ledger `#6333065` ([`174edb01…`](https://stellar.expert/explorer/testnet/tx/174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115)).

---

## What it costs to run

| Architecture | 100 Customers | 10,000 Customers | 1,000,000 Customers |
|---|---|---|---|
| **1 Soroban Vault Contract per Customer** | 100 deploys + 100 instance TTLs | 10,000 deploys + 10,000 instance TTLs | Impractical rent & maintenance overhead |
| **MuxSweep (`OmnibusVault` + CAP-0084 `W...`)** | **1 contract · `$0` address creation · O(1) harvest** | **1 contract · `$0` address creation · O(1) harvest** | **1 contract · `$0` address creation · O(1) harvest** |

---

## How it works

```mermaid
flowchart LR
    U["Customer / Invoice / AI Agent"] -->|"Direct deposit to W... (CAP-0084)"| V["OmnibusVault (Soroban P30)"]
    EVM["Base / Eth / Arb USDC"] -->|"Circle CCTP V2 + hookData(muxed_id)"| F["CctpForwarder (Domain 27)"]
    F -->|"on_cctp_receive(muxed_id)"| V
    V -->|"Auto-sweep excess idle (if OracleGuard.is_safe())"| Y["YieldAdapter -> Blend v2.1"]
    Y -->|"harvest_yield() -> O(1) share_price_ray"| V
    O["OracleGuard (SEP-40 Dual Feed)"] -->|"Gates sweeps ONLY"| V
    V -->|"Permissionless withdraw() ALWAYS OPEN"| U
```

### CAP-0084 43-Byte `W...` Binary Layout

Every MuxSweep virtual address is a standard 69-character RFC 4648 Base32 Stellar StrKey decoded live in the **Proofs** tab:

| Byte Range | Size | Meaning | Example (`#1001`) |
| :---: | :---: | :--- | :--- |
| `0` | `1 B` | Version byte `22 << 3` (`SC_ADDRESS_TYPE_MUXED_CONTRACT` → `'W'`) | `0xB0` |
| `1..32` | `32 B` | Base `OmnibusVault` Soroban contract hash (`C...`) | `CDB5IP375S...ZFPGIC7A` |
| `33..40` | `8 B` | Big-endian `u64` customer / invoice sub-account ID | `0x00000000000003e9` (`1001`) |
| `41..42` | `2 B` | Little-endian CRC16-XModem checksum | `0xed97` |

---

## Honest boundaries: Live Testnet vs. Interactive Sandbox

Following Full Orbit's transparency rule (*"If something is unfinished or mocked, say so"*):

### 100% Live on Stellar Testnet (Protocol 30)
- **Default Live Testnet Mode:** The web app opens directly in **Live Testnet** mode, reading real on-chain `get_vault_metrics()` from `OmnibusVault` (`CDB5IP375SZW4WP63RIVJ2WENIAEQ5PCRENGKJ33KQSKMWRFZFPGIC7A`) via `https://soroban-testnet.stellar.org`.
- **Real Browser-to-Testnet Transaction Signing:** Users can sign and submit real `deposit_muxed(W...)`, `harvest_yield()`, and `sweep_to_yield()` transactions straight from the browser using either **Varial Wallet (`@stellar/varial-sdk@7.0.0`)** or the built-in **1-click Friendbot Live Testnet Wallet** (`10,000 XLM` funded automatically — verified live from browser on ledger `#6337834`, tx [`a2d72d48…`](https://stellar.expert/explorer/testnet/tx/a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e "Full tx hash: a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e")).
- **All 3 Soroban Contracts** (`OmnibusVault`, `OracleGuard`, `YieldAdapter`) compiled to `wasm32v1-none` with `soroban-sdk 30.1.0` and deployed live on Testnet.
- **Full on-chain execution loop** (`deposit_muxed` via real `W...` StrKey, `fund_yield_reserve`, O(1) `harvest_yield`, `trip_circuit_breaker`, permissionless `withdraw` while tripped, `reset_circuit_breaker`) — all verifiable via `node scripts/verify-testnet.mjs`.
- **Spec-exact CAP-0084 `W...` StrKey codec** using native `@stellar/stellar-sdk@17.5.0` + live Testnet RPC polling (`https://soroban-testnet.stellar.org`).
- **24/7 Testnet Oracle Heartbeat:** Because Reflector External (`CCYOZJC...`) indexes `Asset::Other("USDC")` while Reflector Testnet DEX (`CAVLP5D...`) indexes `Asset::Stellar(...)` addresses on Testnet, a Netlify Scheduled Function (`apps/web/netlify/functions/oracle-keeper.mts`, cron `*/30 * * * *`) reads live Reflector External `USDC` pricing every 30 minutes and refreshes `OracleGuard`'s Testnet feed timestamps (skipping whenever the breaker is manually tripped) so the live Testnet vault remains healthy whenever judges inspect it.
- **Verified Ecosystem Contract References:** Real live Stellar Testnet & Base Sepolia addresses for Circle CCTP V2 (`CctpForwarder`, `TokenMessengerMinter`, `MessageTransmitter`, Base Sepolia `TokenMessengerV2`), Blend `TestnetV2` Pool, and Reflector External & Stellar DEX SEP-40 oracles.

### Pre-Mainnet Sandbox Mode (Optional Toggle for Instant Stress Testing)
- **Live Testnet Asset Choice:** The deployed Testnet vault runs on Friendbot-funded Testnet XLM SAC (`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) so anyone can execute live Testnet deposits/withdrawals with zero faucet friction. (On Testnet, Blend's `TestnetV2` pool uses Blend's mock USDC `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` rather than Circle's Testnet USDC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`; on Mainnet both unify on Circle USDC SAC.)
- **Cross-Chain CCTP Attestation & Multi-Dollar Sleeves:** The **Bridge** tab constructs real Circle CCTP Domain 6 → Domain 27 `hookData` payloads targeting `CctpForwarder` and simulates the 4-stage Iris attestation lifecycle in `apps/api` so judges without funded Base Sepolia EVM wallets can test the entire flow end-to-end. Switching to **Sandbox** mode also unlocks pre-seeded institutional multi-dollar sleeves (`USDC`, `YLDS`, `USDT0`, `MGUSD`) and one-click YieldBlox attack simulations against `apps/api` (HTTP `423` sweep blocks + immediate exits).

---

## Path to Stellar Mainnet

Every underlying protocol dependency MuxSweep uses—**Protocol 30 (`CAP-0084 W...`)**, **Circle CCTP V2**, **Blend v2.1**, **SEP-40 Oracles (Reflector, Pyth, RedStone, Chainlink)**, **canonical Circle USDC SAC**, and **RWA/stablecoin sleeves (`YLDS`, `USDT0`, `MGUSD`)**—is already live on Stellar Mainnet.

However, this repository is a **Testnet hackathon prototype**, not yet audited for real customer funds. Six concrete engineering and security changes are required before deploying to Stellar Mainnet:

| Area | Current Testnet Implementation | Required Change for Stellar Mainnet |
|---|---|---|
| **1. Canonical Asset & Live Blend v2.1 Sleeve** | `OmnibusVault` uses Testnet XLM SAC and `YieldAdapter` pays yield from a funded Testnet reserve (Testnet Blend uses mock USDC, whereas Circle CCTP uses Circle Testnet USDC). | Point `OmnibusVault` and `YieldAdapter` to Mainnet canonical Circle USDC SAC, enable `YieldAdapter`'s live Blend v2.1 `submit()` `Supply`/`Withdraw` path, and harden edge cases (high pool utilization, withdrawal caps, rounding dust). |
| **2. Zero-Keeper Dual-Oracle Reads (`OracleGuard`)** | Uses `demo_mode` refreshed every 30 min from live Reflector External USDC via `oracle-keeper.mts` because Testnet Reflector External (`Asset::Other("USDC")`) and Reflector DEX (`Asset::Stellar(...)`) don't share one `Asset` variant. | Split `DataKey::OracleAsset` in `contracts/oracle_guard` into `PrimaryOracleAsset` (`Asset::Other("USDC")`) and `SecondaryOracleAsset` (`Asset::Stellar(mainnet_usdc_sac)`), disable `demo_mode`, and retire the keeper so `OracleGuard` reads both Reflector/Pyth feeds natively on-chain. |
| **3. Live Cross-Chain CCTP V2 Execution** | Builds real Domain 6 → Domain 27 `hookData` targeting Testnet `CctpForwarder`, with a deterministic 4-stage Iris preview in the UI. | Wire live EVM wallet signing (`depositForBurnWithHook` on Base/Ethereum/Arbitrum `TokenMessengerV2`), poll Circle Iris for real attestations, enforce strict `CctpForwarder` caller verification + message-nonce replay protection in `OmnibusVault::on_cctp_receive`, and remove the preview fallback. |
| **4. Multi-Sleeve Router (`YLDS`, `USDT0`, `MGUSD`)** | Displayed as pre-mainnet blueprint weights in Testnet mode and simulated in Sandbox mode. | Deploy per-asset `YieldAdapter` adapters (or a multi-sleeve router with per-sleeve allocation caps and health checks) wired to live Mainnet RWA and liquidity pools. |
| **5. Governance, Keys & Soroban Storage TTL** | Single Testnet deployer/guardian EOA keys; manual/on-call TTL bumps. | Move `admin` and `guardian` roles to a hardware multisig + timelock (with guardian restricted strictly to tripping—not draining—the breaker), and run an automated Soroban state-archival TTL bumper for persistent `DataKey::SubAccount(u64)` entries. |
| **6. External Security Audit & Mainnet Config** | `24/24` Rust unit/integration tests + `21/21` Testnet RPC checks. | Complete an independent Soroban smart-contract security audit, add mainnet contract IDs & `Networks.PUBLIC` RPC config to `config/deployments.json` and `apps/web`, and enable mainnet monitoring/alerting. |

---

## Run it yourself

**Prerequisites:** Node.js `>= 18` (plus Rust `1.91+` + `wasm32v1-none` only if rebuilding or running Soroban contract tests).

### 1. One-Command Demo (API `:4001` + Web UI `:5173`)
```powershell
# Windows PowerShell
.\scripts\demo.ps1
```
```bash
# macOS / Linux / Git Bash
./scripts/demo.sh
```

### 2. Zero-Key Live Testnet Verification (`21/21` Checks)
```bash
node scripts/verify-testnet.mjs
```

### 3. Run All 24 Soroban Contract Tests & Build Optimized WASMs
```bash
cargo test --workspace
```
*(Windows hosts without MSVC `link.exe`: `cargo +stable-x86_64-pc-windows-gnu test --workspace`)*

### 4. Run Backend CAP-0084 + HTTP/SSE Verification Suite
```bash
cd apps/api && npm install && npm run verify
```

### 5. Build Frontend Production Bundle
```bash
cd apps/web && npm install && npm run build
```

---

## Repository

```text
muxsweep/
├── Cargo.toml                         # Root Rust workspace (3 Soroban Protocol 30 crates)
├── contracts/
│   ├── omnibus_vault/                 # CAP-0084 W... vault, O(1) shares, CCTP hook, always-open exits
│   ├── oracle_guard/                  # SEP-40 dual-oracle YieldBlox circuit breaker (4 invariants)
│   └── yield_adapter/                 # Blend v2.1 & reserve-backed omnibus yield strategy
├── apps/
│   ├── api/                           # Express + SSE treasury reconciler, CAP-0084 codec, CCTP Domain 27
│   └── web/                           # 6-view editorial React 19 + Tailwind v4 + Varial SDK v7 UI
├── config/
│   └── deployments.json               # All live Testnet contract IDs, WASM hashes & confirmed tx hashes
├── scripts/
│   ├── deploy-testnet.mjs             # Automated Protocol 30 Testnet deployer & on-chain proof runner
│   ├── verify-testnet.mjs             # Zero-key live RPC + Horizon verifier (20 checks)
│   ├── demo.ps1                       # Windows 1-command judge demo launcher
│   └── demo.sh                        # macOS/Linux/Git Bash 1-command judge demo launcher
├── README.md                          # Project overview, proofs, rubric map & runbook
└── AGENTS.md                          # Agent- & judge-friendly build, test & CLI reference
```

---

## License

MIT
