# MuxSweep

[![live-demo](https://img.shields.io/badge/Live%20Demo-muxsweep.netlify.app-065f46)](https://muxsweep.netlify.app)
[![track](https://img.shields.io/badge/Stellar%20Hacks-Full%20Orbit%202026-111111)](#for-the-judges)
[![testnet](https://img.shields.io/badge/Stellar%20Testnet-3%20contracts-065f46)](#live-on-stellar-testnet)
[![verifier](https://img.shields.io/badge/on--chain%20checks-25%2F25-065f46)](#check-it-yourself)
[![rust-tests](https://img.shields.io/badge/contract%20tests-32%2F32-065f46)](#run-it-yourself)

**Give every customer their own Stellar deposit address without deploying a contract for each one. Deposits share one vault, idle money earns yield, and a bad price stops new money from moving to yield without stopping withdrawals.**

A platform that wants a separate deposit address for each customer can deploy one contract per customer, and pay deploy fees and storage rent for each. MuxSweep uses the `W...` addresses from Stellar Protocol 30 (CAP-0084) instead. A `W...` address is a contract address with an account number inside it, so one vault contract can serve many customers, and creating an address is a calculation that costs nothing.

MuxSweep is a **Stellar Testnet prototype**. It holds Testnet XLM, has not had an outside security audit, and must not be used with real money. The [What is real and what is simulated](#what-is-real-and-what-is-simulated) section says exactly which parts work today.

**[Live demo](https://muxsweep.netlify.app)** · **[Check it yourself](#check-it-yourself)** · **[For the judges](#for-the-judges)** · **[Testnet proofs](#live-on-stellar-testnet)** · **[Limits](#what-the-team-can-still-do)** · **[Path to Mainnet](#path-to-mainnet)** · **[AGENTS.md](./AGENTS.md)**

---

## What it does

1. **Creates a deposit address per customer.** The address is computed off-chain. There is no contract to deploy and no fee. The customer's record is written to the vault at the first deposit, or earlier if the account is registered.
2. **Gives the depositor control.** The first wallet that deposits into an unused account becomes its owner, and withdrawals need the owner's signature. A customer can also claim an account first with `register_sub_account`, so that nobody else can pay in before them and become the owner.
3. **Moves idle money to yield.** A deposit sweeps the liquid balance above 10% of the vault into the yield contract, if the safety check passes.
4. **Credits yield with one update.** `harvest_yield` raises one share price for the whole vault. It never loops over accounts, so its work does not grow with the number of customers.
5. **Stops sweeps on a bad price.** `OracleGuard` compares two USDC prices. It fails if they disagree, drift from $1.00, jump or get too old. Withdrawals do not depend on it.

---

## Check it yourself

**1. Check the contracts and recorded transactions. No keys or npm packages needed:**

```bash
node scripts/verify-testnet.mjs
```

It reads public Testnet servers and checks 25 things, including that each contract on-chain runs the WASM listed in [`config/deployments.json`](config/deployments.json), that the `W...` address decodes to the vault, and that every recorded transaction succeeded.

**2. Use the live vault in a browser** at [muxsweep.netlify.app](https://muxsweep.netlify.app), or [locally](#run-it-yourself):

- **Accounts:** create an address, connect a wallet, deposit Testnet XLM, then withdraw it. "Create a free browser wallet" makes a Testnet wallet funded by Friendbot, so no extension is needed.
- **Yield:** press **Harvest yield** to send a real harvest.
- **Safety:** see the live prices and limits, and run the attack simulator. The simulator runs in the browser and never sends a transaction.
- **Proofs:** open every contract and recorded transaction on Stellar Expert, or take a `W...` address apart.

Pages carry a **Live Testnet** or **Simulated** label. The switch in the header changes the whole site to sample data.

**3. Read the vault with the Stellar CLI (optional):**

```bash
stellar contract invoke \
  --id CCHHLU75XFFGZA33PAXPGA2JRLBRW2JJ63I4PL2RKIEAUDJNSDOIUFIF \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_vault_metrics
```

---

## For the judges

| Judged on | Where to look |
|---|---|
| **Working product (30)** | Three contracts on Testnet and a full recorded loop: deposit, harvest, price attack, withdrawal during the attack, reset ([proofs](#live-on-stellar-testnet)). Anyone can deposit and withdraw from the browser. |
| **Innovation (25)** | CAP-0084 `W...` addresses as customer accounts in one yield vault, with a safety check that gates sweeps and leaves exits open. |
| **Market fit (25)** | Platforms that need a separate deposit address per customer, invoice or AI agent, without the cost of one contract each. |
| **Code quality (20)** | 32 contract tests, an API check script, an on-chain verifier, and a written list of [what is simulated](#what-is-real-and-what-is-simulated) and [what the team can still do](#what-the-team-can-still-do). |

---

## Live on Stellar Testnet

Deployed on **December 23, 2026** with `soroban-sdk 30.1.0`. This deployment replaced an earlier one from December 19, because fixing the contracts meant deploying them again.

| Contract | Testnet ID | WASM |
|---|---|---|
| **OmnibusVault** | [`CCHHLU75XFFGZA33PAXPGA2JRLBRW2JJ63I4PL2RKIEAUDJNSDOIUFIF`](https://stellar.expert/explorer/testnet/contract/CCHHLU75XFFGZA33PAXPGA2JRLBRW2JJ63I4PL2RKIEAUDJNSDOIUFIF) | 31,274 B, `691e923b0c13…` |
| **OracleGuard** | [`CDLLIUIYKET34BWNNSI7Q3FIKSCNHKIDW7FDC3T3PG6J75AH7P3LIH2W`](https://stellar.expert/explorer/testnet/contract/CDLLIUIYKET34BWNNSI7Q3FIKSCNHKIDW7FDC3T3PG6J75AH7P3LIH2W) | 15,756 B, `e19e89073f6e…` |
| **YieldAdapter** | [`CAJ64ZGAPJ46LWE4BNY2J6DZGOI5F26LVA4MANNPTJRR4AD6X4VTFNWZ`](https://stellar.expert/explorer/testnet/contract/CAJ64ZGAPJ46LWE4BNY2J6DZGOI5F26LVA4MANNPTJRR4AD6X4VTFNWZ) | 13,514 B, `05429f3ef041…` |

Account #1001 in the vault: `WCHHLU75XFFGZA33PAXPGA2JRLBRW2JJ63I4PL2RKIEAUDJNSDOIUAAAAAAAAAAD5GM2U`

### The recorded loop

The deploy script sent these transactions with the team's Testnet keys. The price spike in step 4 was written by the team to test the safety check.

| # | What happened | Ledger | Transaction |
|:-:|---|:-:|---|
| 1 | The depositor sent 100 XLM to the `W...` address of #1001 and became its owner. The vault swept 90 XLM and kept 10 XLM liquid. | 6403404 | [`683f096c…`](https://stellar.expert/explorer/testnet/tx/683f096c7c083f9231e511854d525ea1267239d78baf555ebc1625ceee9c549d) |
| 2 | The team put 50 XLM into the reserve that pays Testnet yield. | 6403406 | [`8130a7cc…`](https://stellar.expert/explorer/testnet/tx/8130a7ccc511c91a556bfd7bdead010fe7bd54e624db91a20f828eced4d77b6e) |
| 3 | A harvest credited 0.0000041 XLM, the yield earned in the seconds since the deposit. | 6403408 | [`b704126b…`](https://stellar.expert/explorer/testnet/tx/b704126b36eb44f689afa1d80bc9ec974a6f47e2757ce9851376f2644f7910b2) |
| 4 | Test prices were written: $1.184 on one feed, $1.000 on the other. | 6403410 | [`aa619872…`](https://stellar.expert/explorer/testnet/tx/aa6198722b0c5a57cc805e9e214e09a99dc511b7418dba24332dff2f2a79592a) |
| 5 | `check_safety` found the difference and tripped the breaker with reason `DIVERGE`. | 6403412 | [`1f11a5f3…`](https://stellar.expert/explorer/testnet/tx/1f11a5f3d3fda94c62c25c4cc3709d6ffd12796720f1408b065374b98196fef4) |
| 6 | **The owner withdrew 25 XLM while the breaker was tripped.** The admin did not sign. | 6403415 | [`0ebbb6d9…`](https://stellar.expert/explorer/testnet/tx/0ebbb6d9beb4b1e56a44d9afb298f55219b7f1038d1caffa82a5c2b6bb0f8484) |
| 7 | Normal prices were restored and the breaker was reset. | 6403420 | [`2d4bd65d…`](https://stellar.expert/explorer/testnet/tx/2d4bd65d6c2a885cab58c5aecbdb49259f9867195d4ff658e950ca175842a059) |

---

## What is real and what is simulated

| Part | Status today |
|---|---|
| `W...` addresses, deposits, withdrawals, sweeps, harvests | **Live on Testnet**, using Testnet XLM |
| Safety check and its limits | **Live on Testnet.** The prices are copied in by the team's keeper, not read on-chain (see below) |
| Yield | **Live on Testnet, but not market yield.** A fixed 7.20% yearly rate is paid from a reserve the team funded. If the reserve runs out, yield stops. Nothing is deposited in Blend; the code for a Blend pool exists and is switched off |
| USDC bridge (Circle CCTP) | **Simulated.** No USDC is burned or minted. The Bridge page builds the message in Circle's documented format, but a real transfer would not be credited yet: Circle's forwarder ignores the account number, and this vault holds XLM |
| Several dollar tokens (USDC, YLDS, USDT0, MGUSD) | **Simulated**, with sample rates |
| Backend API in `apps/api` | **Simulated** accounts, balances and prices. The website does not use it |

**The two prices.** A Netlify scheduled function ([`oracle-keeper.mts`](apps/web/netlify/functions/oracle-keeper.mts)) is set to run every 30 minutes. It copies the USDC price from Reflector's Testnet contract and from Bitstamp's public ticker, each with its own timestamp, into `OracleGuard`. If either source fails, it writes nothing. After 60 minutes without an update the prices count as too old and sweeps stop.

---

## The safety check

In February 2026 the YieldBlox pool lost over $10 million to a manipulated price. `OracleGuard` is built for that kind of failure:

| Check | Limit on Testnet |
|---|---|
| The two prices agree | within 0.25% |
| Each price is close to $1.00 | within 0.50% |
| No sudden jump from the last accepted price | within 0.25% |
| Both prices are recent | 60 minutes |

| During a bad price | Result |
|---|---|
| `sweep_to_yield` | Fails with `OracleCircuitBreakerTripped` |
| A new deposit | Accepted, and stays liquid in the vault |
| `withdraw` by the owner | Works. It uses liquid money first, then takes the rest back from the yield contract |

`withdraw` never requires a passing safety check, and it still works if the safety contract itself fails. Both cases are covered in [`contracts/omnibus_vault/src/test.rs`](contracts/omnibus_vault/src/test.rs).

---

## What the team can still do

This prototype trusts its admin. Before real use, these powers would have to be removed or limited:

- The vault admin can withdraw from any account and change who owns it.
- The admin can pause deposits, sweeps and harvests. Pausing does not stop withdrawals.
- The admin can replace the safety contract and the yield contract. Replacing the yield contract while money is in it could leave withdrawals short.
- The team's keeper writes the prices that the safety check compares.
- XLM sent to a `W...` address with a plain token transfer, instead of a vault deposit, is not credited until the admin calls `reconcile_direct_muxed`. That call cannot credit more than the vault received.

---

## How it works

```mermaid
flowchart LR
    U["Customer"] -->|"deposit to W... address"| V["OmnibusVault"]
    V -->|"sweep above 10% liquid"| Y["YieldAdapter"]
    Y -->|"harvest raises the share price"| V
    O["OracleGuard"] -->|"allows or stops sweeps"| V
    V -->|"withdraw, signed by the owner"| U
    K["Keeper: Reflector + Bitstamp prices"] --> O
    B["USDC from other chains (simulated)"] -.-> V
```

**Accounting.** Each account holds shares of the vault. The share price is an `i128` with 18 decimals, and multiplications use a 256-bit intermediate value so they cannot overflow midway. CAP-0084 does not allow a `W...` address as a storage key, so accounts are stored under their number: `SubAccount(u64)`.

**Address layout.** A `W...` address is 43 bytes, written as 69 Base32 characters:

| Bytes | Meaning | Account #1001 |
|:-:|---|---|
| 0 | Version byte for a contract with a number | `0xB0` |
| 1–32 | Vault contract | `CCHHLU75…SDOIUFIF` |
| 33–40 | Account number, big-endian `u64` | `0x00000000000003e9` |
| 41–42 | CRC16-XModem checksum, little-endian | `0x99aa` |

**Stellar features used**

| Feature | Use | Code |
|---|---|---|
| CAP-0084 `W...` addresses | Customer accounts in one vault | [`omnibus_vault`](contracts/omnibus_vault/src/lib.rs), [`muxedAddress.ts`](apps/web/src/lib/muxedAddress.ts) |
| SEP-40 price format | Reflector price for the safety check | [`oracle_guard`](contracts/oracle_guard/src/lib.rs), [`oracle-keeper.mts`](apps/web/netlify/functions/oracle-keeper.mts) |
| Varial wallet and Friendbot | Signing real Testnet transactions in the browser | [`wallet.ts`](apps/web/src/lib/wallet.ts) |
| Circle CCTP V2 (simulated) | Message format for a future USDC route | [`cctp.ts`](apps/web/src/lib/cctp.ts) |
| Blend (switched off) | Supply and withdraw calls for a future yield source | [`yield_adapter`](contracts/yield_adapter/src/lib.rs) |

---

## Path to Mainnet

| Area | Today | Needed |
|---|---|---|
| **Asset and yield** | Testnet XLM, yield from a team reserve | A USDC vault and a real yield source such as Blend, tested for full pools and withdrawal limits |
| **Prices** | Copied in by the team's keeper | `OracleGuard` reading two independent on-chain feeds. It needs a separate asset setting per feed |
| **Bridge** | Simulated | A burn signed on the source chain, Circle's real attestation, and a step that credits the right account once |
| **Admin powers** | Single admin and guardian keys | A multisig with a delay, and no admin withdrawals from customer accounts |
| **Setup** | Contracts are initialized in a separate step after deployment, so someone else could do it first | Initialization in the same transaction as the deployment |
| **Storage** | Records are extended when used | A job that extends or restores inactive accounts |
| **Security** | Our own tests | An independent audit, monitoring and alerts |

---

## Run it yourself

You need Node.js 22.12 or newer. For the contracts you also need Rust 1.91 or newer, the `wasm32v1-none` target and Stellar CLI 30.1.0.

**Website and API with one command** (web on `:5173`, API on `:4001`):

```powershell
.\scripts\demo.ps1     # Windows PowerShell
```
```bash
./scripts/demo.sh      # macOS, Linux, Git Bash
```

**Website only:**

```bash
cd apps/web && npm install && npm run dev
```

**Tests and builds:**

```bash
cargo test --workspace                              # 32 contract tests: vault 11, guard 9, adapter 12
stellar contract build                              # WASM files in target/wasm32v1-none/release/
(cd apps/api && npm install && npm run verify)      # address format, bridge message, HTTP and live stream
(cd apps/web && npm install && npm run build)       # production build
```

On Windows without the MSVC linker, use `cargo +stable-x86_64-pc-windows-gnu test --workspace`, and set `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` for the contract build.

---

## Repository

```text
muxsweep/
├── contracts/
│   ├── omnibus_vault/     # Accounts, shares, deposits, withdrawals, sweeps
│   ├── oracle_guard/      # Two-price safety check
│   └── yield_adapter/     # Yield from a funded reserve; Blend calls, switched off
├── apps/
│   ├── web/               # React site, reads Testnet directly; includes the price keeper
│   └── api/               # Simulated API for trying the flow without a wallet
├── config/deployments.json  # Contract IDs, WASM hashes and recorded transactions
└── scripts/               # Demo launchers, deployment, on-chain verifier
```

Build commands, API routes and the rules that changes must keep are in [AGENTS.md](./AGENTS.md).

## License

[MIT](./LICENSE)
