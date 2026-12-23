# Alcove

[![live-demo](https://img.shields.io/badge/Live%20Demo-usealcove.netlify.app-065f46)](https://usealcove.netlify.app)
[![track](https://img.shields.io/badge/Stellar%20Hacks-Full%20Orbit%202026-111111)](#for-the-judges)
[![testnet](https://img.shields.io/badge/Stellar%20Testnet-3%20contracts-065f46)](#live-on-stellar-testnet)
[![verifier](https://img.shields.io/badge/on--chain%20checks-28%2F28-065f46)](#check-it-yourself)
[![rust-tests](https://img.shields.io/badge/contract%20tests-46%2F46-065f46)](#how-to-run)

**Use a platform without handing it your money.**

**The problem.** When you add money to a platform, it often goes into a wallet the platform controls. If the platform is hacked, freezes withdrawals or shuts down, your balance can go with it.

**The answer.** With Alcove, your balance on the platform stays yours. Only your signature can withdraw it, so the platform can't freeze it and a hack of the platform can't drain it. When you buy something, you approve that amount, and it is all the platform can collect. The balance earns interest from a lending pool.

For example, you add 100 and place an order for 30:

- You approve 30 for that order. The platform can see on-chain that the order is covered.
- The platform delivers and collects up to 30, once.
- If it never collects, the approval ends and the 30 are free again.
- The other 70 stay free to withdraw the whole time.

Alcove is a **Stellar Testnet prototype**. It holds Testnet XLM, has not had an outside security audit, and must not be used with real money. The [What is real and what is simulated](#what-is-real-and-what-is-simulated) section says exactly which parts work today.

**[Live demo](https://usealcove.netlify.app)** · **[Check it yourself](#check-it-yourself)** · **[How to run](#how-to-run)** · **[For the judges](#for-the-judges)** · **[Testnet proofs](#live-on-stellar-testnet)** · **[What you have to trust](#what-you-have-to-trust)** · **[Path to Mainnet](#path-to-mainnet)** · **[AGENTS.md](./AGENTS.md)**

---

## Who it is for

Platforms where customers keep a balance and spend from it:

- **Stores and marketplaces.** The customer approves the price when they order. The store collects when it ships.
- **Pay-as-you-go services**, such as hosting, APIs or AI tools. Credits stay with the customer, who approves a limit. The service collects what was used.
- **Rentals and bookings.** The guest approves a deposit. The host takes what is owed, or lets the approval end.
- **Delivery and repairs.** The customer approves the estimate. The final bill can be lower, but never higher.

The customer gets a balance that nobody else can withdraw. The platform doesn't have to hold customers' balances, and still knows that an order is covered before it delivers.

It does not suit a platform that needs to use customers' money itself, such as an exchange that trades from one shared pool.

**What if the platform is hacked?** Someone with the platform's key could collect the orders that are open at that moment, up to the approved amounts. They could not take the rest of any balance, because that needs the customer's own signature. The demo site has a button that asks the live contract to do it, so you can watch it refuse.

**Is this an escrow?** Not in the usual sense. An escrow takes the money for one deal and releases it when the deal's conditions are met. Here you keep a balance that you can spend, withdraw and earn on, and only the amount you approved for an order is locked. The closest match is a hold on a bank card, like the one a hotel places. Delivering is still the platform's job: the contract does not check it.

**Why not `M...` addresses?** Stellar already has numbered `M...` addresses for ordinary accounts, and they are a good way to see who paid. They do not change who controls the money: the account's owner still holds all of it. Alcove needs a contract to hold the money, and contracts had no numbered addresses until CAP-0084, which arrived with Protocol 30.

---

## What it does

1. **Creates an address per customer.** The address is computed in the browser. There is no contract to deploy and no fee.
2. **Makes the customer the owner.** The customer claims the account with their own wallet (`register_sub_account`). Ownership is permanent. Without a claim, the first wallet that pays in becomes the owner, so a platform must not pay into an account before its customer has claimed it. Claiming, or a first payment, writes one small storage record.
3. **Accepts payments from anyone.** Any wallet can send XLM to the `W...` address with a normal token transfer and never call the vault. A scheduled service finds the transfer and credits it, normally within 5 minutes. Deposits made through the vault are credited at once.
4. **Holds money for orders.** The owner approves an amount, a platform and an end time (`place_hold`). That platform can collect up to the amount once (`collect_hold`) or cancel (`release_hold`). After the end time the money is free again without any transaction. An account can have 10 open holds, each for up to 30 days. The owner cannot cancel one early, or the platform could not rely on it.
5. **Lends idle money.** When money comes in, the vault keeps 10% as cash and lends the rest to a Blend v2 pool on Testnet, if the safety check passes. Withdrawals use the cash first. The interest comes from borrowers in that pool.
6. **Credits interest with one update.** `harvest_yield` raises one share price for the whole vault. It never loops over accounts, so its work does not grow with the number of customers.
7. **Keeps withdrawals with the owner.** Only the owner's signature can withdraw, and only amounts the owner approved for an order are left out. A pause or a failed safety check does not stop withdrawals.

There is no kit for platforms yet, such as an invite link that lets a customer claim an account, or a dashboard for collecting orders. On the demo site you play both sides from one browser: you are the customer, and a second Testnet wallet plays the shop.

---

## Check it yourself

**1. Check the contracts and recorded transactions. No keys or npm packages needed:**

```bash
node scripts/verify-testnet.mjs
```

It reads public Testnet servers and checks 28 things, including that each contract on-chain runs the WASM listed in [`config/deployments.json`](config/deployments.json), that the `W...` address decodes to the vault, and that every recorded transaction succeeded.

**2. Use the live vault in a browser** at [usealcove.netlify.app](https://usealcove.netlify.app), or [locally](#how-to-run):

- **Accounts:** create an address, connect a wallet, claim the address, deposit Testnet XLM and place an order at the demo shop. Then press **What if the shop is hacked?**, collect part of the order as the shop, and withdraw the rest. "Create a free browser wallet" makes a Testnet wallet funded by Friendbot, so no extension is needed.
- **Yield:** see the pool's current rate and press **Harvest yield** to send a real harvest.
- **Safety:** see the live prices and limits, and run the attack simulator. The simulator runs in the browser and never sends a transaction.
- **Proofs:** open every contract and recorded transaction on Stellar Expert, or take a `W...` address apart.

Pages carry a **Live Testnet** or **Simulated** label. The switch in the header changes the whole site to sample data.

**3. Read the vault with the Stellar CLI (optional):**

```bash
stellar contract invoke \
  --id CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62 \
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
cargo test --workspace                              # 46 contract tests: vault 23, guard 9, adapter 14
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
| **Working product (30)** | Three contracts on Testnet and a full recorded loop: deposit, claim, payment from another wallet, credit, interest, an approved order, a part collection, price attack, withdrawal during the attack ([proofs](#live-on-stellar-testnet)). Anyone can claim, deposit, order, collect and withdraw from the browser. |
| **Innovation (25)** | Card-style holds on a balance the customer still owns, which keeps earning interest from Blend, in one vault behind CAP-0084 addresses. Using `W...` addresses for deposits is not unique to Alcove. |
| **Market fit (25)** | [Who it is for](#who-it-is-for), including who it does not suit. |
| **Code quality (20)** | 46 contract tests, an API check script, an on-chain verifier, and written lists of [what is simulated](#what-is-real-and-what-is-simulated) and [what you have to trust](#what-you-have-to-trust). |

---

## Live on Stellar Testnet

Deployed on **December 23, 2026** with `soroban-sdk 30.1.0`. Earlier deployments were replaced, because changing the contracts means deploying them again.

| Contract | Testnet ID | WASM |
|---|---|---|
| **OmnibusVault** | [`CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62`](https://stellar.expert/explorer/testnet/contract/CAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGB62) | 39,332 B, `153c087b2b4e…` |
| **OracleGuard** | [`CBFP3PFOVFVVQO7YWIKEXIA5JQADAHLU4TXI3EWBZ6VH2QVYRSECWGXE`](https://stellar.expert/explorer/testnet/contract/CBFP3PFOVFVVQO7YWIKEXIA5JQADAHLU4TXI3EWBZ6VH2QVYRSECWGXE) | 15,756 B, `e19e89073f6e…` |
| **YieldAdapter** | [`CDBDJWXFCL2KSOXYDZTDU5HNSEF5C5CMHFAAHYYIKLNBHP5Y5E4QZI74`](https://stellar.expert/explorer/testnet/contract/CDBDJWXFCL2KSOXYDZTDU5HNSEF5C5CMHFAAHYYIKLNBHP5Y5E4QZI74) | 16,437 B, `433111c13fe3…` |

Account #1001 in the vault: `WAPTZYGVAVXPWTUVGKBW3PURHQRUBZGMH4SWFXG6ZCG52ENOET3WGAAAAAAAAAAD5ETBE`

### The recorded loop

The deploy script sent these transactions with the team's Testnet keys, which play the depositor, the account owner, the platform, the other wallet and the operator. The price spike in step 10 was written by the team to test the safety check.

| # | What happened | Ledger | Transaction |
|:-:|---|:-:|---|
| 1 | The yield contract was connected to Blend's Testnet pool. | 6405200 | [`86876097…`](https://stellar.expert/explorer/testnet/tx/86876097e323f5c669d2f80eaba67b5b096f0a227a0eb72f682e0bc1e15cbf96) |
| 2 | The team added 1 XLM to cover rounding when money comes back from Blend. | 6405204 | [`f9121f69…`](https://stellar.expert/explorer/testnet/tx/f9121f695a1b3f7e6880ba66d6021ad642cb00dbb20d3a81cf9f7a11e7d5e96d) |
| 3 | The depositor sent 100 XLM to the `W...` address of #1001 and became its owner. The vault lent 90 XLM to Blend. | 6405206 | [`ccb4cd0b…`](https://stellar.expert/explorer/testnet/tx/ccb4cd0b9f5c680e07be88b95a22f81b2fb5ee937b0acb1e2c166daa209c8278) |
| 4 | The owner claimed #2001 before anyone paid into it. | 6405208 | [`d47ac0f1…`](https://stellar.expert/explorer/testnet/tx/d47ac0f19fa0bd065721197d1d900ce8ce93e81aca2f406803844d84cb5674fc) |
| 5 | Another wallet sent 20 XLM to #2001 with an ordinary transfer. It did not call the vault and got no control over the money. | 6405210 | [`7d68577b…`](https://stellar.expert/explorer/testnet/tx/7d68577b26c4dbbaa2aa5bbdef6c7f165147e1078a175fb3c364362759a3097a) |
| 6 | The operator reported that transfer, and the vault credited it to the owner's account. | 6405212 | [`825dc3aa…`](https://stellar.expert/explorer/testnet/tx/825dc3aa6f25dc9c7ed26974902bc5341b6498ab7e8412894d86dff3738b758f) |
| 7 | A harvest credited 0.0000791 XLM of interest from Blend. | 6405214 | [`70d3c9cd…`](https://stellar.expert/explorer/testnet/tx/70d3c9cde0e6b5e4f7f2053d8f3ff7f56b07dd107bac12652b39076eae732cdb) |
| 8 | **The owner of #1001 approved up to 30 XLM for one order.** The rest of the balance stayed free to withdraw. | 6405216 | [`973eed93…`](https://stellar.expert/explorer/testnet/tx/973eed9343342147926d7a7ec85d8ad6994df18b8dfc2fc90ca73a5d29c79bd6) |
| 9 | **The platform collected 20 of the 30 XLM.** The other 10 XLM became free again. | 6405218 | [`547771d7…`](https://stellar.expert/explorer/testnet/tx/547771d7d739dc6efbf09fa05eea3cf3c1d2dfe281049d3070ac8f680ef7a22c) |
| 10 | Test prices were written: $1.184 on one feed, $1.000 on the other. | 6405220 | [`e1515824…`](https://stellar.expert/explorer/testnet/tx/e15158244cb078600bcee98d0b6d40def32bfc3b7896180306ec089c3a1ef0b2) |
| 11 | `check_safety` found the difference and stopped sweeps with reason `DIVERGE`. | 6405222 | [`fab68e62…`](https://stellar.expert/explorer/testnet/tx/fab68e62890a49abbbdbd01cbb64a45d00bf71abad7aa6d67e49b8a6d0e9985d) |
| 12 | **The owner withdrew 25 XLM while sweeps were stopped.** No admin signed. | 6405224 | [`bb2923d1…`](https://stellar.expert/explorer/testnet/tx/bb2923d126ab87b38342183d3d84b0b3caeece0ae42120ba4023e92df3178faa) |
| 13 | Normal prices were restored and the breaker was reset. | 6405228 | [`dadd161d…`](https://stellar.expert/explorer/testnet/tx/dadd161d1dbde7e7762e87624754edcb8b1397f86500365c92e082042e7d7b1e) |

---

## What is real and what is simulated

| Part | Status today |
|---|---|
| `W...` addresses, claims, deposits, holds, collections, withdrawals, sweeps, harvests | **Live on Testnet**, using Testnet XLM |
| The shop on the demo site | **Live contract calls** from a second Testnet wallet in your browser. There are no goods. "What if the shop is hacked?" is a test call that is never sent |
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
| `withdraw` by the owner and `collect_hold` by the platform | Work. They use liquid money first, then take the rest back from Blend |

`withdraw` never requires a passing safety check, and it still works if the safety contract itself fails. Both cases are covered in [`contracts/omnibus_vault/src/test.rs`](contracts/omnibus_vault/src/test.rs).

**What it does not do.** It watches USDC, because the vault is meant to hold USDC later. Today the vault holds XLM, so the check shows how the stop works but does not guard against a fall in the XLM price. It also does not check the health of the lending pool: if a pool loses money because its own collateral was mispriced, this check would not see it.

---

## What you have to trust

The contracts give the team **no** way to withdraw a credited balance, change who owns an account, or replace the vault, safety or yield contract. These points remain:

- **The platform, for the approved amount.** It can collect that amount without proving that it delivered. There is no dispute process.
- **The platform's website.** A hacked site could ask a customer to sign something wrong, so customers must check what their wallet shows.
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
    B -->|"approves an amount for an order"| V
    V -->|"collect, up to the approved amount"| M["Platform"]
    K["Keeper: Reflector + Bitstamp prices"] --> O
```

**Accounting.** Each account holds shares of the vault. The share price is an `i128` with 18 decimals, and multiplications use a 256-bit intermediate value so they cannot overflow midway. Once the vault holds about 1 XLM or more, interest is harvested before every credit, so a new deposit gets no share of what was earned before it. CAP-0084 does not allow a `W...` address as a storage key, so accounts are stored under their number: `SubAccount(u64)`.

**Holds.** A hold reserves an amount of the account's value, not shares, so the money keeps earning. The contract works out the free amount as the account's value minus its open holds, and skips holds whose end time has passed. Holds for an account are one record with at most 10 entries, so the cost has a fixed limit.

**Address layout.** A `W...` address is 43 bytes, written as 69 Base32 characters:

| Bytes | Meaning | Account #1001 |
|:-:|---|---|
| 0 | Version byte for a contract with a number | `0xB0` |
| 1–32 | Vault contract | `CAPTZYGV…ET3WGB62` |
| 33–40 | Account number, big-endian `u64` | `0x00000000000003e9` |
| 41–42 | CRC16-XModem checksum, little-endian | `0x2612` |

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
| **Platform tools** | None; the demo site plays the customer | Invite links or an SDK so that a platform's customers can claim accounts and approve orders |
| **Disputes** | None | An optional check, such as a delivery confirmation, for orders where the customer wants one |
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
│   ├── omnibus_vault/     # Accounts, claims, holds, shares, deposits, withdrawals, sweeps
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
