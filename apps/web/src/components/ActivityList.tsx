import { useMemo, useState } from 'react';
import { PROOF_TRANSACTIONS } from '../lib/deployment';
import { formatDate, formatRelativeTime, formatXlm } from '../lib/format';
import { useAlcove } from '../store/alcoveStore';
import type { ActivityType } from '../types/alcove';
import { TxLink } from './ui/Primitives';

const FILTERS: { label: string; types: ActivityType[] | null }[] = [
  { label: 'All', types: null },
  { label: 'Money in', types: ['deposit', 'transfer'] },
  { label: 'Orders', types: ['hold', 'collect', 'release'] },
  { label: 'Withdrawals', types: ['withdraw'] },
];

interface Row {
  id: string;
  type: ActivityType;
  title: string;
  when: string;
  amount?: string;
  hash: string;
}

const SIGN: Partial<Record<ActivityType, string>> = {
  deposit: '+',
  withdraw: '−',
  collect: '−',
};

/** Lists confirmed transactions only, each with an explorer link. */
export function ActivityList({ limit = 6 }: { limit?: number }) {
  const { liveEvents } = useAlcove();
  const [filter, setFilter] = useState(FILTERS[0]);

  const rows = useMemo<Row[]>(() => {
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
    return [...own, ...recorded];
  }, [liveEvents]);

  const visible = rows.filter((r) => !filter.types || filter.types.includes(r.type)).slice(0, limit);

  return (
    <div>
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
      {visible.length === 0 ? (
        <p className="py-6 text-sm text-[#5C5C58]">
          No matching transactions yet.
        </p>
      ) : (
        <ul className="divide-y divide-[#F0EFEA]">
          {visible.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#111111]">{row.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#6B6B66]">
                  <span>{row.when}</span>
                  <TxLink hash={row.hash} />
                </p>
              </div>
              {row.amount && (
                <span className="shrink-0 text-right font-mono text-[13px] font-medium tabular-nums text-[#111111]">
                  {SIGN[row.type] ?? ''}
                  {row.amount}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
