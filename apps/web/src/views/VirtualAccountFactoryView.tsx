import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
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

type AssetFilter = 'ALL' | AssetSymbol;
type SortField = 'balance' | 'yield' | 'newest' | 'name';
type SortDirection = 'asc' | 'desc';

export function VirtualAccountFactoryView() {
  const {
    networkMode,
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
        return (a.totalValueUsdc - b.totalValueUsdc) * dir;
      }
      if (sortField === 'yield') {
        return (a.accruedYieldUsdc - b.accruedYieldUsdc) * dir;
      }
      if (sortField === 'newest') {
        return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
      }
      return a.label.localeCompare(b.label) * dir;
    });
  }, [accounts, assetFilter, query, sortDir, sortField]);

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
    return events.filter((e) => e.muxId === activeAccount.muxId).slice(0, 5);
  }, [activeAccount, events]);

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
        <h1 className="font-editorial text-4xl leading-tight text-[#111111]">
          Virtual Accounts
        </h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">
          Every customer or invoice gets its own free Stellar <WAddressTerm /> deposit address. All
          balances share one vault.
        </p>
      </header>

      {/* Single-Row Create Accounts Bar */}
      <section
        aria-label="Create virtual accounts"
        className="flex flex-wrap items-end gap-4 rounded-xl border border-[#E6E5DF] bg-white p-5"
      >
        <div className="min-w-[220px] flex-1">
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
        <span className="font-medium text-[#111111]">{accounts.length} virtual accounts</span>
        {' · '}
        <span className="font-medium text-[#065F46]">{formatUsd(totalGasSavedUsd, 0)} saved</span>
        {' vs. deploying individual contracts · 0 bytes extra Soroban rent'}
      </div>

      {/* Clean Accounts Table Card */}
      <section className="overflow-hidden rounded-xl border border-[#E6E5DF] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E5DF] px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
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
              className="h-9 rounded-lg border border-[#DCDCD6] bg-white px-2.5 text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none cursor-pointer"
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
              className="h-9 rounded-lg border border-[#DCDCD6] bg-white px-2.5 text-xs font-medium text-[#111111] focus:border-[#111111] focus:outline-none cursor-pointer"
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

        <div className="overflow-x-auto">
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
                    <span>Balance</span>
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
                  return (
                    <tr
                      key={acct.id}
                      onClick={() => openDrawer(acct.muxId)}
                      className="transition-colors hover:bg-[#FAFAF8] cursor-pointer"
                    >
                      <td className="px-5 py-4">
                        <div className="font-medium text-[#111111]">{acct.label}</div>
                        <div className="mt-0.5 text-xs text-[#8A8A84]">
                          {acct.customerRef} · {acct.asset} · {formatRelativeTime(acct.lastActivityAt)}
                        </div>
                      </td>

                      <td className="px-4 py-4" onClick={(e) => e.stopPropagation()}>
                        <CopyChip
                          value={acct.wAddress}
                          display={formatAddress(acct.wAddress, 8, 6)}
                        />
                      </td>

                      <td className="px-4 py-4 text-right font-mono font-medium tabular-nums text-[#111111]">
                        {formatUsd(acct.totalValueUsdc, 2)}
                      </td>

                      <td className="px-4 py-4 text-right font-mono font-medium tabular-nums text-[#065F46]">
                        +{formatUsd(acct.accruedYieldUsdc, 2)}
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
            className="drawer-surface flex h-full w-full max-w-lg flex-col border-l border-[#E6E5DF] bg-white shadow-2xl focus:outline-none"
          >
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#E6E5DF] px-6 py-5">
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
            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
              {/* Balance Summary */}
              <div className="grid grid-cols-2 gap-4 rounded-xl bg-[#F5F4F0] p-4">
                <div>
                  <p className="text-xs text-[#5C5C58]">Total Balance</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#111111]">
                    {formatUsd(activeAccount.totalValueUsdc, 2)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5C5C58]">Yield Earned</p>
                  <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#065F46]">
                    +{formatUsd(activeAccount.accruedYieldUsdc, 2)}
                  </p>
                </div>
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

              {/* Circuit Breaker Guarantee Note on Withdraw */}
              {drawerTab === 'withdraw' && oracle.circuitBreakerTripped && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5 text-xs leading-relaxed text-[#065F46]">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>
                    <strong className="font-semibold">Withdrawals stay 100% open.</strong> Even
                    while the Safety Shield pauses automatic yield sweeps, customer funds can be
                    withdrawn immediately at any time.
                  </p>
                </div>
              )}

              {/* Deposit / Withdraw Form */}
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

              {/* Recent Activity for this Account */}
              <div className="border-t border-[#F0EFEA] pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8A8A84]">
                  Account Activity
                </h3>

                {accountEvents.length === 0 ? (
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
