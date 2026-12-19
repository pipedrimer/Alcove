import { useMemo, useState } from 'react';
import {
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTreasury } from '../store/treasuryStore';
import { HoverHint } from '../components/ui/Primitives';
import { formatNumber, formatUsd } from '../lib/format';
import type { AssetSymbol } from '../types/treasury';

const SLEEVE_LABELS: Record<AssetSymbol, { title: string; subtitle: string; shortLabel: string }> = {
  USDC: {
    title: 'USDC Blend v2.1',
    subtitle: 'Institutional lending pool with backstop insurance',
    shortLabel: 'USDC',
  },
  YLDS: {
    title: 'YLDS Treasury',
    subtitle: 'Tokenized short-term U.S. Treasury bills',
    shortLabel: 'YLDS',
  },
  USDT0: {
    title: 'USDT0',
    subtitle: 'Omnichain dollar liquidity reserve',
    shortLabel: 'USDT0',
  },
  MGUSD: {
    title: 'MGUSD',
    subtitle: 'Overcollateralized settlement reserve',
    shortLabel: 'MGUSD',
  },
};

interface AllocationChartDatum {
  symbol: string;
  name: string;
  deployedK: number;
  bufferK: number;
  apyPct: number;
}

interface AllocationTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    dataKey?: string;
  }>;
}

