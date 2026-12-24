import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderIdFor } from '@alcove/kit';
import { Keypair } from '@stellar/stellar-sdk';
import { handleApi, parseOrder } from './api.ts';
import { readPayments, toCsv, toRows, type PaymentRecord } from './payments.ts';
import { orderText, type StatementOrder } from './order.ts';

const me = Keypair.random().publicKey();
const them = Keypair.random().publicKey();
const base = { created_at: '2026-12-01T10:00:00Z', transaction_hash: 'ab' };
const order: StatementOrder = {
  account: '42',
  network: 'testnet',
  address: me,
  asOf: '2026-12-02T00:00:00.000Z',
  secret: '0'.repeat(32),
};

test('a payment becomes one row, seen from the exported account', () => {
  const payment = { ...base, type: 'payment', from: me, to: them, amount: '5.0', asset_type: 'native' };
  assert.deepEqual(toRows(payment, me), [[base.created_at, 'payment', 'out', '5.0', 'XLM', them, 'ab']]);
  assert.equal(toRows(payment, them)[0][2], 'in');
  assert.equal(toRows(payment, them)[0][5], me);
});

test('a path payment shows what the account itself sent or received', () => {
  const path: PaymentRecord = {
    ...base,
    type: 'path_payment_strict_send',
    from: me,
    to: them,
    amount: '9.0',
    asset_type: 'credit_alphanum4',
    asset_code: 'USDC',
    asset_issuer: 'GISSUER',
    source_amount: '40.0',
    source_asset_type: 'native',
  };
  assert.deepEqual(toRows(path, me)[0].slice(2, 5), ['out', '40.0', 'XLM']);
  assert.deepEqual(toRows(path, them)[0].slice(2, 5), ['in', '9.0', 'USDC:GISSUER']);
});

test('a contract call gives a row for each amount that involves the account, and no others', () => {
  const call: PaymentRecord = {
    ...base,
    type: 'invoke_host_function',
    asset_balance_changes: [
      { from: me, to: them, amount: '1.0', asset_type: 'native' },
      { from: them, to: me, amount: '2.0', asset_type: 'native' },
      { from: them, to: 'C...', amount: '3.0', asset_type: 'native' },
    ],
  };
  assert.deepEqual(
    toRows(call, me).map((row) => row[3]),
    ['1.0', '2.0']
  );
});

test('CSV cells with commas, quotes or line breaks are quoted', () => {
  const csv = toCsv([['a,b', 'c"d', 'e\nf', '', '', '', '']]);
  assert.equal(csv.split('\r\n')[1], '"a,b","c""d","e\nf",,,,');
});

test('a statement stops at the row limit and leaves out payments after its date', async (t) => {
  const records = Array.from({ length: 5 }, (_, i) => ({
    ...base,
    created_at: i === 0 ? '2026-12-03T00:00:00Z' : base.created_at,
    type: 'payment',
    from: them,
    to: me,
    amount: `${i}`,
    asset_type: 'native',
  }));
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ _embedded: { records }, _links: { next: { href: '' } } })
  );
  const limited = await readPayments(order, 3);
  assert.deepEqual(limited.rows.map((row) => row[3]), ['1', '2', '3']);
  assert.equal(limited.more, true);
  const all = await readPayments(order, 4);
  assert.equal(all.rows.length, 4);
  assert.equal(all.more, false);
});

test('changing any detail of an order changes its number, so the approval no longer fits', async () => {
  const id = await orderIdFor(orderText(order));
  for (const change of [
    { account: '43' },
    { network: 'mainnet' as const },
    { address: them },
    { asOf: '2026-12-02T00:00:01.000Z' },
    { secret: '1'.repeat(32) },
  ]) {
    assert.notEqual(await orderIdFor(orderText({ ...order, ...change })), id);
  }
});

test('the server refuses malformed orders', () => {
  assert.deepEqual(parseOrder({ ...order, extra: 1 }), order);
  for (const bad of [
    null,
    { ...order, account: '0' },
    { ...order, account: String(1n << 64n) },
    { ...order, network: 'other' },
    { ...order, address: '../fee_stats' },
    { ...order, asOf: 'soon' },
    { ...order, asOf: '2999-01-01T00:00:00Z' },
    { ...order, secret: 'short' },
  ]) {
    assert.throws(() => parseOrder(bad), JSON.stringify(bad));
  }
});

test('without a key the server says so, and it never reveals the key', async () => {
  const request = () => new Request('http://localhost/api/info');
  assert.equal((await handleApi(request(), undefined)).status, 503);
  const keypair = Keypair.random();
  const text = await (await handleApi(request(), keypair.secret())).text();
  assert.deepEqual(JSON.parse(text), { platform: keypair.publicKey() });
});

test('an account that does not exist has no rows, and no more to come', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  assert.deepEqual(await readPayments(order, 10), { rows: [], more: false });
});
