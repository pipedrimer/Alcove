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
import { DEMO_MUX_ID } from '../lib/deployment';
import { formatAddress, formatUsd, formatXlm } from '../lib/format';
import type { LiveSubAccount } from '../lib/sorobanTestnet';
import { accountValue } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { AssetSymbol } from '../types/treasury';

const ASSETS: AssetSymbol[] = ['USDC', 'USDT0', 'YLDS', 'MGUSD'];

interface Row {
  muxId: string;
  label: string;
  note: string;
  wAddress: string | null;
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
  const { networkMode, createTestnetAccounts, simCreateAccounts } = useTreasury();
  const isTestnet = networkMode === 'testnet';
  const [label, setLabel] = useState('');
  const [count, setCount] = useState('1');
  const [asset, setAsset] = useState<AssetSymbol>('USDC');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = label.trim() || 'New account';
    if (isTestnet) {
      const created = createTestnetAccounts(Number(count), name);
      if (created.length === 1) onCreated(created[0].muxId);
    } else {
      simCreateAccounts(Number(count), name, asset);
    }
    setLabel('');
  };

  return (
    <Panel className="p-4 sm:p-5">
      <form
        onSubmit={handleSubmit}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto] lg:items-end"
      >
        <Field label="Customer or account name">
          {(id) => (
            <input
              id={id}
              type="text"
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="For example: My savings"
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
        {!isTestnet && (
          <Field label="Sample asset">
            {(id) => (
              <select
                id={id}
                value={asset}
                onChange={(e) => setAsset(e.target.value as AssetSymbol)}
                className={INPUT_CLASS}
              >
                {ASSETS.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            )}
          </Field>
        )}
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

export function VirtualAccountFactoryView() {
  const { networkMode, testnetAccounts, liveAccounts, wallet, sandbox, live, refreshLive } =
    useTreasury();
  const isTestnet = networkMode === 'testnet';
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'newest' | 'balance' | 'name'>('newest');
  const [selected, setSelected] = useState<string | null>(null);
  const closeDrawer = useCallback(() => setSelected(null), []);

  const rows = useMemo<Row[]>(() => {
    if (isTestnet) {
      return testnetAccounts.map((a) => {
        const state = liveAccounts[a.muxId];
        const xlm = state ? Number(state.valueStroops) / 1e7 : 0;
        return {
          muxId: a.muxId,
          label: a.label,
          note: a.muxId === DEMO_MUX_ID ? 'Used by the recorded transactions' : `#${a.muxId}`,
          wAddress: a.wAddress,
          balance: state ? formatXlm(xlm) : '—',
          sortValue: xlm,
          status: liveStatus(state, wallet.publicKey),
        };
      });
    }
    return sandbox.accounts.map((a) => {
      const value = accountValue(sandbox, a);
      return {
        muxId: a.muxId,
        label: a.label,
        note: `${a.customerRef} · ${a.asset}`,
        wAddress: null,
        balance: formatUsd(value),
        sortValue: value,
        status: value > 0 ? { text: 'Funded', tone: 'emerald' } : { text: 'Empty', tone: 'neutral' },
      };
    });
  }, [isTestnet, liveAccounts, sandbox, testnetAccounts, wallet.publicKey]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = rows.filter((r) =>
      [r.label, r.note, r.muxId, r.wAddress ?? ''].some((text) => text.toLowerCase().includes(q))
    );
    if (sort === 'balance') found.sort((a, b) => b.sortValue - a.sortValue);
    if (sort === 'name') found.sort((a, b) => a.label.localeCompare(b.label));
    return found;
  }, [query, rows, sort]);

  return (
    <div className="space-y-8">
      <PageHeader title="Accounts" mode={networkMode}>
        {isTestnet ? (
          <>
            Create a <WAddressTerm /> address and claim it, like a platform&apos;s customer would. From
            then on anyone can pay in, but only your wallet can withdraw. Creating one is free
            because nothing is sent to the network until you claim it or someone pays.
          </>
        ) : (
          'Sample customers with sample balances. Deposit, withdraw and watch the shares change.'
        )}
      </PageHeader>

      <CreateForm onCreated={setSelected} />

      <Panel className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-[#E6E5DF] p-4 sm:flex-row sm:items-center sm:justify-between">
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
          <div className="flex items-center gap-2">
            <select
              aria-label="Sort accounts"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              className={`${INPUT_CLASS} !w-auto`}
            >
              <option value="newest">Newest first</option>
              <option value="balance">Highest balance</option>
              <option value="name">Name</option>
            </select>
            {isTestnet && (
              <Button className="!h-10" onClick={() => void refreshLive()}>
                Refresh
              </Button>
            )}
          </div>
        </div>

        {isTestnet && live.status === 'error' && (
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
                  {row.wAddress ? (
                    <CopyChip value={row.wAddress} display={formatAddress(row.wAddress, 5, 7)} />
                  ) : (
                    <span className="font-mono text-xs text-[#6B6B66]">#{row.muxId}</span>
                  )}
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

      {isTestnet && (
        <p className="max-w-2xl text-xs leading-relaxed text-[#6B6B66]">
          This list is stored in your browser. Balances and owners come from the vault contract.
          Account numbers are random so that two visitors do not pick the same one.
        </p>
      )}

      <AccountDrawer muxId={selected} onClose={closeDrawer} />
    </div>
  );
}
