# Alcove kit

Accept orders from balances that your customers keep control of. You see that an order is covered before you deliver, and collect only what it came to.

Version 0.1, for Stellar Testnet. It is not on npm yet, and it has not had a security audit. A platform that uses it is [live](https://usealcove.netlify.app/statements), with its server in [`apps/web/platform`](../../apps/web/platform).

## Install

From a copy of this repository:

```bash
npm install ./path/to/alcove/packages/alcove-kit --install-links
npm install @stellar/stellar-sdk
```

## Connect

The same in the browser and on your server. The vault's ID is in [`config/deployments.json`](../../config/deployments.json).

```js
import { createAlcove, keypairSigner, newAccountNumber, toUnits } from '@alcove/kit';

const alcove = createAlcove({
  vaultId: 'C...',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
});
```

## In your customer's browser

Their wallet signs each of these.

```js
// Once: an account that only this wallet can withdraw from.
const account = newAccountNumber();
await alcove.register({ signer, account });
alcove.addressFor(account); // their W... deposit address
await alcove.deposit({ signer, account, amount: toUnits('50') });

// At checkout: approve up to 30 for this order, for 15 minutes.
await alcove.approve({ signer, account, platform, orderId, amount: toUnits('30'), seconds: 900 });
```

A `signer` is an address and a function that returns the signed transaction, so any Stellar wallet fits:

```js
const signer = {
  address,
  sign: (transactionXdr, networkPassphrase) => wallet.sign(transactionXdr, networkPassphrase),
};
```

## On your server

```js
const signer = keypairSigner(Keypair.fromSecret(process.env.PLATFORM_SECRET_KEY));
const platform = signer.address;

const check = await alcove.checkHold({ account, platform, orderId, amount: toUnits('5'), waitMs: 8000 });
if (!check.covered) return refuse(check.reason); // 'not-found', 'too-small' or 'ends-too-soon'

const cost = await deliver(order); // at most check.hold.amount

await alcove.collect({ signer, account, orderId, amount: cost }); // the rest is the customer's again
// or, if there is nothing to charge:
await alcove.release({ signer, account, orderId });
```

## Good to know

- **Check on your server.** A customer's browser can say anything. `checkHold` asks the vault.
- **Order numbers are public.** Anyone can read them on-chain, so knowing one proves nothing. `orderIdFor(text)` makes the number a fingerprint of the order. Put a random secret in the text, and only someone who knows the secret can show that the order is theirs.
- **An approval can be collected once.** To charge for several uses, add them up and collect at the end, or ask for one approval per use.
- **Lost connections.** `findCollection` tells you whether an order was already paid in about the last 11 hours. If an error has `unconfirmed`, the transaction was sent and may still succeed, so check before you try again.
- **Errors** are `AlcoveError`. `code` is the contract's error number, if the contract refused the call.
- **Amounts** are `bigint`, in units of 0.0000001. Use `toUnits('12.5')` and `fromUnits(125000000n)`.
- **Approvals** last 30 days at most, and an account can have 10 open ones.

`getAccount`, `getHolds` and `withdraw` complete the list. All types are in [`types/index.d.ts`](types/index.d.ts).
