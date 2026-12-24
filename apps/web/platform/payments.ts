import type { StatementOrder } from './order.ts';

/** Reads an account's payments from Horizon, newest first, and writes them as CSV rows. */

const HORIZON = {
  mainnet: 'https://horizon.stellar.org',
  testnet: 'https://horizon-testnet.stellar.org',
};
const PAGE_SIZE = 200;
const MAX_PAGES = 10;

/** The fields of a Horizon payment record that a statement needs. Which ones exist depends on `type`. */
export interface PaymentRecord {
  type: string;
  created_at: string;
  transaction_hash: string;
  from?: string;
  to?: string;
  amount?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  source_amount?: string;
  source_asset_type?: string;
  source_asset_code?: string;
  source_asset_issuer?: string;
  funder?: string;
  account?: string;
  into?: string;
  starting_balance?: string;
  asset_balance_changes?: Array<{
    from?: string;
    to?: string;
    amount: string;
    asset_type?: string;
    asset_code?: string;
    asset_issuer?: string;
  }>;
}

/** date, type, direction, amount, asset, counterparty, transaction */
export type Row = [string, string, string, string, string, string, string];

export const HEADER: Row = [
  'date',
  'type',
  'direction',
  'amount',
  'asset',
  'counterparty',
  'transaction',
];

const assetName = (type?: string, code?: string, issuer?: string) =>
  type === 'native' ? 'XLM' : code ? `${code}:${issuer ?? ''}` : '';

/** One payment is one row. A contract call can move several amounts, which gives several rows. */
export function toRows(record: PaymentRecord, address: string): Row[] {
  const row = (from = '', to = '', amount = '', asset = ''): Row => [
    record.created_at,
    record.type,
    from === to ? 'self' : from === address ? 'out' : 'in',
    amount,
    asset,
    from === address ? to : from,
    record.transaction_hash,
  ];
  switch (record.type) {
    case 'create_account':
      return [row(record.funder, record.account, record.starting_balance, 'XLM')];
    case 'account_merge':
      // Horizon does not give the amount in this record.
      return [row(record.account, record.into, '', 'XLM')];
    case 'invoke_host_function':
      return (record.asset_balance_changes ?? [])
        .filter((c) => c.from === address || c.to === address)
        .map((c) =>
          row(c.from, c.to, c.amount, assetName(c.asset_type, c.asset_code, c.asset_issuer))
        );
    default: {
      // A path payment can leave the sender in one asset and arrive in another.
      const sentAs = record.from === address && record.source_amount !== undefined;
      return [
        sentAs
          ? row(
              record.from,
              record.to,
              record.source_amount,
              assetName(
                record.source_asset_type,
                record.source_asset_code,
                record.source_asset_issuer
              )
            )
          : row(
              record.from,
              record.to,
              record.amount,
              assetName(record.asset_type, record.asset_code, record.asset_issuer)
            ),
      ];
    }
  }
}

export function toCsv(rows: Row[]): string {
  const cell = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [HEADER, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** At most `maxRows` rows, and whether there were more. */
export async function readPayments(
  order: Pick<StatementOrder, 'network' | 'address' | 'asOf'>,
  maxRows: number
): Promise<{ rows: Row[]; more: boolean }> {
  const rows: Row[] = [];
  const asOf = Date.parse(order.asOf);
  let url: string | null =
    `${HORIZON[order.network]}/accounts/${order.address}/payments?order=desc&limit=${PAGE_SIZE}`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    // Horizon does not know the account, so it has no payments.
    if (res.status === 404) return { rows, more: false };
    if (!res.ok) throw new Error(`Horizon answered with HTTP ${res.status}.`);
    const body = (await res.json()) as {
      _embedded: { records: PaymentRecord[] };
      _links: { next: { href: string } };
    };
    const { records } = body._embedded;
    for (const record of records) {
      if (Date.parse(record.created_at) <= asOf) rows.push(...toRows(record, order.address));
    }
    if (rows.length > maxRows) return { rows: rows.slice(0, maxRows), more: true };
    url = records.length === PAGE_SIZE ? body._links.next.href : null;
  }
  return { rows, more: url !== null };
}
