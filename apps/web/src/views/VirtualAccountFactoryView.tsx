import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  ExternalLink,
  Plus,
  QrCode,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import type { AssetSymbol } from '../types/treasury';
import { formatAddress, formatRelativeTime, formatUsd } from '../lib/format';
import { CopyChip, DeterministicQrSvg, HoverHint, WAddressTerm } from '../components/ui/Primitives';

const DEPOSIT_PRESETS = [1_000, 5_000, 25_000];
const TESTNET_XLM_PRESETS = [5, 10, 25];
const STELLAR_EXPERT_TX_BASE = 'https://stellar.expert/explorer/testnet/tx';
const TRIPPED_EXIT_PROOF_HASH =
  '174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115';

interface AccountTestnetProof {
  id: string;
  muxId: string;
  type: 'deposit' | 'withdraw';
  title: string;
  timeLabel: string;
  amountXlm: number;
  txHash: string;
}

const ACCOUNT_TESTNET_PROOFS: readonly AccountTestnetProof[] = [
  {
    id: 'acct-proof-100001-dep',
    muxId: '100001',
    type: 'deposit',
    title: 'Browser W... Deposit (Friendbot Wallet)',
    timeLabel: 'Ledger #6337834',
    amountXlm: 5,
    txHash: 'a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e',
  },
  {
    id: 'acct-proof-1001-wd',
    muxId: '1001',
    type: 'withdraw',
    title: 'Permissionless Exit While Breaker Tripped',
    timeLabel: 'Ledger #6333065',
    amountXlm: 25,
    txHash: TRIPPED_EXIT_PROOF_HASH,
  },
  {
    id: 'acct-proof-1001-dep',
    muxId: '1001',
    type: 'deposit',
    title: 'CAP-0084 W... Deposit & Auto-Sweep',
    timeLabel: 'Ledger #6333021',
    amountXlm: 100,
    txHash: '889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d',
  },
];

type AssetFilter = 'ALL' | AssetSymbol;
type SortField = 'balance' | 'yield' | 'newest' | 'name';
type SortDirection = 'asc' | 'desc';

