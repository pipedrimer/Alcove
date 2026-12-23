import { useMemo, useState } from 'react';
import { PROOF_TRANSACTIONS } from '../lib/deployment';
import { formatDate, formatRelativeTime, formatUsd, formatXlm } from '../lib/format';
import { useTreasury } from '../store/treasuryStore';
import type { SettlementEventType } from '../types/treasury';
import { TxLink } from './ui/Primitives';

const FILTERS: { label: string; types: SettlementEventType[] | null }[] = [
  { label: 'All', types: null },
  { label: 'Deposits', types: ['deposit', 'claim', 'transfer', 'bridge', 'spawn'] },
  { label: 'Withdrawals', types: ['withdraw'] },
  { label: 'Holds', types: ['hold', 'collect', 'release'] },
  { label: 'Yield', types: ['sweep', 'harvest', 'fund'] },
  { label: 'Safety', types: ['oracle_trip', 'oracle_reset'] },
];

interface Row {
  id: string;
  type: SettlementEventType;
  title: string;
  when: string;
  amount?: string;
  hash?: string;
  blocked?: boolean;
}

const SIGN: Partial<Record<SettlementEventType, string>> = {
  deposit: '+',
  bridge: '+',
  harvest: '+',
  withdraw: '−',
  collect: '−',
};

/**
 * Testnet mode lists confirmed transactions only, each with an explorer link.
 * Simulated events have no hash and therefore no link.
 */
export function ActivityList({
  types,
  limit = 6,
  recordedOnly = false,
}: {
  /** Fixed selection. Without it the reader can filter. */
  types?: SettlementEventType[];
  limit?: number;
  /** Leaves out transactions sent from this browser. */
  recordedOnly?: boolean;
}) {
  const { networkMode, liveEvents, sandbox } = useTreasury();
  const [filter, setFilter] = useState(FILTERS[0]);
  const wanted = types ?? filter.types;

  const rows = useMemo<Row[]>(() => {
    if (networkMode === 'sandbox') {
      return sandbox.events.map((e) => ({
        id: e.id,
        type: e.type,
        title: e.title,
        when: formatRelativeTime(e.timestamp),
        amount: e.amountUsd === undefined ? undefined : formatUsd(e.amountUsd),
        blocked: e.blocked,
      }));
    }
    const own: Row[] = liveEvents.map((e) => ({
      id: e.id,
      type: e.type,
      title: e.title,
      when: `${formatRelativeTime(e.timestamp)}, sent from this browser`,
      amount: e.amountXlm === undefined ? undefined : formatXlm(e.amountXlm),
      hash: e.txHash,
    }));
    const recorded: Row[] = [...PROOF_TRANSACTIONS].reverse().map((p) => ({
      id: p.hash,
      type: p.type,
      title: p.title,
      when: `${formatDate(p.timestamp)}, deploy script`,
      amount: p.amountXlm === undefined ? undefined : formatXlm(p.amountXlm),
      hash: p.hash,
    }));
    return recordedOnly ? recorded : [...own, ...recorded];
  }, [liveEvents, networkMode, recordedOnly, sandbox.events]);

  const visible = rows.filter((r) => !wanted || wanted.includes(r.type)).slice(0, limit);

  return (
    <div>
      {!types && (
        <div role="group" aria-label="Filter activity" className="mb-2 flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.label}
              type="button"
              aria-pressed={f === filter}
              onClick={() => setFilter(f)}
              className={`rounded-md px-2.5 py-1 text-xs cursor-pointer ${
                f === filter
                  ? 'bg-[#F2F1EC] font-semibold text-[#111111]'
                  : 'font-medium text-[#5C5C58] hover:text-[#111111]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      {visible.length === 0 ? (
        <p className="py-6 text-sm text-[#5C5C58]">
          {networkMode === 'sandbox'
            ? 'Nothing yet. Actions you take in the simulation appear here.'
            : 'No matching transactions yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-[#F0EFEA]">
          {visible.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#111111]">{row.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#6B6B66]">
                  <span>{row.when}</span>
                  {row.hash && <TxLink hash={row.hash} />}
                </p>
              </div>
              <span
                className={`shrink-0 text-right font-mono text-[13px] font-medium tabular-nums ${
                  row.blocked ? 'text-[#B91C1C]' : 'text-[#111111]'
                }`}
              >
                {row.amount ? `${SIGN[row.type] ?? ''}${row.amount}` : row.blocked ? 'Stopped' : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
