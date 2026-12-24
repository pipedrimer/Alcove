# Alcove

[![Live demo](https://img.shields.io/badge/Live%20demo-usealcove.netlify.app-065f46)](https://usealcove.netlify.app)
[![Stellar Hacks](https://img.shields.io/badge/Stellar%20Hacks-Full%20Orbit%202026-111111)](#for-the-judges)
[![On-chain checks](https://img.shields.io/badge/on--chain%20checks-20%2F20-065f46)](#check-it-yourself)
[![Contract tests](https://img.shields.io/badge/contract%20tests-20%2F20-065f46)](#how-to-run)

**Use a platform without handing it your money.**

**The problem.** Your balance on a platform is often just a promise. The funds sit in the platform's own wallets, and if those are drained, the number on your screen won't bring them back.

[Almost $9 billion in crypto was stolen in 2026](https://www.trmlabs.com/resources/blog/a-record-year-for-crypto-hacks-with-nearly-usd-9-billion-stolen), the worst year on record, in nearly three times as many hacks as in 2025. Attackers who got hold of keys and internal systems took the most, including from the DeFi projects KelpDAO and Drift. A platform can also simply fail. In 2024 the fintech company Synapse went bankrupt, and [more than 100,000 people were locked out of their money](https://www.nbcnews.com/business/consumer/-no-money-thousands-americans-see-savings-vanish-synapse-fintech-crisi-rcna181419).

Protecting customer funds shouldn't rest on a platform's security alone, least of all at an early-stage startup, where a single hack can end the company.

**The answer.** Alcove is a vault that lets customers fund a platform account without giving up custody.

Deposits are held in a Soroban contract, and only the customer's wallet can withdraw them. To pay for an order, the customer signs a hold with a maximum amount and an expiry date. The platform can verify the funds before it delivers, then collect once, up to that limit. Anything it doesn't collect returns to the customer's available balance.

This also limits what a platform breach can cost. An attacker with the platform's keys could collect only from holds customers have already approved. The rest of their balances stay out of reach.

For example, with a deposit of 100 and an order of up to 30:

| | You can withdraw | The platform can collect |
|---|---|---|
| You deposit 100 | 100 | 0 |
| You approve 30 for the order | 70 | up to 30, once |
| It delivers and collects 20 | 80 | 0 |
| Or it never collects, and the hold expires | 100 | 0 |

**Try it as a customer:** [usealcove.netlify.app/statements](https://usealcove.netlify.app/statements) is a pay-per-use service with its own server and key. Approve up to 30 test XLM, and it collects only what you used.

Alcove is a working prototype on **Stellar Testnet**. It uses test money, has not had an outside security audit, and must not be used with real money.

**[Live demo](https://usealcove.netlify.app)** · **[For platforms](#for-platforms)** · **[Sample platform](#a-platform-that-uses-it)** · **[Check it yourself](#check-it-yourself)** · **[How to run](#how-to-run)** · **[For the judges](#for-the-judges)** · **[Stellar technology](#what-it-uses-from-stellar)** · **[Testnet proofs](#live-on-stellar-testnet)** · **[What is not finished](#what-is-not-finished)** · **[What you have to trust](#what-you-have-to-trust)**

---

## Who it is for

Platforms where customers keep a balance and spend from it:

- **Stores and marketplaces.** The customer approves the price when they order. The store collects when it ships.
- **Pay-as-you-go services**, such as hosting, APIs or AI tools. Credits stay with the customer, who approves a limit. The service collects what was used.
- **Rentals and bookings.** The guest approves a deposit. The host takes what is owed, or lets the approval end.
- **Delivery and repairs.** The customer approves the estimate. The final bill can be lower, but never higher.

**It does not fit** a platform that has to move customers' money without asking, such as an exchange that trades from one shared wallet.

---

## For platforms

**Let customers fund an account without giving up custody.** The platform is the one that integrates Alcove. The customer only needs a Stellar wallet.

Why you would want it:

- **Easier to trust.** Customers can check for themselves that you cannot touch their balance. This matters most for early-stage teams that still have to earn trust.
- **Covered before you deliver.** You can verify the funds first. The customer cannot withdraw the approved amount until the hold ends.
- **A breach costs less.** Customer balances never sit behind your own keys. Stolen keys could collect only from holds customers have already approved.
- **Charge the real cost.** Collect up to the approved limit. Anything you don't collect returns to the customer.
- **Simple deposits.** Each customer has their own address, with no memo and no contract to deploy for each one.

Why you might not: you cannot lend out or earn on customers' balances, and customers need a wallet and must approve each order.

**What you add to your site:**

| Step | Contract call | Who signs |
|---|---|---|
| 1. Give each customer a `W...` address, and let them claim it | `register_sub_account(owner, muxed_id)` | Customer |
| 2. At checkout, ask them to approve the amount | `place_hold(muxed_id, owner, platform, order_id, amount, expires_at)` | Customer |
| 3. Before you deliver, check that it is covered | `get_holds(muxed_id)` | Nobody, it is a free read |
| 4. After you deliver, collect the cost | `collect_hold(platform, muxed_id, order_id, amount, recipient)` | You |
| Or cancel the order | `release_hold(platform, muxed_id, order_id)` | You |

Any Stellar address can be the platform in a hold, so you can use the shared vault or deploy your own. Even as the admin of your own vault, you could not withdraw a customer's money.

### The kit

[`packages/alcove-kit`](packages/alcove-kit) is a small JavaScript library that covers every step above, in the customer's browser and on your server. This is the server's part:

```js
const check = await alcove.checkHold({ account, platform, orderId, amount });
if (!check.covered) return refuse(check.reason);

const cost = await deliver(order); // never more than check.hold.amount
await alcove.collect({ signer, account, orderId, amount: cost });
```

### A platform that uses it

**[Stellar Statements](https://usealcove.netlify.app/statements)** is a page on our site that works like an outside platform: it has its own server and its own key. It exports the payment history of any Stellar account as a CSV, for 0.1 test XLM per row. Nobody knows the number of rows until it looks, so this is a case where paying in advance does not work well.

1. **You approve a limit**, for example 30 XLM. Your wallet signs, and the money stays in your account.
2. **The server checks the approval** in the vault. It does not rely on what the browser says.
3. **It reads the payments** from Stellar's public Horizon servers, Mainnet or Testnet, up to the number of rows your limit covers.
4. **It collects for those rows**, waits for the confirmation and returns the file. If 175 rows cost 17.5 XLM, the other 12.5 XLM is free again at once. If there are no payments, it cancels the approval and charges nothing.

**It needs no database.** The order number is the fingerprint of the order and a random secret. So an approval fits exactly one order, and only the browser that made it can fetch the result. If the connection drops after you paid, asking again returns the same rows without a second payment, for about 11 hours, because the vault's public events show that the order was paid.

The payment data is real. The money is test money. The code is in [`apps/web/platform`](apps/web/platform) (server) and [`StatementsView.tsx`](apps/web/src/views/StatementsView.tsx) (page).

No outside platform has tried Alcove yet.

---

## Questions people ask

**What if the platform is hacked?** Someone with the platform's key could collect the orders that are open at that moment, up to the approved amounts. They could not touch the rest of any balance, because that needs the customer's own signature. The demo has a button that asks the live contract to do it, so you can watch it refuse.

**Is this an escrow?** Not in the usual sense. An escrow takes the money for one deal and pays it out when the deal's conditions are met. Here you keep a balance you can spend or withdraw, and only the amount you approved for an order is locked. The closest match is a hold on a bank card, like the one a hotel places. The contract does not check that anything was delivered.

**Why not just pay from my own wallet?** You can, if you are happy to pay in full before anything is delivered. A hold lets the platform see that it can be paid, lets it charge less than the maximum, and frees the money by itself if nothing happens.

**Why not use what Stellar already has?**

- A **token allowance** lets a platform take up to a limit, but it does not set the money aside. The wallet can be empty when the platform comes to collect.
- A **claimable balance** does set money aside, but [whoever claims it takes all of it](https://developers.stellar.org/docs/glossary/claimable-balance). The platform cannot charge less than the full amount.
- A **contract per customer** would work, but each customer needs their own deployment.

**Is the idea new?** Holds are not. Shopify and Coinbase use [card-style authorize and capture](https://shopify.engineering/commerce-payments-protocol) for USDC payments on Base, with an escrow for each payment. Other projects also use the new Stellar `W...` addresses for deposits. Alcove combines the two: the customer owns a standing balance at a platform, and approves each order out of it.

---

## What it does

1. **Gives each customer an address.** A `W...` address is the vault plus an account number. It is computed in the browser, so nothing is deployed and there is no fee.
2. **Makes the customer the owner.** They claim the account with their own wallet. Ownership is permanent.
3. **Accepts money from anyone.** Deposits through the vault count at once. Any wallet that supports `W...` addresses can also send XLM with an ordinary transfer. A service checks for those every 5 minutes and credits them.
4. **Holds money for orders.** The owner approves an amount, a platform and an end time. That platform can collect up to the amount once, or cancel. After the end time the money is free again without a transaction.
5. **Lets only the owner withdraw.** This works even while new deposits are paused. Only amounts on hold for an order are left out.

The money stays in the vault the whole time. It is not lent or invested, and balances are exact.

---

## What it uses from Stellar

| Stellar technology | What Alcove does with it |
|---|---|
| **`W...` addresses** ([CAP-0084](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md), new in Protocol 30) | Give every customer their own deposit address within a single contract. No memo, and no contract per customer. |
| **Smart contracts** (Soroban, written in Rust) | Hold the balances and enforce the rules: only the owner withdraws, and a platform collects only what was approved. |
| **Contract authorization** (`require_auth`) | The customer's own Stellar wallet signs each withdrawal and each approval. |
| **Stellar Asset Contract** | Lets the vault hold XLM through Stellar's standard token interface. The token is chosen at deployment. Only XLM has been tested. |
| **Transfer events** | An ordinary payment to a `W...` address records the account number, which is how the service knows whose it is. |

---

## Check it yourself

**In your browser.** Open [usealcove.netlify.app](https://usealcove.netlify.app). You need no extension: "Create a free browser wallet" makes a Testnet wallet with free test money.

- **Try it:** create an address, claim it, deposit, and place an order at the demo shop. Press **What if the shop is hacked?**, collect part of the order as the shop, then withdraw the rest.
- **[Sample platform](https://usealcove.netlify.app/statements):** order a real export and watch the platform collect less than you approved. [How it works](#a-platform-that-uses-it).
- **Proofs:** press **Try to take it** to ask the live contract to pay the shop, our admin or our operator from a customer's account. Every recorded transaction links to a public explorer.

**From your computer.** This needs Node.js, and no keys or packages:

```bash
node scripts/verify-testnet.mjs
```

It makes 20 checks against public Testnet servers:

- the network runs Protocol 30 or later, and the vault runs the code listed in [`config/deployments.json`](config/deployments.json) (2)
- both recorded `W...` addresses belong to this vault (2)
- every recorded transaction succeeded (13)
- the contract refuses withdrawals by the admin, the operator and the shop (3)

---

## How to run

You need Node.js 22.12 or newer. No keys or settings are needed. One command installs the website and opens it on `http://localhost:5173`:

```bash
node scripts/start.mjs
```

It uses the same live Testnet vault as the hosted site.

The same command also runs the server of the [sample platform](#a-platform-that-uses-it), at `http://localhost:5173/statements`. The first start creates a funded Testnet key for it in `apps/web/.env.local`, which git ignores.

**Tests and builds.** The contract needs Rust 1.91 or newer, the `wasm32v1-none` target and Stellar CLI 30.1.0.

```bash
cargo test --workspace          # 20 contract tests
stellar contract build          # target/wasm32v1-none/release/alcove_vault.wasm

cd packages/alcove-kit && npm ci && npm test   # 7 kit tests
cd apps/web && npm ci && npm test              # 9 tests of the sample platform's server
```

Run each of the last two from the root of the repository.

On Windows without the MSVC linker, use `cargo +stable-x86_64-pc-windows-gnu test --workspace`, and set `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` for the build.

`node scripts/deploy-testnet.mjs` deploys your own vault and records a new set of transactions. To host the site, set two keys on the host: `GUARDIAN_SECRET_KEY` for the service that credits ordinary transfers, and `PLATFORM_SECRET_KEY` (any funded Testnet account) for the sample platform. Without one of them, only that part does not work.

---

## For the judges

| Judged on | Where to look |
|---|---|
| **Working product (30)** | One contract on Testnet and [13 recorded transactions](#live-on-stellar-testnet). Anyone can claim, deposit, order, collect and withdraw from the browser. A [sample platform](#a-platform-that-uses-it) charges for a real service, with its own server and key. The site has no sample data or simulation mode. |
| **Innovation (25)** | Card-style holds on a balance the customer still owns, for many customers in one vault, using the [contract addresses that Protocol 30 introduced](#what-it-uses-from-stellar). [What is and isn't new](#questions-people-ask). |
| **Market fit (25)** | [Who it is for](#who-it-is-for), who it is not for, and [why and how a platform would integrate it](#for-platforms). |
| **Code quality (20)** | A 20 KB contract with 20 tests, and a [kit](#the-kit) with its own. One of them runs 3,000 random actions and checks that no money appears or disappears. An on-chain verifier, and plain lists of [what is not finished](#what-is-not-finished) and [what you have to trust](#what-you-have-to-trust). |

---

## Live on Stellar Testnet

| | |
|---|---|
| Vault | [`CCK3WWANLBGF4EE76LLPRNYCYUTBF33BIK46KGPKHV44ILFT2AYK6TDL`](https://stellar.expert/explorer/testnet/contract/CCK3WWANLBGF4EE76LLPRNYCYUTBF33BIK46KGPKHV44ILFT2AYK6TDL) |
| Code (WASM) | 19,599 bytes, hash `4630d6034d5b2a5d8329c1501ccabf05101c0cf3ef3ec5818daec8922eb3101e` |
| Account #1001 | `WCK3WWANLBGF4EE76LLPRNYCYUTBF33BIK46KGPKHV44ILFT2AYK6AAAAAAAAAAD5FVXQ` |
| Deployed | December 23, 2026, with `soroban-sdk 30.1.0` |

These transactions were sent in this order by the deploy script. We hold the Testnet keys of every wallet in it, including the customer's.

| # | What happened | Transaction |
|---|---|---|
| 1 | Deploy and set up the vault | [`c2ecc3d55d42…`](https://stellar.expert/explorer/testnet/tx/c2ecc3d55d426aa2b2d0e753ffcfdcc6cf43c55c94b9211f089b370527839fd3) |
| 2 | The customer claims account #1001 | [`80c1ce89e45b…`](https://stellar.expert/explorer/testnet/tx/80c1ce89e45b710bbd6b547e683ed52cec78cd94348108cfe8abcee0e82b4c36) |
| 3 | The customer deposits 100 XLM to #1001 | [`8ee46dc85742…`](https://stellar.expert/explorer/testnet/tx/8ee46dc857429f224f3cb783eaaad437de783beeb37bffbccc4e2adaca32c30a) |
| 4 | The customer approves up to 30 XLM for order 5001 | [`9cb374da1af5…`](https://stellar.expert/explorer/testnet/tx/9cb374da1af5333ad5aede8c66e4ec3f3f5d3f1763e9c4e43990cd98cfdee430) |
| 5 | The shop collects 20 XLM for order 5001 | [`5473aa81f368…`](https://stellar.expert/explorer/testnet/tx/5473aa81f368d93af092f5d05443542b1a664f2eb39d4a9467ef50a093124d6b) |
| 6 | The customer approves 10 XLM for order 5002, for 90 seconds | [`0a1fb4c688dd…`](https://stellar.expert/explorer/testnet/tx/0a1fb4c688dd95b0172224aab8d94692aa0f59baa769ce25b6945343d379376e) |
| 7 | The admin pauses new deposits | [`c2479e80e7c0…`](https://stellar.expert/explorer/testnet/tx/c2479e80e7c0b7b0abea97c9c18f3513e66b723f0c264d8e80129569a9d84d2e) |
| 8 | The customer withdraws 25 XLM during the pause | [`daf642ea7311…`](https://stellar.expert/explorer/testnet/tx/daf642ea7311f148e1cd11e811b2f59f093c5cb4b94f2216b6e1ecde3f183a52) |
| 9 | The admin allows new deposits again | [`f860041dc570…`](https://stellar.expert/explorer/testnet/tx/f860041dc570321a3c2993ad9b0ecde2a778fdb10b7077299f28e2ca25ef8ff1) |
| 10 | The customer withdraws 50 XLM after the hold expired | [`9ae2f0032d99…`](https://stellar.expert/explorer/testnet/tx/9ae2f0032d99dce23d09f90badc1fc91c74ab2d86f315c59c86ad8558ca155ad) |
| 11 | The customer claims account #2001 | [`b9db3c33c47e…`](https://stellar.expert/explorer/testnet/tx/b9db3c33c47ec6864634dca74fffcc82354880226f330d30841958e43913f1e2) |
| 12 | Another wallet sends 20 XLM to #2001 with a plain transfer | [`0c3a288b786a…`](https://stellar.expert/explorer/testnet/tx/0c3a288b786a75612122ea61c3b009986ce24a99b85057295b202c9e5e0764aa) |
| 13 | The operator credits that transfer to #2001 | [`e93ef58b2c25…`](https://stellar.expert/explorer/testnet/tx/e93ef58b2c259e36f864058d342290c263b12e579661f4a6c6bd4050737605af) |

After the last one, #1001 held 5 XLM and #2001 held 20 XLM. Visitors can pay into these accounts, so their balances can be higher now.

---

## What is not finished

- **The kit is a first version.** It is in this repository but not on npm, and the only platform that uses it is our own sample. There is no invite link or order dashboard. The kit has not had a security audit. The other pages of our website were built before it and make their own contract calls.
- **The shop under "Try it" is a demo.** There you play both sides: the shop is a second Testnet wallet in your browser that signs real Testnet transactions. On the sample platform you are only the customer, and the platform's key is on its server.
- **The sample platform has limits.** A statement has at most 1,000 rows, newest first, from the account's latest 2,000 payment records. Horizon does not give the amount of an account merge, so that cell is empty.
- **Test money only.** The vault holds Testnet XLM. A stablecoin such as USDC would be the likely choice for real use.
- **No delivery check and no disputes.** If a platform collects and does not deliver, the contract cannot help.
- **No outside security audit.**

Two buttons run test calls that are never sent to the network: **What if the shop is hacked?** and **Try to take it**. The site says so next to both. Everything else on it is a real Testnet transaction or a live read.

---

## What you have to trust

- **The platform, to deliver.** It can collect an approved amount, up to that amount, once, before the approval ends.
- **Your own approval.** You cannot cancel it early, or the platform could not rely on it. It ends when the platform collects or cancels, or at the time you set, at most 30 days away. An account can have 10 open approvals.
- **The page you sign on.** A hacked website could ask you to sign something wrong, so check what your wallet shows.
- **Our service, for ordinary transfers only.** A token transfer does not notify the vault, so a service reports which account it was for. The vault accepts each transfer once and never credits more than it received. It cannot check the account number, so a wrong report or a stolen service key could credit a new transfer to the wrong account. Money already in an account is not affected, and deposits made through the vault do not use the service.
- **Our admin, for two things.** It can pause new deposits and replace that service's key. It has no way to withdraw a customer's money, stop withdrawals, change an owner or replace the contract's code.
- **The contract's code.** All balances sit in one contract, so a bug in it could affect everyone.

A customer must claim their account before anyone pays into it. Without a claim, the first wallet that pays becomes the owner. If that is an exchange, the exchange owns the money.

If you lose your wallet key, nobody can recover the balance.

---

## How it works

```mermaid
sequenceDiagram
    actor C as Customer
    participant V as Alcove vault
    actor P as Platform
    C->>V: register_sub_account (claim #1001)
    C->>V: deposit_muxed (100)
    C->>V: place_hold (up to 30, order 5001)
    P->>V: get_holds: is the order covered?
    P-->>C: delivers
    P->>V: collect_hold (20)
    V-->>P: 20
    Note over V: The other 10 are free again
    C->>V: withdraw (80)
    V-->>C: 80
```

| Function | Who must sign |
|---|---|
| `register_sub_account`, `place_hold`, `withdraw` | The owner |
| `deposit_muxed` | Whoever pays |
| `collect_hold`, `release_hold` | The platform named in the hold |
| `credit_transfer` | The operator (our service) |
| `set_paused`, `set_operator` | The admin |

**The address.** Protocol 30 added `W...` addresses for contracts ([CAP-0084](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md)). One is 43 bytes, written as 69 characters. For account #1001:

| Bytes | Content | Value |
|---|---|---|
| 1 | Type: contract plus number | `b0` |
| 32 | The vault | `95bb580d584c5e10…b3d030af` |
| 8 | Account number | `00000000000003e9` |
| 2 | Checksum | `6b78` |

Stellar's older numbered `M...` addresses only work for ordinary accounts, where one key controls all the money. A contract is what lets each customer control their own part.

---

## Path to Mainnet

1. An outside security audit.
2. A stablecoin. Its issuer may be able to freeze it, which no vault can prevent.
3. A shared (multi-signature) admin key and more than one operator, so that no single key can pause deposits or report transfers.
4. More for platforms: the kit on npm, an invite link that lets a customer claim an account, and a page for collecting orders.
5. Optionally, a hold that the platform can collect only after the customer confirms delivery.

---

## Repository

```text
contracts/alcove_vault/       The Soroban contract and its tests
apps/web/                     Website (React, Vite), reads and writes Testnet directly
apps/web/netlify/functions/   The service that credits ordinary transfers
apps/web/platform/            The server of Stellar Statements, the sample platform
packages/alcove-kit/          JavaScript library for platforms
config/deployments.json       Contract ID, code hash and recorded transactions
scripts/start.mjs             Runs the website and the sample platform
scripts/verify-testnet.mjs    The 20 on-chain checks
scripts/deploy-testnet.mjs    Deploys a vault and records the transactions
```

[AGENTS.md](AGENTS.md) lists the rules that a change to the code must keep. Licensed under [MIT](LICENSE).