export function VirtualAccountFactoryView() {
  const {
    networkMode,
    setNetworkMode,
    liveVaultMetrics,
    liveSubAccountBalancesXlm,
    wallet,
    connectWallet,
    liveTxPending,
    accounts,
    totalGasSavedUsd,
    spawnAccounts,
    depositToAccount,
    withdrawFromAccount,
    initiateCctpBridge,
    oracle,
    events,
  } = useTreasury();

  const isTestnet = networkMode === 'testnet';
  const liveSharePrice = liveVaultMetrics?.sharePrice ?? 1;

  // Create bar state
  const [labelInput, setLabelInput] = useState('');
  const [asset, setAsset] = useState<AssetSymbol>('USDC');

  // Table search, filter & sort state
  const [query, setQuery] = useState('');
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('ALL');
  const [sortField, setSortField] = useState<SortField>('balance');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Slide-over drawer state
  const [activeMuxId, setActiveMuxId] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'deposit' | 'withdraw'>('deposit');
  const [depositRail, setDepositRail] = useState<'native-stellar' | 'cctp-base'>('native-stellar');
  const [amountInput, setAmountInput] = useState('5000');

  const drawerTitleId = useId();
  const drawerRef = useRef<HTMLDivElement>(null);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.muxId === activeMuxId) ?? null,
    [accounts, activeMuxId]
  );

  useEffect(() => {
    if (!activeAccount) return;
    drawerRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveMuxId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeAccount]);

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = accounts.filter((acct) => {
      if (assetFilter !== 'ALL' && acct.asset !== assetFilter) return false;
      if (!q) return true;
      return (
        acct.label.toLowerCase().includes(q) ||
        acct.customerRef.toLowerCase().includes(q) ||
        acct.wAddress.toLowerCase().includes(q) ||
        acct.muxId.includes(q) ||
        acct.asset.toLowerCase().includes(q)
      );
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      if (sortField === 'balance') {
        if (isTestnet) {
          const balA = liveSubAccountBalancesXlm[a.muxId] ?? 0;
          const balB = liveSubAccountBalancesXlm[b.muxId] ?? 0;
          if (balA !== balB) return (balA - balB) * dir;
          return Number(a.muxId) - Number(b.muxId);
        }
        return (a.totalValueUsdc - b.totalValueUsdc) * dir;
      }
      if (sortField === 'yield') {
        if (isTestnet) {
          const balA = liveSubAccountBalancesXlm[a.muxId] ?? 0;
          const balB = liveSubAccountBalancesXlm[b.muxId] ?? 0;
          if (balA !== balB) return (balA - balB) * dir;
          return Number(a.muxId) - Number(b.muxId);
        }
        return (a.accruedYieldUsdc - b.accruedYieldUsdc) * dir;
      }
      if (sortField === 'newest') {
        return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
      }
      return a.label.localeCompare(b.label) * dir;
    });
  }, [accounts, assetFilter, isTestnet, liveSubAccountBalancesXlm, query, sortDir, sortField]);

  const handleSortSelect = (nextField: SortField) => {
    setSortField(nextField);
    setSortDir(nextField === 'name' ? 'asc' : 'desc');
  };

  const toggleColumnSort = (field: 'balance' | 'yield') => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const accountEvents = useMemo(() => {
    if (!activeAccount) return [];
    return events
      .filter((e) => e.muxId === activeAccount.muxId && e.network === 'sandbox')
      .slice(0, 5);
  }, [activeAccount, events]);

  const accountTestnetActivity = useMemo(() => {
    if (!activeAccount) return [];
    const seenHashes = new Set<string>();
    const sessionRows = events
      .filter((e) => e.muxId === activeAccount.muxId && e.network === 'testnet')
      .map((e) => {
        const hasChainTx = e.type !== 'spawn' && /^[0-9a-fA-F]{64}$/.test(e.txHash);
        if (hasChainTx) seenHashes.add(e.txHash.toLowerCase());
        return {
          id: e.id,
          type: e.type,
          title: e.title,
          timeLabel: formatRelativeTime(e.timestamp),
          amountXlm: e.amountUsdc,
          txHash: hasChainTx ? e.txHash : undefined,
        };
      });

    const confirmedRows = ACCOUNT_TESTNET_PROOFS.filter(
      (p) => p.muxId === activeAccount.muxId && !seenHashes.has(p.txHash.toLowerCase())
    ).map((p) => ({
      id: p.id,
      type: p.type,
      title: p.title,
      timeLabel: p.timeLabel,
      amountXlm: p.amountXlm,
      txHash: p.txHash,
    }));

    return [...sessionRows, ...confirmedRows].slice(0, 5);
  }, [activeAccount, events]);

  const activeLiveXlm = activeAccount ? (liveSubAccountBalancesXlm[activeAccount.muxId] ?? 0) : 0;
  const activeLiveYieldXlm =
    activeLiveXlm > 0 && liveSharePrice > 1
      ? Math.max(0, activeLiveXlm - activeLiveXlm / liveSharePrice)
      : 0;

  const handleCopy = async (id: string, value: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleCreate = (count: number) => {
    const name = labelInput.trim() || 'Customer Account';
    const created = spawnAccounts(count, name, asset);
    if (count === 1 && created[0]) {
      setLabelInput('');
      setActiveMuxId(created[0].muxId);
      setDrawerTab('deposit');
      setShowQr(false);
    }
  };

  const openDrawer = (muxId: string) => {
    setActiveMuxId(muxId);
    setDrawerTab('deposit');
    setDepositRail('native-stellar');
    setAmountInput(networkMode === 'testnet' ? '5' : '5000');
    setShowQr(false);
  };

  const handleDrawerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAccount) return;
    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || amount <= 0) return;

    if (drawerTab === 'deposit') {
      if (depositRail === 'cctp-base') {
        initiateCctpBridge({
          recipientMuxId: activeAccount.muxId,
          amountUsdc: amount,
          sourceChain: 'Base Sepolia',
          autoSweep: !oracle.circuitBreakerTripped,
        });
      } else {
        depositToAccount(activeAccount.muxId, amount, 'native-stellar');
      }
    } else {
      withdrawFromAccount(activeAccount.muxId, amount);
    }
  };

  return (
    <div className="space-y-8">
      {/* Clean Header */}
      <header>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-editorial text-3xl sm:text-4xl leading-tight text-[#111111]">
            Virtual Accounts
          </h1>
          {isTestnet ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#065F46]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
              Live Stellar Testnet · XLM
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E5DF] bg-[#F5F4F0] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#5C5C58]">
              Sandbox USD
            </span>
          )}
        </div>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">
          Every customer or invoice gets its own free Stellar <WAddressTerm /> deposit address. All
          balances share one vault.
        </p>
      </header>

      {/* Single-Row Create Accounts Bar */}
      <section
        aria-label="Create virtual accounts"
        className="flex flex-wrap items-end gap-4 rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-5"
      >
        <div className="w-full min-w-0 flex-1 sm:min-w-[220px]">
          <label
            htmlFor="va-label-input"
            className="mb-1.5 block text-xs font-medium text-[#5C5C58]"
          >
            Customer / Invoice Name
          </label>
          <input
            id="va-label-input"
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="e.g. Acme Corp — Invoice #1042"
            className="h-10 w-full rounded-lg border border-[#DCDCD6] bg-white px-3 text-sm text-[#111111] placeholder:text-[#8A8A84] focus:border-[#111111] focus:outline-none"
          />
        </div>

        <div className="w-full sm:w-40">
          <label
            htmlFor="va-asset-select"
            className="mb-1.5 block text-xs font-medium text-[#5C5C58]"
          >
            Asset
          </label>
          <select
            id="va-asset-select"
            value={asset}
            onChange={(e) => setAsset(e.target.value as AssetSymbol)}
            className="h-10 w-full rounded-lg border border-[#DCDCD6] bg-white px-3 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
          >
            <option value="USDC">USDC</option>
            <option value="USDT0">USDT0</option>
            <option value="YLDS">YLDS</option>
            <option value="MGUSD">MGUSD</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <HoverHint
            position="top"
            align="center"
            title="Create 1 Virtual Account"
            hint="Encodes a unique 64-bit mux ID into the Omnibus Vault W... StrKey and opens its deposit drawer immediately — $0 gas."
          >
            <button
              type="button"
              onClick={() => handleCreate(1)}
              className="pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create 1
            </button>
          </HoverHint>

          <HoverHint
            position="top"
            align="center"
            title="Batch Provision 10 Accounts"
            hint="Generates 10 unique CAP-0084 W... deposit addresses off-chain at $0 gas, saving ~$125 in contract deploys & Soroban rent."
          >
            <button
              type="button"
              onClick={() => handleCreate(10)}
              className="pressable inline-flex h-10 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-3.5 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
            >
              +10 Batch
            </button>
          </HoverHint>

          <HoverHint
            position="top"
            align="right"
            title="Batch Provision 50 Accounts"
            hint="Generates 50 unique customer or invoice W... addresses in one click at $0 gas, saving ~$625 vs. legacy contract-per-user vaults."
          >
            <button
              type="button"
              onClick={() => handleCreate(50)}
              className="pressable inline-flex h-10 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-3.5 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
            >
              +50 Batch
            </button>
          </HoverHint>

          <span className="ml-1 text-xs font-medium text-[#8A8A84]">$0 gas</span>
        </div>
      </section>

      {/* Infrastructure Cost Avoided Strip */}
      <div
        role="status"
        className="rounded-lg border border-[#E6E5DF] bg-[#F5F4F0] px-4 py-2.5 text-xs tabular-nums text-[#5C5C58]"
      >
        {isTestnet ? (
          <>
            <span className="font-medium text-[#111111]">
              {accounts.length} CAP-0084 W... addresses ready
            </span>
            {' · '}
            <span className="font-medium text-[#065F46]">$0.00 gas deployed</span>
            {' · '}
            <span className="font-medium text-[#111111]">
              {liveVaultMetrics?.activeSubAccounts ?? 2} funded on Stellar Testnet
            </span>
          </>
        ) : (
          <>
            <span className="font-medium text-[#111111]">{accounts.length} virtual accounts</span>
            {' · '}
            <span className="font-medium text-[#065F46]">{formatUsd(totalGasSavedUsd, 0)} saved</span>
            {' vs. deploying individual contracts · 0 bytes extra Soroban rent · Sandbox USD'}
          </>
        )}
      </div>

      {/* Clean Accounts Table Card */}
      <section className="overflow-hidden rounded-xl border border-[#E6E5DF] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E5DF] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A8A84]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search virtual accounts"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search name, invoice ref, or W... address"
                className="h-9 w-full rounded-lg border border-[#DCDCD6] bg-[#F7F6F3]/60 pl-9 pr-3 text-xs text-[#111111] placeholder:text-[#8A8A84] focus:border-[#111111] focus:bg-white focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by asset"
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value as AssetFilter)}
              className="h-9 w-full rounded-lg border border-[#DCDCD6] bg-white px-2.5 text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none cursor-pointer sm:w-auto"
            >
              <option value="ALL">All assets</option>
              <option value="USDC">USDC</option>
              <option value="USDT0">USDT0</option>
              <option value="YLDS">YLDS</option>
              <option value="MGUSD">MGUSD</option>
            </select>

            <select
              aria-label="Sort accounts"
              value={sortField}
              onChange={(e) => handleSortSelect(e.target.value as SortField)}
              className="h-9 w-full rounded-lg border border-[#DCDCD6] bg-white px-2.5 text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none cursor-pointer sm:w-auto"
            >
              <option value="balance">Balance: High → Low</option>
              <option value="yield">Yield Earned</option>
              <option value="newest">Newest</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>

          <span className="text-xs font-medium tabular-nums text-[#8A8A84]">
            Showing {filteredAccounts.length} accounts
          </span>
        </div>

        {/* Mobile Stacked Card List */}
        <div className="divide-y divide-[#EFECE6] md:hidden">
          {filteredAccounts.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-[#8A8A84]">
              No accounts match your search.
            </div>
          ) : (
            filteredAccounts.map((acct) => {
              const liveXlm = liveSubAccountBalancesXlm[acct.muxId] ?? 0;
              const liveYieldXlm =
                liveXlm > 0 && liveSharePrice > 1
                  ? Math.max(0, liveXlm - liveXlm / liveSharePrice)
                  : 0;

              return (
                <div
                  key={acct.id}
                  onClick={() => openDrawer(acct.muxId)}
                  className="space-y-3 p-4 transition-colors active:bg-[#FAFAF8] cursor-pointer"
                >
                  {/* Top row: Account identity + Live/Sandbox balance */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-[#111111]">
                        {acct.label}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#8A8A84]">
                        #{acct.muxId} · {acct.customerRef} ·{' '}
                        {isTestnet && liveXlm > 0 ? 'XLM' : acct.asset}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono text-sm font-medium tabular-nums">
                      {isTestnet ? (
                        <div className="inline-flex flex-col items-end gap-1">
                          <span className={liveXlm > 0 ? 'text-[#111111]' : 'text-[#8A8A84]'}>
                            {liveXlm.toFixed(4)} XLM
                          </span>
                          {liveXlm > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 font-sans text-[10.5px] font-medium text-[#065F46]">
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-[#059669]"
                                aria-hidden="true"
                              />
                              On-Chain
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#111111]">
                          {formatUsd(acct.totalValueUsdc, 2)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Middle row: W... Address CopyChip */}
                  <div onClick={(e) => e.stopPropagation()}>
                    <CopyChip
                      value={acct.wAddress}
                      display={formatAddress(acct.wAddress, 8, 6)}
                    />
                  </div>

                  {/* Bottom row: Yield display + Manage button */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      {isTestnet ? (
                        liveXlm > 0 ? (
                          <div className="flex flex-col">
                            <span className="text-xs font-medium text-[#065F46]">
                              O(1) Share Index
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#5C5C58]">
                              {liveYieldXlm > 0
                                ? `+${liveYieldXlm.toFixed(6)} XLM`
                                : `idx ${liveSharePrice.toFixed(6)}`}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-[#8A8A84]">O(1) Share Index</span>
                        )
                      ) : (
                        <span className="font-mono text-xs font-medium tabular-nums text-[#065F46]">
                          +{formatUsd(acct.accruedYieldUsdc, 2)}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDrawer(acct.muxId);
                      }}
                      className="pressable inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                    >
                      Manage
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E6E5DF] bg-[#FAFAF8] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8A8A84]">
                <th className="px-5 py-3">Account</th>
                <th className="px-4 py-3">Deposit Address (W...)</th>
                <th
                  className="px-4 py-3 text-right"
                  aria-sort={
                    sortField === 'balance'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleColumnSort('balance')}
                    className={`inline-flex items-center justify-end gap-1 uppercase tracking-[0.06em] hover:text-[#111111] cursor-pointer ${
                      sortField === 'balance' ? 'text-[#111111]' : 'text-[#8A8A84]'
                    }`}
                  >
                    <span>{isTestnet ? 'Balance (XLM)' : 'Balance (Sandbox USD)'}</span>
                    {sortField === 'balance' ? (
                      sortDir === 'desc' ? (
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 opacity-60" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th
                  className="px-4 py-3 text-right"
                  aria-sort={
                    sortField === 'yield'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleColumnSort('yield')}
                    className={`inline-flex items-center justify-end gap-1 uppercase tracking-[0.06em] hover:text-[#111111] cursor-pointer ${
                      sortField === 'yield' ? 'text-[#111111]' : 'text-[#8A8A84]'
                    }`}
                  >
                    <span>Yield Earned</span>
                    {sortField === 'yield' ? (
                      sortDir === 'desc' ? (
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      )
                    ) : (
                      <ArrowUpDown className="h-3 w-3 opacity-60" aria-hidden="true" />
                    )}
                  </button>
                </th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0EFEA] text-sm">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-sm text-[#8A8A84]">
                    No accounts match your search.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acct) => {
                  const liveXlm = liveSubAccountBalancesXlm[acct.muxId] ?? 0;
                  const liveYieldXlm =
                    liveXlm > 0 && liveSharePrice > 1
                      ? Math.max(0, liveXlm - liveXlm / liveSharePrice)
                      : 0;

                  return (
                    <tr
                      key={acct.id}
                      onClick={() => openDrawer(acct.muxId)}
                      className="transition-colors hover:bg-[#FAFAF8] cursor-pointer"
                    >
                      <td className="px-5 py-4">
                        <div className="font-medium text-[#111111]">{acct.label}</div>
                        <div className="mt-0.5 text-xs text-[#8A8A84]">
                          {isTestnet
                            ? `#${acct.muxId} · ${acct.customerRef} · ${liveXlm > 0 ? 'Stellar Testnet XLM' : acct.asset}`
                            : `${acct.customerRef} · ${acct.asset} · ${formatRelativeTime(acct.lastActivityAt)}`}
                        </div>
                      </td>

                      <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                        <CopyChip
                          value={acct.wAddress}
                          display={formatAddress(acct.wAddress, 8, 6)}
                        />
                      </td>

                      <td className="px-4 py-4 text-right font-mono font-medium tabular-nums text-[#111111]">
                        {isTestnet ? (
                          <div className="inline-flex flex-col items-end gap-1">
                            <span className={liveXlm > 0 ? 'text-[#111111]' : 'text-[#8A8A84]'}>
                              {liveXlm.toFixed(4)} XLM
                            </span>
                            {liveXlm > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 font-sans text-[10.5px] font-medium text-[#065F46]">
                                <span
                                  className="h-1.5 w-1.5 rounded-full bg-[#059669]"
                                  aria-hidden="true"
                                />
                                On-Chain
                              </span>
                            )}
                          </div>
                        ) : (
                          formatUsd(acct.totalValueUsdc, 2)
                        )}
                      </td>

                      <td className="px-4 py-4 text-right font-mono font-medium tabular-nums text-[#065F46]">
                        {isTestnet ? (
                          liveXlm > 0 ? (
                            <div className="inline-flex flex-col items-end">
                              <span className="font-sans text-xs font-medium text-[#065F46]">
                                O(1) Share Index
                              </span>
                              <span className="mt-0.5 text-[11px] font-normal text-[#5C5C58]">
                                {liveYieldXlm > 0
                                  ? `+${liveYieldXlm.toFixed(6)} XLM`
                                  : `idx ${liveSharePrice.toFixed(6)}`}
                              </span>
                            </div>
                          ) : (
                            <span className="font-sans text-xs font-normal text-[#8A8A84]">
                              O(1) Share Index
                            </span>
                          )
                        ) : (
                          `+${formatUsd(acct.accruedYieldUsdc, 2)}`
                        )}
                      </td>

                      <td
                        className="px-5 py-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openDrawer(acct.muxId)}
                          className="pressable inline-flex h-8 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Clean White Slide-Over Account Drawer */}
      {activeAccount && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[2px]"
          onClick={() => setActiveMuxId(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby={drawerTitleId}
        >
          <div
            ref={drawerRef}
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="drawer-surface flex h-full w-full max-w-md flex-col border-l border-[#E6E5DF] bg-white shadow-2xl focus:outline-none"
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#E6E5DF] px-4 py-4 sm:px-6 sm:py-5">
              <div className="min-w-0">
                <h2 id={drawerTitleId} className="truncate text-lg font-semibold text-[#111111]">
                  {activeAccount.label}
                </h2>
                <p className="mt-0.5 text-xs text-[#8A8A84]">
                  {activeAccount.customerRef} · {activeAccount.asset} · ID #{activeAccount.muxId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveMuxId(null)}
                aria-label="Close account drawer"
                className="pressable rounded-lg p-1.5 text-[#8A8A84] hover:bg-[#F5F4F0] hover:text-[#111111] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
              {/* Balance Summary */}
              <div className="grid grid-cols-2 gap-4 rounded-xl bg-[#F5F4F0] p-4">
                {isTestnet ? (
                  <>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs text-[#5C5C58]">Live On-Chain Balance</p>
                        {activeLiveXlm > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] font-medium text-[#065F46]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                            On-Chain
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#111111]">
                        {activeLiveXlm.toFixed(4)} XLM
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#5C5C58]">Yield Accounting</p>
                      <p className="mt-1 text-base font-semibold text-[#065F46]">
                        O(1) Share Index
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-[#5C5C58]">
                        {activeLiveYieldXlm > 0
                          ? `+${activeLiveYieldXlm.toFixed(6)} XLM accrued`
                          : `idx ${liveSharePrice.toFixed(6)}`}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <p className="text-xs text-[#5C5C58]">Total Balance (Sandbox USD)</p>
                      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#111111]">
                        {formatUsd(activeAccount.totalValueUsdc, 2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-[#5C5C58]">Yield Earned (Sandbox USD)</p>
                      <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#065F46]">
                        +{formatUsd(activeAccount.accruedYieldUsdc, 2)}
                      </p>
                    </div>
                  </>
                )}
              </div>

              {/* Full W... Address + Copy + QR Toggle */}
              <div className="rounded-xl border border-[#E6E5DF] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#5C5C58]">
                    Deposit Address (W...)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy('drawer-addr', activeAccount.wAddress)}
                      className="pressable inline-flex items-center gap-1.5 rounded-md border border-[#DCDCD6] bg-white px-2.5 py-1 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                    >
                      {copiedId === 'drawer-addr' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#065F46]" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#5C5C58]" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowQr((prev) => !prev)}
                      className={`pressable inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        showQr
                          ? 'border-[#111111] bg-[#111111] text-white'
                          : 'border-[#DCDCD6] bg-white text-[#111111] hover:bg-[#F5F4F0]'
                      }`}
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      {showQr ? 'Hide QR' : 'QR Code'}
                    </button>
                  </div>
                </div>

                <p className="mt-2.5 break-all rounded-lg bg-[#F5F4F0] p-3 font-mono text-xs leading-relaxed text-[#111111]">
                  {activeAccount.wAddress}
                </p>

                {showQr && (
                  <div className="mt-4 flex flex-col items-center rounded-xl border border-[#E6E5DF] bg-[#FAFAF8] p-5">
                    <DeterministicQrSvg value={activeAccount.wAddress} size={184} />
                    <p className="mt-3 text-xs text-[#5C5C58]">
                      Scan with any Stellar wallet · 0 XLM reserve required
                    </p>
                  </div>
                )}
              </div>

              {/* Segmented Deposit / Withdraw Tabs */}
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#F5F4F0] p-1">
                <button
                  type="button"
                  onClick={() => setDrawerTab('deposit')}
                  className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'deposit'
                      ? 'bg-white text-[#111111] shadow-xs'
                      : 'text-[#5C5C58] hover:text-[#111111]'
                  }`}
                >
                  Deposit
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('withdraw')}
                  className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer ${
                    drawerTab === 'withdraw'
                      ? 'bg-white text-[#111111] shadow-xs'
                      : 'text-[#5C5C58] hover:text-[#111111]'
                  }`}
                >
                  Withdraw
                </button>
              </div>

              {/* Circuit Breaker Guarantee Note on Withdraw (Sandbox) */}
              {!isTestnet && drawerTab === 'withdraw' && oracle.circuitBreakerTripped && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-xs leading-relaxed text-[#065F46]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>
                    <strong className="font-semibold">Withdrawals stay 100% open.</strong> Even
                    while the Safety Shield pauses automatic yield sweeps, customer funds can be
                    withdrawn immediately at any time.
                  </p>
                </div>
              )}

              {/* Honest Testnet Withdraw Owner-Auth Notice vs Interactive Form */}
              {isTestnet && drawerTab === 'withdraw' ? (
                <div className="space-y-4 rounded-xl border border-[#E6E5DF] bg-[#FAFAF8] p-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#065F46]"
                      aria-hidden="true"
                    />
                    <div className="space-y-1.5 text-xs leading-relaxed text-[#5C5C58]">
                      <p className="font-semibold text-[#111111]">
                        On-chain withdrawals require registered{' '}
                        <code className="rounded bg-[#EFECE6] px-1 py-0.5 font-mono text-[11px] text-[#111111]">
                          owner_auth
                        </code>
                      </p>
                      <p>
                        <code className="font-mono text-[11px] text-[#111111]">
                          OmnibusVault.withdraw()
                        </code>{' '}
                        verifies the sub-account&apos;s bound owner signature on Stellar Testnet so
                        third-party browser wallets cannot drain another customer&apos;s sub-account.
                        Withdrawals never gate on oracle health—even while the SEP-40 breaker is
                        tripped.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5 pt-1">
                    <a
                      href={`${STELLAR_EXPERT_TX_BASE}/${TRIPPED_EXIT_PROOF_HASH}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pressable inline-flex items-center justify-between rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
                    >
                      <span>
                        Verified Tripped-Breaker Exit Proof (25 XLM ·{' '}
                        <span className="font-mono">174edb01…</span>)
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>

                    <button
                      type="button"
                      onClick={() => {
                        setNetworkMode('sandbox');
                        setAmountInput('5000');
                      }}
                      className="pressable inline-flex h-10 w-full items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-4 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                    >
                      Switch to Sandbox USD to simulate arbitrary exits
                    </button>
                  </div>
                </div>
              ) : (
              /* Deposit / Withdraw Form */
              <form onSubmit={handleDrawerSubmit} className="space-y-4">
                {drawerTab === 'deposit' && (
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#5C5C58]">
                      Funding Source
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setDepositRail('native-stellar')}
                        className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                          depositRail === 'native-stellar'
                            ? 'border-[#111111] bg-[#111111] text-white'
                            : 'border-[#DCDCD6] bg-white text-[#111111] hover:bg-[#F5F4F0]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Stellar Direct</div>
                        <div
                          className={`mt-0.5 text-[11px] ${
                            depositRail === 'native-stellar' ? 'text-white/75' : 'text-[#8A8A84]'
                          }`}
                        >
                          ~5s settlement
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDepositRail('cctp-base')}
                        className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                          depositRail === 'cctp-base'
                            ? 'border-[#111111] bg-[#111111] text-white'
                            : 'border-[#DCDCD6] bg-white text-[#111111] hover:bg-[#F5F4F0]'
                        }`}
                      >
                        <div className="text-xs font-semibold">Bridge from Base</div>
                        <div
                          className={`mt-0.5 text-[11px] ${
                            depositRail === 'cctp-base' ? 'text-white/75' : 'text-[#8A8A84]'
                          }`}
                        >
                          Circle CCTP · 0 XLM
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="drawer-amount-input"
                      className="text-xs font-medium text-[#5C5C58]"
                    >
                      {networkMode === 'testnet' && drawerTab === 'deposit' && depositRail === 'native-stellar'
                        ? 'Amount (Live Testnet XLM)'
                        : `Amount (${activeAccount.asset})`}
                    </label>
                    {drawerTab === 'withdraw' && (
                      <button
                        type="button"
                        onClick={() => setAmountInput(activeAccount.totalValueUsdc.toFixed(2))}
                        className="font-mono text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                      >
                        Max {formatUsd(activeAccount.totalValueUsdc, 2)}
                      </button>
                    )}
                  </div>

                  {networkMode === 'testnet' &&
                    drawerTab === 'deposit' &&
                    depositRail === 'native-stellar' &&
                    wallet.provider !== 'varial' &&
                    wallet.provider !== 'testnet-burner' && (
                      <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs text-[#92400E]">
                        <span>Connect Varial or fund a 1-click Friendbot wallet to sign live on Testnet.</span>
                        <button
                          type="button"
                          onClick={() => void connectWallet('testnet-burner')}
                          disabled={wallet.connecting}
                          className="shrink-0 rounded-md bg-[#111111] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#262624] cursor-pointer disabled:opacity-50"
                        >
                          {wallet.connecting ? 'Funding…' : 'Fund Testnet Wallet'}
                        </button>
                      </div>
                    )}

                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-[#8A8A84]">
                      {networkMode === 'testnet' && drawerTab === 'deposit' && depositRail === 'native-stellar'
                        ? 'XLM'
                        : '$'}
                    </span>
                    <input
                      id="drawer-amount-input"
                      type="number"
                      min="1"
                      step="0.01"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      className={`h-11 w-full rounded-lg border border-[#DCDCD6] bg-white pr-4 font-mono text-base font-semibold tabular-nums text-[#111111] focus:border-[#111111] focus:outline-none ${
                        networkMode === 'testnet' && drawerTab === 'deposit' && depositRail === 'native-stellar'
                          ? 'pl-13'
                          : 'pl-8'
                      }`}
                    />
                  </div>

                  {drawerTab === 'deposit' && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {(networkMode === 'testnet' && depositRail === 'native-stellar'
                        ? TESTNET_XLM_PRESETS
                        : DEPOSIT_PRESETS
                      ).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setAmountInput(String(preset))}
                          className="rounded-md border border-[#DCDCD6] bg-white px-2.5 py-1 font-mono text-xs text-[#5C5C58] hover:bg-[#F5F4F0] hover:text-[#111111] cursor-pointer"
                        >
                          {networkMode === 'testnet' && depositRail === 'native-stellar'
                            ? `+${preset} XLM`
                            : `+$${preset.toLocaleString('en-US')}`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={liveTxPending}
                  className="pressable h-11 w-full rounded-lg bg-[#111111] text-sm font-medium text-white hover:bg-[#262624] cursor-pointer disabled:opacity-50"
                >
                  {liveTxPending
                    ? 'Signing & Confirming on Stellar Testnet…'
                    : drawerTab === 'deposit'
                      ? depositRail === 'cctp-base'
                        ? `Bridge $${Number(amountInput || 0).toLocaleString('en-US')} from Base`
                        : networkMode === 'testnet'
                          ? `Sign & Deposit ${Number(amountInput || 0).toLocaleString('en-US')} XLM on Testnet`
                          : `Deposit $${Number(amountInput || 0).toLocaleString('en-US')}`
                      : `Withdraw $${Number(amountInput || 0).toLocaleString('en-US')}`}
                </button>
              </form>
              )}

              {/* Recent Activity for this Account */}
              <div className="border-t border-[#F0EFEA] pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8A8A84]">
                  {isTestnet ? 'On-Chain Account Activity' : 'Account Activity (Sandbox USD)'}
                </h3>

                {isTestnet ? (
                  accountTestnetActivity.length === 0 ? (
                    <p className="mt-3 text-xs text-[#8A8A84]">
                      No Stellar Testnet transactions on sub-account #{activeAccount.muxId} yet.
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[#F0EFEA]">
                      {accountTestnetActivity.map((evt) => (
                        <li
                          key={evt.id}
                          className="flex items-center justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-[#111111]">{evt.title}</p>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[#8A8A84]">
                              <span>{evt.timeLabel}</span>
                              {evt.txHash && (
                                <>
                                  <span>·</span>
                                  <a
                                    href={`${STELLAR_EXPERT_TX_BASE}/${evt.txHash}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 font-mono text-[11px] font-medium text-[#1D4ED8] hover:underline"
                                  >
                                    {evt.txHash.slice(0, 8)}…
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                </>
                              )}
                            </div>
                          </div>
                          {typeof evt.amountXlm === 'number' && (
                            <span
                              className={`shrink-0 font-mono font-medium tabular-nums ${
                                evt.type === 'withdraw' ? 'text-[#111111]' : 'text-[#065F46]'
                              }`}
                            >
                              {evt.type === 'withdraw' ? '−' : '+'}
                              {evt.amountXlm.toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 4,
                              })}{' '}
                              XLM
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )
                ) : accountEvents.length === 0 ? (
                  <p className="mt-3 text-xs text-[#8A8A84]">
                    No transactions on this account yet.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-[#F0EFEA]">
                    {accountEvents.map((evt) => (
                      <li
                        key={evt.id}
                        className="flex items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[#111111]">{evt.title}</p>
                          <p className="text-[#8A8A84]">{formatRelativeTime(evt.timestamp)}</p>
                        </div>
                        {typeof evt.amountUsdc === 'number' && (
                          <span
                            className={`shrink-0 font-mono font-medium tabular-nums ${
                              evt.type === 'withdraw' ? 'text-[#111111]' : 'text-[#065F46]'
                            }`}
                          >
                            {evt.type === 'withdraw' ? '−' : '+'}
                            {formatUsd(evt.amountUsdc, 2)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
