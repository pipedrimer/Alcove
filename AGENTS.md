# AGENTS.md: guide for judges and AI coding agents

Alcove gives each customer of a platform a balance that only they can withdraw. Orders are paid with holds. The [README](README.md) explains the product. This file covers the code.

## Layout

```text
contracts/alcove_vault/src/   lib.rs (functions), types.rs (storage, errors, limits), events.rs, test.rs
config/deployments.json       Written by the deploy script. Read by the website, the service and the verifier
scripts/
├── start.mjs                 Installs and starts the website, with the sample platform's server, on :5173
├── verify-testnet.mjs        20 read-only checks against Testnet. No keys, no npm packages
└── deploy-testnet.mjs        Deploys a vault, records 13 transactions and 3 calls that must be refused
packages/alcove-kit/          JavaScript library for platforms. src/index.js, types/ is generated from its JSDoc
apps/web/                     React 19, Vite, Tailwind 4
├── netlify/functions/credit-transfers.mts   Every 5 minutes: credits ordinary transfers
├── netlify/functions/api.mts The sample platform's server on Netlify. vite.config.ts runs it locally
├── platform/                 Stellar Statements, the sample platform. Uses the kit
│   ├── order.ts              Price, limits and the text whose fingerprint is the order number
│   ├── api.ts                Checks the approval, does the work, collects. Holds the platform's key
│   └── payments.ts           Horizon payments to CSV rows
├── netlify/lib/stellar.mts   Read and send helpers for that function
└── src/
    ├── lib/deployment.ts     The only access to deployments.json, and the text of each recorded transaction
    ├── lib/sorobanTestnet.ts Contract reads, signed transactions, test calls
    ├── lib/wallet.ts         Varial wallet, browser wallet, demo shop wallet
    ├── lib/statements.ts     The customer's side of an order at the sample platform
    ├── lib/muxedAddress.ts   W... addresses, using the Stellar SDK
    ├── store/                alcoveStore.tsx (state and actions), routes.ts (/, /accounts, /statements, /proofs)
    ├── components/           Layout, AccountDrawer, Holds, ActivityList, ui/Primitives
    └── views/                OverviewView, AccountsView ("Try it"), StatementsView, ProofsView
```

## Rules a change must keep

1. **Withdrawals always work.** `withdraw` needs the owner's signature and nothing else. Only amounts the owner put on hold are left out. A pause must never stop it.
2. **Nobody else can move the money.** Never add a way for the admin or operator to withdraw, place or collect a hold, change an owner, or replace the contract's code.
3. **Holds take only what was approved.** Only the owner places a hold. Only the platform it names can collect it: once, up to the amount, before `expires_at`. What is left over and expired holds become free without a transaction. The owner cannot cancel early. Collecting must work during a pause.
4. **No work that grows with the number of customers.** Never loop over accounts or store a list of them. The only loop is over one account's holds, and those are limited to 10, for 30 days at most.
5. **Balances are exact.** The sum of all balances never exceeds the tokens in the vault. The money is not lent or invested.
6. **Ordinary transfers are credited once.** `credit_transfer` is keyed by transaction hash and event index. The index is `Number(id.split('-')[1])` of the `transfer` event, not of the `fee` event. It never credits more than the vault received.
7. **Nothing pretends to be real.** The website shows only live reads and confirmed transactions. A test call that is not sent must say so and must not show a transaction hash.
8. **The platform's server decides.** It checks the hold on-chain before it delivers, never from what the browser says. It hands over the result only after the collection is confirmed.
9. **No copied IDs.** Contract IDs and hashes in code come from `config/deployments.json`.

A `W...` address (CAP-0084) is one version byte `0xB0`, the 32-byte contract hash, an 8-byte big-endian account number and a 2-byte little-endian CRC16-XModem checksum. That is 43 bytes, or 69 Base32 characters.

## Commands

Node.js 22.12 or newer. For the contract: Rust 1.91 or newer, target `wasm32v1-none`, `soroban-sdk` 30.1.0 and Stellar CLI 30.1.0.

```bash
node scripts/start.mjs            # website on http://localhost:5173
node scripts/verify-testnet.mjs   # 20 on-chain checks
cargo test --workspace            # 20 contract tests
stellar contract build            # target/wasm32v1-none/release/alcove_vault.wasm
cd apps/web && npm run build      # typecheck and production build
cd packages/alcove-kit && npm test       # 7 tests. `npm run types` after changing the JSDoc
cd apps/web && npm test                  # 9 tests of the sample platform's server
```

- Do not use plain `cargo build` for the WASM. It fails with `soroban-sdk` 30.1.
- Windows without the MSVC linker: `cargo +stable-x86_64-pc-windows-gnu test --workspace`, and `RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu` for the build.
- Changing the contract, including the `///` comments on its functions, changes the code hash. Deploy again with `node scripts/deploy-testnet.mjs`, then update the IDs in the README and in this file.
- The deploy script keeps its Testnet keys in `.env.testnet`, which git ignores. Never commit or print it.
- The website installs a copy of the kit, not a link. After changing the kit, run `npm install ../../packages/alcove-kit` in `apps/web`.
- The sample platform's server signs with `PLATFORM_SECRET_KEY`, any funded Testnet account. Locally the first start creates it in `apps/web/.env.local`.
- The crediting service signs with `GUARDIAN_SECRET_KEY`, set on the host. It must be the vault's operator.

## Read the live vault

Read-only, no key needed. Website: https://usealcove.netlify.app

```bash
stellar contract invoke \
  --id CCK3WWANLBGF4EE76LLPRNYCYUTBF33BIK46KGPKHV44ILFT2AYK6TDL \
  --rpc-url https://soroban-testnet.stellar.org \
  --network-passphrase "Test SDF Network ; September 2015" \
  --source-account GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN \
  --send no \
  -- get_sub_account --muxed_id 1001
```

Other reads: `get_vault_metrics`, `get_config`, `get_holds --muxed_id 1001`, `get_available --muxed_id 1001`.