function AllocationChartTooltip({ active, label, payload }: AllocationTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-lg border border-[#E6E5DF] bg-white px-3.5 py-2.5 shadow-sm">
      <div className="mb-1.5 font-mono text-[11px] font-medium text-[#8A8A84]">{label} Sleeve</div>
      <div className="space-y-1">
        {payload.map((entry) => {
          const isApy = entry.dataKey === 'apyPct';
          const formatted =
            typeof entry.value === 'number'
              ? isApy
                ? `${entry.value.toFixed(2)}%`
                : `$${entry.value.toFixed(1)}K`
              : '—';

          return (
            <div key={entry.dataKey} className="flex items-center justify-between gap-5 text-xs">
              <span className="flex items-center gap-2 text-[#5C5C58]">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color }}
                />
                {entry.name}
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  isApy ? 'text-[#065F46]' : 'text-[#111111]'
                }`}
              >
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function YieldEngineView() {
  const {
    accounts,
    yieldSleeves,
    shareIndex,
    blendedApyPct,
    autoSweepThresholdUsdc,
    setAutoSweepThresholdUsdc,
    targetYieldAllocationPct,
    setTargetYieldAllocationPct,
    triggerOmnibusSweep,
    harvestYield,
    totalTvlUsdc,
    totalDeployedUsdc,
    totalBufferUsdc,
    totalAccruedYieldUsdc,
    oracle,
    protocolConfig,
    setActiveView,
  } = useTreasury();

  const [lastHarvested, setLastHarvested] = useState<number | null>(null);
  const [selectedMuxId, setSelectedMuxId] = useState<string>(() => accounts[0]?.muxId ?? '');

  const isTripped = oracle.circuitBreakerTripped;
  const totalManagedUsdc = totalDeployedUsdc + totalBufferUsdc;
  const targetBufferPct = 100 - targetYieldAllocationPct;

  const projectedDeployedUsdc = totalManagedUsdc * (targetYieldAllocationPct / 100);
  const projectedAnnualYield = projectedDeployedUsdc * (blendedApyPct / 100);
  const projectedDailyYield = projectedAnnualYield / 365;

  const allocationChartData = useMemo<AllocationChartDatum[]>(
    () =>
      yieldSleeves.map((sleeve) => ({
        symbol: SLEEVE_LABELS[sleeve.symbol].shortLabel,
        name: SLEEVE_LABELS[sleeve.symbol].title,
        deployedK: Number((sleeve.deployedUsdc / 1_000).toFixed(2)),
        bufferK: Number((sleeve.liquidityBufferUsdc / 1_000).toFixed(2)),
        apyPct: Number((sleeve.apyBps / 100).toFixed(2)),
      })),
    [yieldSleeves]
  );

  const totalShares = useMemo(
    () => accounts.reduce((sum, acct) => sum + acct.shares, 0),
    [accounts]
  );

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.muxId === selectedMuxId) ?? accounts[0] ?? null,
    [accounts, selectedMuxId]
  );

  const computedAccountValue = useMemo(() => {
    if (!selectedAccount || totalShares <= 0 || selectedAccount.shares <= 0) return 0;
    return (selectedAccount.shares * totalTvlUsdc) / totalShares;
  }, [selectedAccount, totalShares, totalTvlUsdc]);

  const handleHarvest = () => {
    const amount = harvestYield();
    if (amount > 0) {
      setLastHarvested(amount);
    }
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Header */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <h1 className="font-editorial text-4xl leading-[1.1] tracking-tight text-[#111111]">
            Yield &amp; Asset Sleeves
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#5C5C58]">
            Idle balances automatically sweep into Blend v2.1 &amp; tokenized treasury pools while
            keeping a liquid buffer for instant exits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <HoverHint
            title="Harvest Yield"
            hint="Compounds earned pool interest into the vault and bumps the global share index in a single O(1) transaction."
            position="bottom"
            align="right"
          >
            <button
              type="button"
              disabled={isTripped}
              onClick={handleHarvest}
              className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <Sparkles className="h-4 w-4 text-[#065F46]" aria-hidden="true" />
              Harvest Yield
            </button>
          </HoverHint>

          <HoverHint
            title="Sweep Idle Cash"
            hint={
              isTripped
                ? 'Sweeps are paused while the Safety Shield circuit breaker is active. Restore feeds to resume.'
                : 'Moves excess cash above your instant-exit buffer into active Blend v2.1 and Treasury yield pools in one atomic Soroban call.'
            }
            position="bottom"
            align="right"
          >
            <button
              type="button"
              disabled={isTripped}
              onClick={() => triggerOmnibusSweep()}
              className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Sweep Idle Cash
            </button>
          </HoverHint>
        </div>
      </div>

      {/* Conditional Safety Shield Pause Notice */}
      {isTripped && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-[#B91C1C]">
                Sweeps paused by Safety Shield
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#5C5C58]">
                A price feed anomaly ({oracle.currentDeviationBps} bps) halted new yield sweeps.
                Your {formatUsd(totalBufferUsdc, 0)} liquid buffer remains open for instant
                customer withdrawals.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveView('oracle')}
            className="pressable inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-[#FECACA] bg-white px-3.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
          >
            Open Safety Shield
          </button>
        </div>
      )}

      {/* 3-Column Summary Bar */}
      <div className="grid grid-cols-1 divide-y divide-[#E6E5DF] rounded-xl border border-[#E6E5DF] bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-6">
          <div className="text-xs font-medium text-[#8A8A84]">Blended APY</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-[#065F46]">
            {blendedApyPct.toFixed(2)}%
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono text-xs text-[#5C5C58] tabular-nums">
            <HoverHint
              title="Global Share Index"
              hint="Tracks how much USDC one vault share is worth. When yield is harvested, this single number rises so every virtual account earns automatically."
              position="bottom"
              align="left"
            >
              <span className="cursor-help border-b border-dotted border-[#CFCFC8]">
                Share Index {shareIndex.toFixed(6)}
              </span>
            </HoverHint>
            {lastHarvested !== null && (
              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#065F46]">
                +{formatUsd(lastHarvested)}
              </span>
            )}
          </div>
        </div>

        <div className="p-6">
          <div className="text-xs font-medium text-[#8A8A84]">Earning in Yield</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {formatUsd(totalDeployedUsdc)}
          </div>
          <div className="mt-1.5 font-mono text-xs font-medium text-[#065F46] tabular-nums">
            +{formatUsd(totalAccruedYieldUsdc)} earned
          </div>
        </div>

        <div className="p-6">
          <div className="text-xs font-medium text-[#8A8A84]">Instant-Exit Buffer</div>
          <div className="mt-2 font-mono text-3xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {formatUsd(totalBufferUsdc)}
          </div>
          <div className="mt-1.5 text-xs text-[#5C5C58]">Always liquid</div>
        </div>
      </div>

      {/* 2-Column Main Layout */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left (7 cols): Active Yield Sleeves */}
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-5 border-b border-[#F0EFEA]">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">Active Yield Sleeves</h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Automated allocation across {yieldSleeves.length} verified Stellar liquidity pools
              </p>
            </div>
            <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
              {formatUsd(totalManagedUsdc, 0)} total
            </span>
          </div>

          {/* Allocation vs. APY ComposedChart */}
          <div className="pt-5 pb-4 border-b border-[#F0EFEA]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#5C5C58]">
                Allocation vs. APY by Sleeve
              </span>
              <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-[#5C5C58]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-[#111111]" />
                  Deployed
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-[2px] bg-[#E2E1DB]" />
                  Buffer
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#065F46]" />
                  APY %
                </span>
              </div>
            </div>

            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={allocationChartData}
                  margin={{ top: 8, right: 6, left: -6, bottom: 0 }}
                >
                  <CartesianGrid stroke="#EFECE6" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="symbol"
                    tick={{ fill: '#5C5C58', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: '#EFECE6' }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="capital"
                    tickFormatter={(v) => `$${Math.round(Number(v))}K`}
                    tick={{ fill: '#8A8A84', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    width={54}
                  />
                  <YAxis
                    yAxisId="apy"
                    orientation="right"
                    domain={[0, 10]}
                    tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                    tick={{ fill: '#065F46', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                    width={38}
                  />
                  <Tooltip
                    content={<AllocationChartTooltip />}
                    cursor={{ fill: '#F7F6F3' }}
                  />
                  <Bar
                    yAxisId="capital"
                    dataKey="deployedK"
                    name="Deployed Capital"
                    stackId="capital"
                    fill="#111111"
                    barSize={32}
                    isAnimationActive={false}
                  />
                  <Bar
                    yAxisId="capital"
                    dataKey="bufferK"
                    name="Liquid Buffer"
                    stackId="capital"
                    fill="#E2E1DB"
                    radius={[4, 4, 0, 0]}
                    barSize={32}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="apy"
                    type="monotone"
                    dataKey="apyPct"
                    name="Pool APY"
                    stroke="#065F46"
                    strokeWidth={2}
                    dot={{ r: 3.5, fill: '#065F46', strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="divide-y divide-[#F0EFEA]">
            {yieldSleeves.map((sleeve) => {
              const meta = SLEEVE_LABELS[sleeve.symbol];
              const apyPct = (sleeve.apyBps / 100).toFixed(2);
              const explorerHref = `${protocolConfig.stellarExpertBase}/contract/${sleeve.contractId}`;
              const liquidityDepth = (sleeve as { liquidityDepth?: string }).liquidityDepth;

              return (
                <div key={sleeve.id} className="py-5 first:pt-5 last:pb-1">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#111111]">
                          {meta.title}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-xs font-medium text-[#065F46] tabular-nums">
                          {apyPct}% APY
                        </span>
                        <span className="inline-flex items-center rounded-full border border-[#E6E5DF] bg-[#F5F4F0] px-2.5 py-0.5 text-[11px] font-medium text-[#5C5C58]">
                          {sleeve.riskTier}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#8A8A84]">{meta.subtitle}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold text-[#111111] tabular-nums">
                        {formatUsd(sleeve.deployedUsdc, 0)}
                      </div>
                      <a
                        href={explorerHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#8A8A84] hover:text-[#111111] transition-colors"
                      >
                        Stellar Expert
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  {/* Clean horizontal allocation bar in ink #111111 */}
                  <div className="mt-3.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#F0EFEA]">
                      <div
                        className="h-full rounded-full bg-[#111111] transition-all duration-300"
                        style={{ width: `${sleeve.allocationPct}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8A8A84] font-mono tabular-nums">
                      <span>
                        {sleeve.allocationPct}% target weight · {sleeve.utilizationPct.toFixed(1)}%
                        utilization
                      </span>
                      <span>
                        {liquidityDepth
                          ? `${liquidityDepth} depth · `
                          : ''}
                        {formatUsd(sleeve.liquidityBufferUsdc, 0)} liquid buffer
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right (5 cols): Auto-Sweep Rules */}
        <section className="flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7 lg:col-span-5">
          <div className="space-y-6">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">Auto-Sweep Rules</h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Tune how much cash stays immediately withdrawable versus deployed for yield.
              </p>
            </div>

            {/* Slider 1: Target Yield Allocation */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <HoverHint
                  title="Target Yield Allocation"
                  hint="Sets what share of your treasury is deployed to earn yield versus kept liquid for instant customer withdrawals."
                  position="top"
                  align="left"
                >
                  <label
                    htmlFor="target-yield-allocation"
                    className="cursor-help border-b border-dotted border-[#CFCFC8] text-sm font-medium text-[#111111]"
                  >
                    Target Yield Allocation
                  </label>
                </HoverHint>
                <span className="font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {targetYieldAllocationPct}%
                </span>
              </div>
              <input
                id="target-yield-allocation"
                type="range"
                min={50}
                max={98}
                step={1}
                value={targetYieldAllocationPct}
                onChange={(e) => setTargetYieldAllocationPct(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#E6E5DF] accent-[#111111]"
              />
              <div className="flex items-center justify-between text-xs text-[#8A8A84]">
                <span>{targetYieldAllocationPct}% in yield pools</span>
                <span>{targetBufferPct}% instant-exit buffer</span>
              </div>
            </div>

            {/* Slider 2: Min Sweep Threshold */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <HoverHint
                  title="Minimum Sweep Threshold"
                  hint="Idle deposits accumulate in the liquid buffer until they cross this dollar amount before triggering an automated yield sweep."
                  position="top"
                  align="left"
                >
                  <label
                    htmlFor="min-sweep-threshold"
                    className="cursor-help border-b border-dotted border-[#CFCFC8] text-sm font-medium text-[#111111]"
                  >
                    Min Sweep Threshold
                  </label>
                </HoverHint>
                <span className="font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {formatUsd(autoSweepThresholdUsdc, 0)}
                </span>
              </div>
              <input
                id="min-sweep-threshold"
                type="range"
                min={5000}
                max={150000}
                step={2500}
                value={autoSweepThresholdUsdc}
                onChange={(e) => setAutoSweepThresholdUsdc(Number(e.target.value))}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#E6E5DF] accent-[#111111]"
              />
              <div className="flex items-center justify-between font-mono text-xs text-[#8A8A84] tabular-nums">
                <span>$5,000</span>
                <span>$150,000</span>
              </div>
            </div>

            {/* Projected Earnings */}
            <div className="rounded-xl bg-[#F5F4F0] p-5">
              <div className="text-xs font-medium text-[#5C5C58]">Projected Earnings</div>
              <div className="mt-3 grid grid-cols-2 gap-4">
                <div>
                  <div className="font-mono text-xl font-semibold text-[#111111] tabular-nums">
                    {formatUsd(projectedDailyYield, 2)}
                  </div>
                  <div className="mt-0.5 text-xs text-[#8A8A84]">per day</div>
                </div>
                <div>
                  <div className="font-mono text-xl font-semibold text-[#065F46] tabular-nums">
                    {formatUsd(projectedAnnualYield, 0)}
                  </div>
                  <div className="mt-0.5 text-xs text-[#8A8A84]">per year</div>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-[#8A8A84]">
                Estimated on {formatUsd(projectedDeployedUsdc, 0)} deployed at{' '}
                {blendedApyPct.toFixed(2)}% blended APY.
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-[#F0EFEA] pt-4 flex items-center justify-between text-xs text-[#8A8A84]">
            <span>Active share index</span>
            <span className="font-mono font-medium text-[#111111] tabular-nums">
              {shareIndex.toFixed(6)}
            </span>
          </div>
        </section>
      </div>

      {/* Full-Width Interactive O(1) Share Math Card */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          {/* Left: Formula + Plain-English Explanation */}
          <div className="space-y-4 lg:col-span-6">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                How your share of yield is calculated
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
                Harvesting updates one global share index, so 10 or 100,000 virtual accounts cost
                the exact same O(1) Soroban gas.
              </p>
            </div>

            <div className="rounded-lg border border-[#E6E5DF] bg-[#F5F4F0] px-4 py-3 font-mono text-xs sm:text-sm text-[#111111] overflow-x-auto">
              account_value = shares × total_managed_assets ÷ total_shares
            </div>
          </div>

          {/* Right: Live Account Picker & Real-Time Calculation */}
          <div className="space-y-4 lg:col-span-6">
            <div>
              <label
                htmlFor="share-math-account-select"
                className="block text-xs font-medium text-[#5C5C58] mb-1.5"
              >
                Inspect live virtual account
              </label>
              <select
                id="share-math-account-select"
                value={selectedAccount?.muxId ?? ''}
                onChange={(e) => setSelectedMuxId(e.target.value)}
                className="w-full rounded-lg border border-[#DCDCD6] bg-white px-3.5 py-2.5 text-sm text-[#111111] focus:border-[#111111] focus:outline-none cursor-pointer"
              >
                {accounts.map((acct) => (
                  <option key={acct.id} value={acct.muxId}>
                    #{acct.muxId} · {acct.label} ({acct.asset})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">shares</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {selectedAccount ? formatNumber(selectedAccount.shares, 2) : '0.00'}
                </div>
              </div>

              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">total_managed_assets</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {formatUsd(totalTvlUsdc, 2)}
                </div>
              </div>

              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">total_shares</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {formatNumber(totalShares, 2)}
                </div>
              </div>

              <HoverHint
                title="Live Pro-Rata Balance"
                hint="Computed live from this account's shares times total vault assets divided by total shares—updating automatically whenever yield is harvested."
                position="top"
                align="right"
                className="w-full"
              >
                <div className="w-full rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-3">
                  <div className="text-[11px] font-medium text-[#065F46]">account_value</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-[#065F46] tabular-nums">
                    {formatUsd(computedAccountValue, 2)}
                  </div>
                </div>
              </HoverHint>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
