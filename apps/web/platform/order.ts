/** What the browser and the server have to agree on. */

/** 0.1 XLM for each row of the statement. */
export const PRICE_PER_ROW = 1_000_000n;
export const MAX_ROWS = 1_000;
/** How long the customer's approval lasts. The server needs well under a minute. */
export const APPROVAL_SECONDS = 15 * 60;

export type Network = 'mainnet' | 'testnet';

export interface StatementOrder {
  /** The customer's Alcove account number. */
  account: string;
  network: Network;
  /** The Stellar account whose payments are exported. */
  address: string;
  /** Payments after this moment are left out, so that asking again gives the same rows. */
  asOf: string;
  /** Random. Whoever knows it can fetch this order, because order numbers are public on-chain. */
  secret: string;
}

/** The order number is the fingerprint of this text, so an approval covers exactly this order. */
export const orderText = (order: StatementOrder): string =>
  JSON.stringify([
    'stellar-statements',
    order.account,
    order.network,
    order.address,
    order.asOf,
    order.secret,
  ]);

export interface StatementResult {
  csv: string;
  rows: number;
  /** The approved limit was reached before the end of the history. */
  more: boolean;
  /** Whole units, as text. */
  collected: string;
  returned: string;
  /** The transaction that collected or cancelled the approval. */
  hash: string;
  ledger: number;
}

export interface PlatformInfo {
  /** The address that customers approve and that collects. */
  platform: string;
}
