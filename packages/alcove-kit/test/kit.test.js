import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Address,
  Keypair,
  Networks,
  Account,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from '@stellar/stellar-sdk';
import {
  AlcoveError,
  createAlcove,
  fromUnits,
  keypairSigner,
  newAccountNumber,
  orderIdFor,
  toUnits,
} from '../src/index.js';

const vaultId = StrKey.encodeContract(new Uint8Array(32).fill(7));
const platform = Keypair.random().publicKey();
const other = Keypair.random().publicKey();
const now = () => Math.floor(Date.now() / 1000);

const alcove = createAlcove({
  vaultId,
  rpcUrl: 'https://rpc.invalid',
  networkPassphrase: Networks.TESTNET,
});

/** Answers the next read with these holds, without a network. */
function withHolds(t, holds) {
  const retval = nativeToScVal(
    holds.map((h) => ({
      platform: Address.fromString(h.platform),
      order_id: BigInt(h.orderId),
      amount: h.amount,
      expires_at: BigInt(h.expiresAt),
    }))
  );
  return t.mock.method(rpc.Server.prototype, 'simulateTransaction', async () => ({
    transactionData: {},
    result: { retval },
  }));
}

test('amounts convert exactly in both directions', () => {
  assert.equal(toUnits('30'), 300_000_000n);
  assert.equal(toUnits('0.0000001'), 1n);
  for (const units of [0n, 1n, 175_000_000n, 123_456_789n, 10n ** 25n + 1n]) {
    assert.equal(toUnits(fromUnits(units)), units);
  }
  assert.equal(fromUnits(-15_000_000n), '-1.5');
  for (const bad of ['', '-1', '1e3', '1.12345678', '1,5', 'NaN', '.5']) {
    assert.throws(() => toUnits(bad), AlcoveError, bad);
  }
});

test('each account number has its own valid W... address', () => {
  const [a, b] = [newAccountNumber(), newAccountNumber()];
  assert.notEqual(a, b);
  assert.ok(StrKey.isValidMuxedContract(alcove.addressFor(a)));
  assert.notEqual(alcove.addressFor(a), alcove.addressFor(b));
});

test('an order number changes with every detail of the order', async () => {
  const id = await orderIdFor('30 rows, secret 1');
  assert.equal(id, await orderIdFor('30 rows, secret 1'));
  assert.notEqual(id, await orderIdFor('30 rows, secret 2'));
  assert.ok(BigInt(id) < 1n << 64n);
});

test('checkHold accepts an open hold for this platform and order', async (t) => {
  withHolds(t, [{ platform, orderId: '9', amount: 300n, expiresAt: now() + 600 }]);
  const result = await alcove.checkHold({ account: 5, platform, orderId: 9, amount: 300n });
  assert.equal(result.covered, true);
  assert.equal(result.hold.amount, 300n);
});

test('checkHold refuses another platform, another order, too little and too late', async (t) => {
  withHolds(t, [
    { platform: other, orderId: '9', amount: 300n, expiresAt: now() + 600 },
    { platform, orderId: '10', amount: 300n, expiresAt: now() + 600 },
    { platform, orderId: '11', amount: 300n, expiresAt: now() + 30 },
  ]);
  const reason = async (orderId, amount) =>
    (await alcove.checkHold({ account: 5, platform, orderId, amount })).reason;
  assert.equal(await reason('9', 1n), 'not-found');
  assert.equal(await reason('10', 301n), 'too-small');
  assert.equal(await reason('11', 1n), 'ends-too-soon');
});

test('a contract refusal keeps its error number and gets a readable message', async (t) => {
  const keypair = Keypair.random();
  t.mock.method(rpc.Server.prototype, 'getAccount', async (id) => new Account(id, '1'));
  t.mock.method(rpc.Server.prototype, 'simulateTransaction', async () => ({
    error: 'HostError: Error(Contract, #18)',
  }));
  const send = t.mock.method(rpc.Server.prototype, 'sendTransaction', async () => ({}));
  await assert.rejects(
    alcove.collect({ signer: keypairSigner(keypair), account: 5, orderId: 9, amount: 1n }),
    (err) => err instanceof AlcoveError && err.code === 18 && /No open approval/.test(err.message)
  );
  assert.equal(send.mock.callCount(), 0);
});

test('keypairSigner adds a valid signature', async () => {
  const keypair = Keypair.random();
  const tx = new TransactionBuilder(new Account(keypair.publicKey(), '1'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: '5' }))
    .setTimeout(30)
    .build();
  const signed = TransactionBuilder.fromXDR(
    await keypairSigner(keypair).sign(tx.toXDR(), Networks.TESTNET),
    Networks.TESTNET
  );
  assert.ok(keypair.verify(tx.hash(), signed.signatures[0].signature));
});
