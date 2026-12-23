import { Buffer } from 'node:buffer';
import { Address, Keypair, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import deployments from '../../../../config/deployments.json';
import { env, errorText, json, readContract, sendContractCall } from '../lib/stellar.mts';

/**
 * Credits plain XLM transfers that were sent to a `W...` address of the vault.
 *
 * A token transfer does not call the contract that receives it, so the vault cannot see the
 * account number by itself. The number is in the transfer event. This function reads those events
 * and reports each one with `credit_transfer`, signed by the vault operator. The contract accepts
 * each transfer once and never credits more than it received.
 */

const VAULT_ID = deployments.contracts.omnibusVault.contractId;
const TOKEN_ID = deployments.externalContracts.nativeXlmSac;
/** About 11 hours. A missed run is caught up by the next one. */
const LOOKBACK_LEDGERS = 8_000;
/** 0.01 XLM. Smaller transfers cost more to credit than they are worth. */
const MIN_STROOPS = 100_000n;
/** Scheduled functions are stopped after 30 seconds, so start no transaction after this. */
const DEADLINE_MS = 18_000;

export interface PlainTransfer {
  txHash: string;
  eventIndex: number;
  sender: string;
  muxId: bigint;
  amount: bigint;
}

/** Returns null for transfers without an account number, such as the vault's own deposits. */
export function parseTransfer(event: rpc.Api.EventResponse): PlainTransfer | null {
  const data = scValToNative(event.value) as unknown;
  if (typeof data !== 'object' || data === null) return null;
  const { amount, to_muxed_id: muxId } = data as { amount?: unknown; to_muxed_id?: unknown };
  if (typeof amount !== 'bigint' || typeof muxId !== 'bigint') return null;
  if (muxId === 0n || amount < MIN_STROOPS) return null;
  return {
    txHash: event.txHash,
    eventIndex: Number(event.id.split('-')[1]),
    sender: String(scValToNative(event.topic[1])),
    muxId,
    amount,
  };
}

async function findTransfers(server: rpc.Server): Promise<PlainTransfer[]> {
  const { sequence } = await server.getLatestLedger();
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [TOKEN_ID],
      topics: [
        [
          xdr.ScVal.scvSymbol('transfer').toXDR('base64'),
          '*',
          Address.fromString(VAULT_ID).toScVal().toXDR('base64'),
          '*',
        ],
      ],
    },
  ];
  const found: PlainTransfer[] = [];
  const limit = 200;
  let page = await server.getEvents({
    startLedger: Math.max(1, sequence - LOOKBACK_LEDGERS),
    filters,
    limit,
  });
  for (let i = 0; i < 10; i++) {
    found.push(...page.events.map(parseTransfer).filter((t) => t !== null));
    if (page.events.length < limit) break;
    page = await server.getEvents({ cursor: page.cursor, filters, limit });
  }
  return found;
}

const idArgs = (t: PlainTransfer) => [
  xdr.ScVal.scvBytes(Buffer.from(t.txHash, 'hex')),
  nativeToScVal(t.eventIndex, { type: 'u32' }),
];

export default async function handler(_req: Request): Promise<Response> {
  const started = Date.now();
  const secret = env('GUARDIAN_SECRET_KEY') || env('GUARDIAN_SECRET');
  if (!secret) {
    console.warn('[credit-transfers] GUARDIAN_SECRET_KEY is not configured; skipping.');
    return json({ skipped: true, reason: 'missing_operator_secret' });
  }
  const keypair = Keypair.fromSecret(secret);
  const server = new rpc.Server(deployments.rpcUrl);

  const transfers = await findTransfers(server);
  const waiting: PlainTransfer[] = [];
  for (let i = 0; i < transfers.length; i += 10) {
    const chunk = transfers.slice(i, i + 10);
    const done = await Promise.all(
      chunk.map((t) => readContract(server, VAULT_ID, 'is_transfer_credited', ...idArgs(t)))
    );
    waiting.push(...chunk.filter((_, j) => done[j] === false));
  }

  const credited: string[] = [];
  const failed: string[] = [];
  for (const t of waiting) {
    if (Date.now() - started > DEADLINE_MS) break;
    try {
      const hash = await sendContractCall(
        server,
        keypair,
        VAULT_ID,
        'credit_transfer',
        nativeToScVal(t.muxId, { type: 'u64' }),
        Address.fromString(t.sender).toScVal(),
        nativeToScVal(t.amount, { type: 'i128' }),
        ...idArgs(t)
      );
      credited.push(hash);
    } catch (err) {
      // One transfer that cannot be credited must not hold up the others.
      failed.push(`${t.txHash}: ${errorText(err)}`);
    }
  }

  const summary = {
    ok: failed.length === 0,
    seen: transfers.length,
    waiting: waiting.length,
    credited,
    failed,
  };
  console.log(`[credit-transfers] ${JSON.stringify(summary)}`);
  return json(summary, failed.length === 0 ? 200 : 502);
}

/** Never on minute 0 or 30: the oracle keeper signs with the same account then. */
export const config = {
  schedule: '2-57/5 * * * *',
};
