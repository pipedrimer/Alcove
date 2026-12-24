import { AlcoveError, createAlcove, keypairSigner, orderIdFor } from '@alcove/kit';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import deployments from '../../../config/deployments.json' with { type: 'json' };
import {
  MAX_ROWS,
  PRICE_PER_ROW,
  orderText,
  type PlatformInfo,
  type StatementOrder,
  type StatementResult,
} from './order.ts';
import { readPayments, toCsv } from './payments.ts';

/**
 * The server of Stellar Statements, a sample platform that is paid from Alcove balances. It holds
 * the platform's own key and no customer money.
 *
 *   GET  /api/info       the address that customers approve
 *   POST /api/statement  checks the approval, reads the payments, collects for the rows
 *
 * It keeps no database. The order number is the fingerprint of the order, so the approval on-chain
 * already says what was ordered, and the vault's events say whether it was paid.
 */

const alcove = createAlcove({
  vaultId: deployments.vault.contractId,
  rpcUrl: deployments.rpcUrl,
  networkPassphrase: deployments.networkPassphrase,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

class Refusal extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Returns a clean copy, or throws if any field is not what the browser would send. */
export function parseOrder(input: unknown): StatementOrder {
  const { account, network, address, asOf, secret } = (input ?? {}) as Record<string, unknown>;
  const refuse = (what: string) => new Refusal(400, `The order has no valid ${what}.`);
  if (typeof account !== 'string' || !/^[1-9]\d{0,19}$/.test(account) || BigInt(account) >> 64n) {
    throw refuse('Alcove account');
  }
  if (network !== 'mainnet' && network !== 'testnet') throw refuse('network');
  if (typeof address !== 'string' || !StrKey.isValidEd25519PublicKey(address)) {
    throw refuse('Stellar account');
  }
  if (typeof asOf !== 'string' || !(Date.parse(asOf) <= Date.now())) throw refuse('date');
  if (typeof secret !== 'string' || !/^[0-9a-f]{32}$/.test(secret)) throw refuse('secret');
  return { account, network, address, asOf, secret };
}

async function deliver(order: StatementOrder, platform: Keypair): Promise<StatementResult> {
  const signer = keypairSigner(platform);
  const { account } = order;
  const orderId = await orderIdFor(orderText(order));
  const name = { account, platform: signer.address, orderId };

  // 1. Is the order covered? The answer comes from the vault, not from the customer's browser.
  const check = await alcove.checkHold({ ...name, amount: PRICE_PER_ROW, waitMs: 8_000 });

  if (!check.covered) {
    if (check.reason === 'too-small') throw new Refusal(402, 'The approval does not cover one row.');
    if (check.reason === 'ends-too-soon') throw new Refusal(402, 'The approval is about to end.');
    // Already paid, but the customer lost the connection. Give the same rows again for free.
    const paid = await alcove.findCollection(name);
    if (!paid) throw new Refusal(402, 'There is no open approval for this order.');
    const { rows, more } = await readPayments(order, Number(paid.collected / PRICE_PER_ROW));
    return {
      csv: toCsv(rows),
      rows: rows.length,
      more,
      collected: paid.collected.toString(),
      returned: paid.returned.toString(),
      hash: paid.hash,
      ledger: paid.ledger,
    };
  }

  // 2. Do the work, up to what was approved.
  const approved = check.hold.amount;
  const affordable = approved / PRICE_PER_ROW;
  const maxRows = affordable > BigInt(MAX_ROWS) ? MAX_ROWS : Number(affordable);
  const { rows, more } = await readPayments(order, maxRows).catch((err: unknown) => {
    console.error('[statement]', err);
    throw new Refusal(502, 'The payment history could not be read. Nothing was collected.');
  });

  // 3. Collect what it came to. Whatever is left is the customer's again.
  const cost = BigInt(rows.length) * PRICE_PER_ROW;
  const { hash, ledger } =
    cost > 0n
      ? await alcove.collect({ signer, account, orderId, amount: cost })
      : await alcove.release({ signer, account, orderId });
  return {
    csv: toCsv(rows),
    rows: rows.length,
    more,
    collected: cost.toString(),
    returned: (approved - cost).toString(),
    hash,
    ledger,
  };
}

export async function handleApi(
  req: Request,
  platformSecret: string | undefined
): Promise<Response> {
  if (!platformSecret) return json({ error: 'This server has no platform key.' }, 503);
  const platform = Keypair.fromSecret(platformSecret);
  const route = `${req.method} ${new URL(req.url).pathname}`;
  try {
    if (route === 'GET /api/info') {
      return json({ platform: platform.publicKey() } satisfies PlatformInfo);
    }
    if (route === 'POST /api/statement') {
      const body: unknown = await req.json().catch(() => null);
      return json(await deliver(parseOrder(body), platform));
    }
    return json({ error: 'Not found.' }, 404);
  } catch (err) {
    if (err instanceof Refusal) return json({ error: err.message }, err.status);
    console.error('[api]', err);
    const unsure = err instanceof AlcoveError && (err.unconfirmed || err.code === 18);
    return json(
      {
        error: unsure
          ? 'The payment is not confirmed yet. Try again in a moment. You will not pay twice.'
          : 'Something went wrong on our server. Try again. You will not pay twice.',
      },
      503
    );
  }
}
