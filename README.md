# Alcove

[![live-demo](https://img.shields.io/badge/Live%20Demo-usealcove.netlify.app-065f46)](https://usealcove.netlify.app)
[![track](https://img.shields.io/badge/Stellar%20Hacks-Full%20Orbit%202026-111111)](#for-the-judges)
[![testnet](https://img.shields.io/badge/Stellar%20Testnet-3%20contracts-065f46)](#live-on-stellar-testnet)
[![verifier](https://img.shields.io/badge/on--chain%20checks-26%2F26-065f46)](#check-it-yourself)
[![rust-tests](https://img.shields.io/badge/contract%20tests-38%2F38-065f46)](#how-to-run)

**Your platform holds customers' money. Why should they have to trust you with it? Alcove gives each customer a balance that only they can withdraw, without a separate contract for each one.**

**The problem.** Marketplaces, savings apps and payout services often keep every customer's balance in a wallet the company controls. Whoever controls that wallet can spend, lose or freeze the money. A separate smart contract for each customer would fix that, but each one has to be deployed and maintained.

**The answer.** Alcove is one shared vault contract. Each customer has a numbered account in it, with their own `W...` address, and the contract accepts a withdrawal only with that customer's signature. Neither the platform nor our team can sign for them. The balance earns interest from a lending pool while it waits.

Alcove is a **Stellar Testnet prototype**. It holds Testnet XLM, has not had an outside security audit, and must not be used with real money. The [What is real and what is simulated](#what-is-real-and-what-is-simulated) section says exactly which parts work today.

**[Live demo](https://usealcove.netlify.app)** · **[Check it yourself](#check-it-yourself)** · **[How to run](#how-to-run)** · **[For the judges](#for-the-judges)** · **[Testnet proofs](#live-on-stellar-testnet)** · **[What you have to trust](#what-you-have-to-trust)** · **[Path to Mainnet](#path-to-mainnet)** · **[AGENTS.md](./AGENTS.md)**

---

## Who it is for

- **Marketplaces** that hold sellers' earnings until they cash out.
- **Savings and wallet apps** that hold a balance for each user.
- **Payout services** that pay many people who withdraw when they want.

We think these platforms have this problem, but we have not interviewed any or run a pilot yet.

**Why not `M...` addresses?** Stellar already has numbered `M...` addresses for ordinary accounts, and they are a good way to see who paid. They do not change who controls the money: the account's owner still holds all of it. Alcove needs a contract to hold the money, and contracts had no numbered addresses until CAP-0084, which arrived with Protocol 30.

---

## What it does

1. **Creates an address per customer.** The address is computed in the browser. There is no contract to deploy and no fee.
2. **Makes the customer the owner.** The customer claims the account with their own wallet (`register_sub_account`). Ownership is permanent. Without a claim, the first wallet that pays in becomes the owner, so a platform must not pay into an account before its customer has claimed it. Claiming, or a first payment, writes one small storage record.
3. **Accepts payments from anyone.** Any wallet can send XLM to the `W...` address with a normal token transfer and never call the vault. A scheduled service finds the transfer and credits it, normally within 5 minutes. Deposits made through the vault are credited at once.
4. **Lends idle money.** When money comes in, the vault keeps 10% as cash and lends the rest to a Blend v2 pool on Testnet, if the safety check passes. Withdrawals use the cash first. The interest comes from borrowers in that pool.
5. **Credits interest with one update.** `harvest_yield` raises one share price for the whole vault. It never loops over accounts, so its work does not grow with the number of customers.
6. **Keeps withdrawals with the owner.** Only the owner's signature can move money out of an account. A pause or a failed safety check does not stop withdrawals.

There is no kit for platforms yet, such as an invite link that lets a customer claim an account. On the demo site you play the customer: you create an account, claim it and use it from one browser.

---

## Check it yourself

**1. Check the contracts and recorded transactions. No keys or npm packages needed:**

```bash
node scripts/verify-testnet.mjs
```

It reads public Testnet servers and checks 26 things, including that each contract on-chain runs the WASM listed in [`config/deployments.json`](config/deployments.json), that the `W...` address decodes to the vault, and that every recorded transaction succeeded.

**2. Use the live vault in a browser** at [usealcove.netlify.app](https://usealcove.netlify.app), or [locally](#how-to-run):

- **Accounts:** create an address, connect a wallet, claim the address, deposit Testnet XLM, then withdraw it. "Create a free browser wallet" makes a Testnet wallet funded by Friendbot, so no extension is needed.
- **Yield:** see the pool's current rate and press **Harvest yield** to send a real harvest.
- **Safety:** see the live prices and limits, and run the attack simulator. The simulator runs in the browser and never sends a transaction.
- **Proofs:** open every contract and recorded transaction on Stellar Expert, or take a `W...` address apart.

Pages carry a **Live Testnet** or **Simulated** label. The switch in the header changes the whole site to sample data.

**3. Read the vault with the Stellar CLI (optional):**

```bash
stellar contract invoke \
  --id CCYPDX5XOYMJIMK5MQJUCF774BRQ7YC53X7YIMPGVGBAJ7SEHTVKVLXY \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_vault_metrics
```

---

## How to run

You need Node.js 22.12 or newer. No environment variables or keys are needed. Start the website and the API with one command (web on `:5173`, API on `:4001`):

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

**Tests and builds.** The contracts also need Rust 1.91 or newer, the `wasm32v1-none` target and Stellar CLI 30.1.0.

```bash
cargo test --workspace                              # 38 contract tests: vault 15, guard 9, adapter 14
stellar contract build                              # WASM files in target/wasm32v1-none/release/
(cd apps/api && npm install && npm run verify)      # address format, bridge message, HTTP and live stream
(cd apps/web && npm install && npm run build)       # production build
```

On Windows without the MSVC linker, use `cargo +stable-x86_64-pc-windows-gnu test --workspace`, and set `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` for the contract build.

The two scheduled functions need `GUARDIAN_SECRET_KEY` on the host. Without it they do nothing, and the website still works.

---

## For the judges

| Judged on | Where to look |
|---|---|
| **Working product (30)** | Three contracts on Testnet and a full recorded loop: deposit, claim, payment from another wallet, credit, interest, price attack, withdrawal during the attack ([proofs](#live-on-stellar-testnet)). Anyone can claim, deposit and withdraw from the browser. |
| **Innovation (25)** | Balances that belong to each customer and still earn interest from Blend, in one vault behind CAP-0084 addresses. Using `W...` addresses for deposits is not unique to Alcove. |
| **Market fit (25)** | [Who it is for](#who-it-is-for), including what we have not tested with users. |
| **Code quality (20)** | 38 contract tests, an API check script, an on-chain verifier, and written lists of [what is simulated](#what-is-real-and-what-is-simulated) and [what you have to trust](#what-you-have-to-trust). |

---

## Live on Stellar Testnet

Deployed on **December 23, 2026** with `soroban-sdk 30.1.0`. Earlier deployments were replaced, because changing the contracts means deploying them again. The project was called MuxSweep until December 23, 2026, so the events of these contracts still carry the label `muxsweep`.

| Contract | Testnet ID | WASM |
|---|---|---|
| **OmnibusVault** | [`CCYPDX5XOYMJIMK5MQJUCF774BRQ7YC53X7YIMPGVGBAJ7SEHTVKVLXY`](https://stellar.expert/explorer/testnet/contract/CCYPDX5XOYMJIMK5MQJUCF774BRQ7YC53X7YIMPGVGBAJ7SEHTVKVLXY) | 31,865 B, `4604bb1a6f9e…` |
| **OracleGuard** | [`CAEV527FJRUAVOPOBMHFBDEH5GGOQ77DQ76M6KTGSTHOXTYRRGFY25V5`](https://stellar.expert/explorer/testnet/contract/CAEV527FJRUAVOPOBMHFBDEH5GGOQ77DQ76M6KTGSTHOXTYRRGFY25V5) | 15,756 B, `e19e89073f6e…` |
| **YieldAdapter** | [`CBOCVOTZBZCLEXFW6D53FSDTA5IUANXDMQLEUVJCQD3RR4MLGTTS5PLD`](https://stellar.expert/explorer/testnet/contract/CBOCVOTZBZCLEXFW6D53FSDTA5IUANXDMQLEUVJCQD3RR4MLGTTS5PLD) | 16,437 B, `433111c13fe3…` |

Account #1001 in the vault: `WCYPDX5XOYMJIMK5MQJUCF774BRQ7YC53X7YIMPGVGBAJ7SEHTVKUAAAAAAAAAAD5EVQQ`

### The recorded loop

The deploy script sent these transactions with the team's Testnet keys, which play the depositor, the account owner, the other wallet and the operator. The price spike in step 8 was written by the team to test the safety check.

| # | What happened | Ledger | Transaction |
|:-:|---|:-:|---|
| 1 | The yield contract was connected to Blend's Testnet pool. | 6404540 | [`fd235986…`](https://stellar.expert/explorer/testnet/tx/fd235986cda640dd766698a78b3cb8a7c49b66ca5f3ffbd0e0783f095982fede) |
| 2 | The team added 1 XLM to cover rounding when money comes back from Blend. | 6404546 | [`37a86f17…`](https://stellar.expert/explorer/testnet/tx/37a86f17a91114abc35649a8dc6d831aebe22a797e2d4bcf6e2e0073783f2b9d) |
| 3 | The depositor sent 100 XLM to the `W...` address of #1001 and became its owner. The vault lent 90 XLM to Blend. | 6404549 | [`fade4f8c…`](https://stellar.expert/explorer/testnet/tx/fade4f8c041b7dd4d8378960789cd5eb3f4c6e854e1ca217b9d576a77caf855d) |
| 4 | **The owner claimed #2001 before anyone paid into it.** | 6404552 | [`a8902a74…`](https://stellar.expert/explorer/testnet/tx/a8902a748843e7120e0a59968650e65ab3f9d3070dd6c836698841fed503ec9d) |
| 5 | **Another wallet sent 20 XLM to #2001 with an ordinary transfer.** It did not call the vault and got no control over the money. | 6404555 | [`125af518…`](https://stellar.expert/explorer/testnet/tx/125af51820397d02487dd3efae523e81d2e399f3f22b2d2cdb65d4a0a04e8b07) |
| 6 | The operator reported that transfer, and the vault credited it to the owner's account. | 6404558 | [`9af7d5b7…`](https://stellar.expert/explorer/testnet/tx/9af7d5b7d56bc2e270529d63e0dde289f0a0ec94bb7760a932e9d3a5f2aaa743) |
| 7 | A harvest credited 0.0001191 XLM of interest from Blend, earned in the 15 seconds since the previous transaction, which had also harvested. | 6404561 | [`01c22de1…`](https://stellar.expert/explorer/testnet/tx/01c22de11b923ff9f067e27772d1bdb1ba946bf21ab0bc05a9b01c5f95824e48) |
| 8 | Test prices were written: $1.184 on one feed, $1.000 on the other. | 6404564 | [`9972e54e…`](https://stellar.expert/explorer/testnet/tx/9972e54ee7f004db18803f7a002068f21df4e6f58dd0fc55c06dc67be07f53ce) |
| 9 | `check_safety` found the difference and stopped sweeps with reason `DIVERGE`. | 6404567 | [`08f49e59…`](https://stellar.expert/explorer/testnet/tx/08f49e590400ea774b5a00e8cff5dc76187f717de7d52f4c6923febb82604048) |
| 10 | **The owner withdrew 25 XLM while sweeps were stopped.** No admin signed. | 6404570 | [`7313415e…`](https://stellar.expert/explorer/testnet/tx/7313415e968fe2826922dd29f987fdadb76949f60b308d7bb9cbe366d73d75fb) |
| 11 | Normal prices were restored and the breaker was reset. | 6404576 | [`28099e3c…`](https://stellar.expert/explorer/testnet/tx/28099e3c70c87ab834f8a01b0323ba3c10eb8b4884be833563d8566239d06fc1) |

---

## What is real and what is simulated

| Part | Status today |
|---|---|
| `W...` addresses, claims, deposits, withdrawals, sweeps, harvests | **Live on Testnet**, using Testnet XLM |
| Crediting ordinary transfers | **Live on Testnet**, by a [scheduled function](apps/web/netlify/functions/credit-transfers.mts) that runs every 5 minutes. Transfers below 0.01 XLM are ignored |
| Yield | **Live on Testnet.** Real interest from a Blend v2 test pool. The rate comes from test borrowers. It was about 230% a year when we measured it on December 23, 2026, which says nothing about returns with real money |
| Safety check and its limits | **Live on Testnet.** The prices are copied in by the team's keeper, not read on-chain (see below) |
| USDC bridge (Circle CCTP) | **Simulated.** No USDC is burned or minted. The Bridge page builds the message in Circle's documented format, but a real transfer would not be credited yet: Circle's forwarder takes `G...`, `M...` and `C...` recipients, not `W...`, and this vault holds XLM |
| Several dollar tokens (USDC, YLDS, USDT0, MGUSD) | **Simulated**, with sample rates |
| Backend API in `apps/api` | **Simulated** accounts, balances and prices. The website does not use it |

**The two prices.** A second scheduled function ([`oracle-keeper.mts`](apps/web/netlify/functions/oracle-keeper.mts)) runs every 30 minutes. It copies the USDC price from Reflector's Testnet contract and from Bitstamp's public ticker, each with its own timestamp, into `OracleGuard`, and then harvests the interest. If either price source fails, it writes nothing and does not harvest. After 60 minutes without an update the prices count as too old and sweeps stop.

---

## The safety check

Before money leaves the vault to be lent, `OracleGuard` compares two USDC prices:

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
| `withdraw` by the owner | Works. It uses liquid money first, then takes the rest back from Blend |

`withdraw` never requires a passing safety check, and it still works if the safety contract itself fails. Both cases are covered in [`contracts/omnibus_vault/src/test.rs`](contracts/omnibus_vault/src/test.rs).

**What it does not do.** It watches USDC, because the vault is meant to hold USDC later. Today the vault holds XLM, so the check shows how the stop works but does not guard against a fall in the XLM price. It also does not check the health of the lending pool: if a pool loses money because its own collateral was mispriced, this check would not see it.

---

## What you have to trust

The contracts give the team **no** way to withdraw a credited balance, change who owns an account, or replace the vault, safety or yield contract. These points remain:

- **The operator.** An ordinary transfer does not call the vault, so a team service reports which account it was for and who sent it. The vault refuses the same report twice and never credits more than it received, but it cannot check the report itself, so a dishonest operator could name the wrong account. Every report is a public event with the hash of the original transaction. Deposits made through the vault do not need the operator.
- **The admin** can pause deposits, sweeps and harvests, but not withdrawals. It can also change the operator, the bridge contract and how much of the vault is kept as cash. While nothing is lent out, it can switch lending off.
- **The keeper** writes the prices that the safety check compares, and its key can stop or restart sweeps and change the check's settings.
- **Blend.** Lent money carries the risk of the pool. If the pool is short of cash, withdrawals beyond the liquid part have to wait. If it loses money, the vault does not share the loss out: those who withdraw first are paid first.
- **The customer's own wallet.** Ownership cannot be changed, so nobody can help if a customer loses their key.
- **The code** has our own tests but no outside audit.

---

## How it works

```mermaid
flowchart LR
    U["Anyone paying in"] -->|"deposit or ordinary transfer to W... address"| V["OmnibusVault"]
    S["Operator service"] -->|"credits ordinary transfers"| V
    V -->|"sweep above 10% liquid"| Y["YieldAdapter"]
    Y <-->|"lends, collects interest"| P["Blend Testnet pool"]
    Y -->|"harvest raises the share price"| V
    O["OracleGuard"] -->|"allows or stops sweeps"| V
    V -->|"withdraw, signed by the owner"| B["Customer who owns the account"]
    K["Keeper: Reflector + Bitstamp prices"] --> O
```

**Accounting.** Each account holds shares of the vault. The share price is an `i128` with 18 decimals, and multiplications use a 256-bit intermediate value so they cannot overflow midway. Once the vault holds about 1 XLM or more, interest is harvested before every credit, so a new deposit gets no share of what was earned before it. CAP-0084 does not allow a `W...` address as a storage key, so accounts are stored under their number: `SubAccount(u64)`.

**Address layout.** A `W...` address is 43 bytes, written as 69 Base32 characters:

| Bytes | Meaning | Account #1001 |
|:-:|---|---|
| 0 | Version byte for a contract with a number | `0xB0` |
| 1–32 | Vault contract | `CCYPDX5X…HTVKVLXY` |
| 33–40 | Account number, big-endian `u64` | `0x00000000000003e9` |
| 41–42 | CRC16-XModem checksum, little-endian | `0x2b08` |

**Stellar features used**

| Feature | Use | Code |
|---|---|---|
| CAP-0084 `W...` addresses | Customer accounts in one vault | [`omnibus_vault`](contracts/omnibus_vault/src/lib.rs), [`muxedAddress.ts`](apps/web/src/lib/muxedAddress.ts) |
| Transfer events with an account number | Crediting ordinary payments | [`credit-transfers.mts`](apps/web/netlify/functions/credit-transfers.mts) |
| Blend v2 pool | Lending and interest on Testnet | [`yield_adapter`](contracts/yield_adapter/src/lib.rs) |
| SEP-40 price format | Reflector price for the safety check | [`oracle_guard`](contracts/oracle_guard/src/lib.rs), [`oracle-keeper.mts`](apps/web/netlify/functions/oracle-keeper.mts) |
| Varial wallet and Friendbot | Signing real Testnet transactions in the browser | [`wallet.ts`](apps/web/src/lib/wallet.ts) |
| Circle CCTP V2 (simulated) | Message format for a future USDC route | [`cctp.ts`](apps/web/src/lib/cctp.ts) |

---

## Path to Mainnet

| Area | Today | Needed |
|---|---|---|
| **Platform tools** | None; the demo site plays the customer | Invite links or an SDK so that a platform's customers can claim accounts |
| **Asset** | Testnet XLM | A USDC vault, with a Blend pool chosen for its collateral and cash |
| **Lending risk** | One pool, no loss sharing | Checks on the pool itself, a limit per pool, and a fair way to share a loss |
| **Prices** | Copied in by the team's keeper | `OracleGuard` reading two independent on-chain feeds. It needs a separate asset setting per feed |
| **Ordinary transfers** | One operator reports them | Several independent operators, or a proof the contract can check |
| **Bridge** | Simulated | A burn signed on the source chain, Circle's real attestation, and a step that credits the right account once |
| **Admin powers** | Single keys; the admin can pause new money and change the operator | A multisig with a delay |
| **Setup** | Contracts are initialized in a separate step after deployment, so someone else could do it first | Initialization in the same transaction as the deployment |
| **Storage** | Records are extended when used | A job that extends or restores inactive accounts |
| **Security** | Our own tests | An independent audit, monitoring and alerts |

---

## Repository

```text
alcove/
├── contracts/
│   ├── omnibus_vault/     # Accounts, claims, shares, deposits, withdrawals, sweeps
│   ├── oracle_guard/      # Two-price safety check
│   └── yield_adapter/     # Lends to a Blend v2 pool; fixed-rate mode for tests
├── apps/
│   ├── web/               # React site, reads Testnet directly; includes the two scheduled functions
│   └── api/               # Simulated API for trying the flow without a wallet
├── config/deployments.json  # Contract IDs, WASM hashes and recorded transactions
└── scripts/               # Demo launchers, deployment, on-chain verifier
```

Build commands, API routes and the rules that changes must keep are in [AGENTS.md](./AGENTS.md).

## License

[MIT](./LICENSE)
