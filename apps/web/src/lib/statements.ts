import { createAlcove, orderIdFor, type Receipt } from '@alcove/kit';
import { Networks } from '@stellar/stellar-sdk';
import {
  APPROVAL_SECONDS,
  orderText,
  type Network,
  type PlatformInfo,
  type StatementOrder,
  type StatementResult,
} from '../../platform/order.ts';
import type { WalletState } from '../types/alcove';
import { RPC_URL, VAULT_ID } from './deployment';
import { walletSigner } from './wallet';

/** The customer's side of an order at Stellar Statements, the sample platform. Uses the kit. */

const alcove = createAlcove({
  vaultId: VAULT_ID,
  rpcUrl: RPC_URL,
  networkPassphrase: Networks.TESTNET,
});

const STORAGE_KEY = `alcove_open_statement_${VAULT_ID}`;

/** An approved order without a result yet. It is saved, so that a lost connection loses nothing. */
export interface OpenOrder {
  order: StatementOrder;
  /** What the customer approved, in stroops. */
  limit: string;
  approvalHash: string;
}

export function loadOpenOrder(): OpenOrder | null {
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as OpenOrder | null;
  } catch {
    return null;
  }
}

export function saveOpenOrder(open: OpenOrder | null): void {
  try {
    if (open) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(open));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Without storage the order still works, but not after closing the page.
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const init = body ? { method: 'POST', body: JSON.stringify(body) } : {};
  const res = await fetch(path, init).catch(() => {
    throw new Error('The connection to the platform was lost. Try again. You will not pay twice.');
  });
  const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !answer) {
    throw new Error(answer?.error ?? 'The platform did not answer. Try again.');
  }
  return answer;
}

export interface PreparedOrder {
  orderId: string;
  /** Asks the wallet to approve exactly this order. The money does not move yet. */
  approve: () => Promise<Receipt>;
  order: StatementOrder;
}

export async function prepareOrder(
  wallet: WalletState,
  input: { account: string; network: Network; address: string; limit: bigint }
): Promise<PreparedOrder> {
  const { platform } = await api<PlatformInfo>('/api/info');
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  const order: StatementOrder = {
    account: input.account,
    network: input.network,
    address: input.address,
    // Payments of the last minute may still be arriving.
    asOf: new Date(Date.now() - 60_000).toISOString(),
    secret,
  };
  const orderId = await orderIdFor(orderText(order));
  return {
    order,
    orderId,
    approve: () =>
      alcove.approve({
        signer: walletSigner(wallet),
        account: input.account,
        platform,
        orderId,
        amount: input.limit,
        seconds: APPROVAL_SECONDS,
      }),
  };
}

export const fetchStatement = (open: OpenOrder): Promise<StatementResult> =>
  api<StatementResult>('/api/statement', open.order);
