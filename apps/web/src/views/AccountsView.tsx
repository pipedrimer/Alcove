import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { Plus, Search } from 'lucide-react';
import { AccountDrawer } from '../components/AccountDrawer';
import {
  Badge,
  Button,
  CopyChip,
  Field,
  INPUT_CLASS,
  PageHeader,
  Panel,
  WAddressTerm,
  type BadgeTone,
} from '../components/ui/Primitives';
import { PROOF_ACCOUNT_ID } from '../lib/deployment';
import { formatAddress, formatXlm } from '../lib/format';
import type { LiveSubAccount } from '../lib/sorobanTestnet';
import { useAlcove } from '../store/alcoveStore';

interface Row {
  muxId: string;
  label: string;
  note: string;
  wAddress: string;
  balance: string;
  sortValue: number;
  status: { text: string; tone: BadgeTone };
}

function liveStatus(
  state: LiveSubAccount | null | undefined,
  publicKey: string | null
): Row['status'] {
  if (state === undefined) return { text: 'Reading…', tone: 'neutral' };
  if (state === null) return { text: 'Not readable', tone: 'gold' };
  if (state.owner === null) return { text: 'Not claimed', tone: 'gold' };
  if (state.owner === publicKey) return { text: 'Yours', tone: 'emerald' };
  return { text: 'Other owner', tone: 'neutral' };
}

function CreateForm({ onCreated }: { onCreated: (muxId: string) => void }) {
  const { createAccounts } = useAlcove();
  const [label, setLabel] = useState('');
  const [count, setCount] = useState('1');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = label.trim() || 'New account';
    const created = createAccounts(Number(count), name);
    if (created.length === 1) onCreated(created[0].muxId);
    setLabel('');
  };

  return (
    <Panel className="p-4 sm:p-5">
      <form
        onSubmit={handleSubmit}
        className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-end"
      >
        <Field label="Name">
          {(id) => (
            <input
              id={id}
              type="text"
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="For example: My shop balance"
              className={INPUT_CLASS}
            />
          )}
        </Field>
        <Field label="How many">
          {(id) => (
            <select
              id={id}
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className={INPUT_CLASS}
            >
              {['1', '5', '10'].map((n) => (
                <option key={n} value={n}>
                  {n === '1' ? '1 address' : `${n} addresses`}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button
          type="submit"
          variant="primary"
          className="!h-10"
          leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
        >
          Create
        </Button>
      </form>
    </Panel>
  );
}

export function AccountsView() {
  const { accounts, liveAccounts, wallet, live, refreshLive } = useAlcove();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'newest' | 'balance' | 'name'>('newest');
  const [selected, setSelected] = useState<string | null>(null);
  /** Search and sorting only help once there is a list to go through. */
  const manyAccounts = accounts.length > 3;
  const closeDrawer = useCallback(() => setSelected(null), []);

  const rows = useMemo<Row[]>(
    () =>
      accounts.map((a) => {
        const state = liveAccounts[a.muxId];
        const xlm = state ? Number(state.balanceStroops) / 1e7 : 0;
        return {
          muxId: a.muxId,
          label: a.label,
          note: a.muxId === PROOF_ACCOUNT_ID ? 'Used by the recorded transactions' : `#${a.muxId}`,
          wAddress: a.wAddress,
          balance: state ? formatXlm(xlm) : '—',
          sortValue: xlm,
          status: liveStatus(state, wallet.publicKey),
        };
      }),
    [accounts, liveAccounts, wallet.publicKey]
  );

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = rows.filter((r) =>
      [r.label, r.note, r.muxId, r.wAddress].some((text) => text.toLowerCase().includes(q))
    );
    if (sort === 'balance') found.sort((a, b) => b.sortValue - a.sortValue);
    if (sort === 'name') found.sort((a, b) => a.label.localeCompare(b.label));
    return found;
  }, [query, rows, sort]);

  return (
    <div className="space-y-8">
      <PageHeader title="Try it">
        Be the customer: create a <WAddressTerm /> address, claim it and add test money. Then place
        an order at the demo shop and switch sides to collect it. The shop gets what you approved,
        and you can withdraw the rest.
      </PageHeader>

      <CreateForm onCreated={setSelected} />

      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E5DF] p-4">
          {manyAccounts ? (
            <div className="relative w-full sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6B66]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search accounts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name or number"
                className={`${INPUT_CLASS} !pl-9`}
              />
            </div>
          ) : (
            <h2 className="text-base font-semibold">Accounts</h2>
          )}
          <div className="flex items-center gap-2">
            <select
              hidden={!manyAccounts}
              aria-label="Sort accounts"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className={`${INPUT_CLASS} !w-auto`}
            >
              <option value="newest">Newest first</option>
              <option value="balance">Highest balance</option>
              <option value="name">Name</option>
            </select>
            <Button className="!h-10" onClick={() => void refreshLive()}>
              Refresh
            </Button>
          </div>
        </div>

        {live.status === 'error' && (
          <p className="border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs text-[#92400E]">
            Stellar Testnet could not be read just now. Balances may be out of date.
          </p>
        )}

        {visible.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#5C5C58]">No account matches your search.</p>
        ) : (
          <ul className="divide-y divide-[#F0EFEA]">
            {visible.map((row) => (
              <li
                key={row.muxId}
                className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 md:grid-cols-[1.4fr_1.3fr_auto_1fr_auto]"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{row.label}</p>
                  <p className="truncate text-xs text-[#6B6B66]">{row.note}</p>
                </div>
                <div className="order-4 md:order-none">
                  <CopyChip value={row.wAddress} display={formatAddress(row.wAddress, 5, 7)} />
                </div>
                <div className="order-3 md:order-none">
                  <Badge tone={row.status.tone}>{row.status.text}</Badge>
                </div>
                <p className="text-right text-sm font-semibold tabular-nums">{row.balance}</p>
                <div className="order-5 col-span-2 md:order-none md:col-span-1">
                  <Button
                    size="sm"
                    className="w-full md:w-auto"
                    onClick={() => setSelected(row.muxId)}
                    aria-label={`Open ${row.label}`}
                  >
                    Open
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <p className="max-w-2xl text-xs leading-relaxed text-[#6B6B66]">
        This list is stored in your browser. Balances and owners come from the vault contract.
        Account numbers are random so that two visitors do not pick the same one. The demo shop is a
        second wallet in your browser, so you can see both sides of an order.
      </p>

      <AccountDrawer muxId={selected} onClose={closeDrawer} />
    </div>
  );
}
