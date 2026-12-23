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
  targetWeightPct: number;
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
          const isWeight = entry.dataKey === 'targetWeightPct';
          const formatted =
            typeof entry.value === 'number'
              ? isApy
                ? `${entry.value.toFixed(2)}%`
                : isWeight
                  ? `${entry.value.toFixed(0)}%`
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
    networkMode,
    liveVaultMetrics,
    liveOracleReport,
    liveSubAccountBalancesXlm,
    liveTxPending,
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
  const [testnetMinSweepXlm, setTestnetMinSweepXlm] = useState<number>(10);

  const isTestnetMode = networkMode === 'testnet';
  const isTripped =
    isTestnetMode && liveVaultMetrics
      ? !liveVaultMetrics.oracleHealthy
      : oracle.circuitBreakerTripped;
  const isLiveTestnet = isTestnetMode && Boolean(liveVaultMetrics);
  const totalManagedUsdc = totalDeployedUsdc + totalBufferUsdc;
  const targetBufferPct = 100 - targetYieldAllocationPct;

  const projectedDeployedUsdc = totalManagedUsdc * (targetYieldAllocationPct / 100);
  const projectedAnnualYield = projectedDeployedUsdc * (blendedApyPct / 100);
  const projectedDailyYield = projectedAnnualYield / 365;

  const testnetStrategyApyPct = 7.2;
  const projectedDeployedXlm = liveVaultMetrics
    ? liveVaultMetrics.totalManagedXlm * (targetYieldAllocationPct / 100)
    : 0;
  const projectedAnnualYieldXlm = projectedDeployedXlm * (testnetStrategyApyPct / 100);
  const projectedDailyYieldXlm = projectedAnnualYieldXlm / 365;

  const allocationChartData = useMemo<AllocationChartDatum[]>(
    () =>
      yieldSleeves.map((sleeve) => ({
        symbol: SLEEVE_LABELS[sleeve.symbol].shortLabel,
        name: SLEEVE_LABELS[sleeve.symbol].title,
        deployedK: Number((sleeve.deployedUsdc / 1_000).toFixed(2)),
        bufferK: Number((sleeve.liquidityBufferUsdc / 1_000).toFixed(2)),
        targetWeightPct: sleeve.allocationPct,
        apyPct: Number((sleeve.apyBps / 100).toFixed(2)),
      })),
    [yieldSleeves]
  );

  const totalShares = useMemo(
    () => accounts.reduce((sum, acct) => sum + acct.shares, 0),
    [accounts]
  );

  const selectedAccount = useMemo(() => {
    const exact = accounts.find((a) => a.muxId === selectedMuxId);
    if (exact) {
      if (!isTestnetMode && exact.shares === 0) {
        const firstFundedSandbox = accounts.find((a) => a.shares > 0);
        if (firstFundedSandbox) return firstFundedSandbox;
      }
      return exact;
    }
    return isTestnetMode
      ? (accounts[0] ?? null)
      : (accounts.find((a) => a.shares > 0) ?? accounts[0] ?? null);
  }, [accounts, selectedMuxId, isTestnetMode]);

  const computedAccountValue = useMemo(() => {
    if (!selectedAccount || totalShares <= 0 || selectedAccount.shares <= 0) return 0;
    return (selectedAccount.shares * totalTvlUsdc) / totalShares;
  }, [selectedAccount, totalShares, totalTvlUsdc]);

  const liveTotalManagedXlm = liveVaultMetrics?.totalManagedXlm ?? 0;
  const liveTotalShares = liveVaultMetrics ? Number(liveVaultMetrics.totalShares) / 1e7 : 0;
  const liveSharePrice =
    liveVaultMetrics && liveVaultMetrics.sharePrice > 0 ? liveVaultMetrics.sharePrice : 1;
  const liveSelectedBalanceXlm = selectedAccount
    ? (liveSubAccountBalancesXlm[selectedAccount.muxId] ?? 0)
    : 0;
  const liveSelectedShares = liveSelectedBalanceXlm / liveSharePrice;
  const liveComputedAccountValueXlm = useMemo(() => {
    if (!liveVaultMetrics || liveTotalShares <= 0 || liveSelectedShares <= 0) return 0;
    return (liveSelectedShares * liveTotalManagedXlm) / liveTotalShares;
  }, [liveVaultMetrics, liveTotalShares, liveSelectedShares, liveTotalManagedXlm]);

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

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto shrink-0">
          <HoverHint
            title="Harvest Yield"
            hint="Compounds earned pool interest into the vault and bumps the global share index in a single O(1) transaction."
            position="bottom"
            align="right"
            className="w-full sm:w-auto"
          >
            <button
              type="button"
              disabled={isTripped || liveTxPending}
              onClick={handleHarvest}
              className="pressable inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <Sparkles className="h-4 w-4 shrink-0 text-[#065F46]" aria-hidden="true" />
              {liveTxPending ? 'Confirming…' : isLiveTestnet ? 'Harvest Yield (Testnet)' : 'Harvest Yield'}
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
            className="w-full sm:w-auto"
          >
            <button
              type="button"
              disabled={isTripped || liveTxPending}
              onClick={() => triggerOmnibusSweep()}
              className="pressable inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
              {liveTxPending ? 'Confirming…' : isLiveTestnet ? 'Sweep Idle Cash (Testnet)' : 'Sweep Idle Cash'}
            </button>
          </HoverHint>
        </div>
      </div>

      {/* Conditional Safety Shield Pause Notice */}
      {isTripped && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 sm:px-6 sm:py-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-[#B91C1C]">
                Sweeps paused by Safety Shield
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#5C5C58]">
                A price feed anomaly (
                {isLiveTestnet
                  ? (liveOracleReport?.divergenceBps ?? oracle.currentDeviationBps)
                  : oracle.currentDeviationBps}{' '}
                bps) halted new yield sweeps. Your{' '}
                {isLiveTestnet && liveVaultMetrics
                  ? `${formatNumber(liveVaultMetrics.idleXlm, 4)} XLM`
                  : formatUsd(totalBufferUsdc, 0)}{' '}
                liquid buffer remains open for instant customer withdrawals.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveView('oracle')}
            className="pressable inline-flex h-9 w-full sm:w-auto shrink-0 items-center justify-center rounded-lg border border-[#FECACA] bg-white px-3.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
          >
            Open Safety Shield
          </button>
        </div>
      )}

      {/* 3-Column Summary Bar */}
      <div className="grid grid-cols-1 divide-y divide-[#E6E5DF] rounded-xl border border-[#E6E5DF] bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-4 sm:p-6">
          <div className="text-xs font-medium text-[#8A8A84]">
            {isTestnetMode ? 'Live Testnet Strategy APY' : 'Blended APY'}
          </div>
          <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums text-[#065F46]">
            {isTestnetMode ? '7.20%' : `${blendedApyPct.toFixed(2)}%`}
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono text-xs text-[#5C5C58] tabular-nums">
            <HoverHint
              title="Global Share Index"
              hint="Tracks how much asset value one vault share is worth. When yield is harvested, this single number rises so every virtual account earns automatically."
              position="bottom"
              align="left"
            >
              <span className="cursor-help border-b border-dotted border-[#CFCFC8]">
                Share Index{' '}
                {isTestnetMode
                  ? liveVaultMetrics
                    ? liveVaultMetrics.sharePrice.toFixed(6)
                    : 'Syncing…'
                  : shareIndex.toFixed(6)}
              </span>
            </HoverHint>
            {!isTestnetMode && lastHarvested !== null && (
              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-medium text-[#065F46]">
                +{formatUsd(lastHarvested)}
              </span>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-6">
          <div className="text-xs font-medium text-[#8A8A84]">
            {isTestnetMode ? 'Deployed in Yield (On-Chain)' : 'Earning in Yield'}
          </div>
          <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {isTestnetMode
              ? liveVaultMetrics
                ? `${liveVaultMetrics.deployedXlm.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} XLM`
                : 'Syncing…'
              : formatUsd(totalDeployedUsdc)}
          </div>
          <div className="mt-1.5 font-mono text-xs font-medium text-[#065F46] tabular-nums">
            {isTestnetMode
              ? liveVaultMetrics
                ? `+${liveVaultMetrics.totalYieldHarvestedStroops} stroops harvested live`
                : 'Reading live YieldAdapter…'
              : `+${formatUsd(totalAccruedYieldUsdc)} earned`}
          </div>
        </div>

        <div className="p-4 sm:p-6">
          <div className="text-xs font-medium text-[#8A8A84]">
            {isTestnetMode ? 'Instant-Exit Buffer (On-Chain)' : 'Instant-Exit Buffer'}
          </div>
          <div className="mt-2 font-mono text-2xl sm:text-3xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {isTestnetMode
              ? liveVaultMetrics
                ? `${liveVaultMetrics.idleXlm.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} XLM`
                : 'Syncing…'
              : formatUsd(totalBufferUsdc)}
          </div>
          <div className="mt-1.5 text-xs text-[#5C5C58]">
            {isTestnetMode ? 'Live in OmnibusVault · always withdrawable' : 'Always liquid'}
          </div>
        </div>
      </div>

      {/* Live On-Chain YieldAdapter Banner when in Testnet Mode */}
      {isLiveTestnet && liveVaultMetrics && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#059669]" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#065F46]">
                Active Testnet YieldAdapter (Blend v2.1 Compatible · 7.20% APY)
              </span>
            </div>
            <p className="mt-1 font-mono text-xs text-[#065F46]/85 break-all">
              Contract: {protocolConfig.yieldAdapterId} · Target Pool: {protocolConfig.blendTestnetPoolId}
            </p>
          </div>
          <a
            href={`${protocolConfig.stellarExpertBase}/contract/${protocolConfig.yieldAdapterId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex w-full sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-white px-3.5 py-2 text-xs font-medium text-[#065F46] hover:bg-[#F7F6F3]"
          >
            Inspect on Stellar Expert
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      )}

      {/* 2-Column Main Layout */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left (7 cols): Active Yield Sleeves */}
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-5 border-b border-[#F0EFEA]">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                {isTestnetMode
                  ? 'Target Mainnet Multi-Dollar Sleeves (Blueprint Weights)'
                  : 'Active Yield Sleeves'}
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                {isTestnetMode
                  ? 'Target weights across Blend v2.1, YLDS, USDT0 & MGUSD · live Testnet deploys into the single XLM YieldAdapter above'
                  : `Automated allocation across ${yieldSleeves.length} verified Stellar liquidity pools`}
              </p>
            </div>
            {isTestnetMode ? (
              <span className="inline-flex items-center rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#92400E] tabular-nums">
                {liveVaultMetrics
                  ? `${formatNumber(liveVaultMetrics.deployedXlm, 2)} XLM live · 100% weights`
                  : 'Blueprint weights'}
              </span>
            ) : (
              <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
                {formatUsd(totalManagedUsdc, 0)} total
              </span>
            )}
          </div>

          {/* Allocation vs. APY ComposedChart */}
          <div className="pt-5 pb-4 border-b border-[#F0EFEA]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#5C5C58]">
                {isTestnetMode
                  ? 'Target Weight (%) vs. Reference Pool APY'
                  : 'Allocation vs. APY by Sleeve'}
              </span>
              <div className="flex flex-wrap items-center gap-3.5 text-[11px] text-[#5C5C58]">
                {isTestnetMode ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-[2px] bg-[#111111]" />
                    Target Weight %
                  </span>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-[2px] bg-[#111111]" />
                      Deployed
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-[2px] bg-[#E2E1DB]" />
                      Buffer
                    </span>
                  </>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#065F46]" />
                  APY %
                </span>
              </div>
            </div>

            <div className="h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  key={isTestnetMode ? 'testnet-weights' : 'sandbox-usd'}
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
                    domain={isTestnetMode ? [0, 60] : undefined}
                    tickFormatter={(v) =>
                      isTestnetMode ? `${Math.round(Number(v))}%` : `$${Math.round(Number(v))}K`
                    }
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
                  {isTestnetMode && (
                    <Bar
                      yAxisId="capital"
                      dataKey="targetWeightPct"
                      name="Target Weight"
                      fill="#111111"
                      radius={[4, 4, 0, 0]}
                      barSize={32}
                      isAnimationActive={false}
                    />
                  )}
                  {!isTestnetMode && (
                    <Bar
                      yAxisId="capital"
                      dataKey="deployedK"
                      name="Deployed Capital"
                      stackId="capital"
                      fill="#111111"
                      barSize={32}
                      isAnimationActive={false}
                    />
                  )}
                  {!isTestnetMode && (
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
                  )}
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
              const liveWeightXlm = liveVaultMetrics
                ? (liveVaultMetrics.deployedXlm * sleeve.allocationPct) / 100
                : 0;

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
                        {isTestnetMode
                          ? `${sleeve.allocationPct}% target`
                          : formatUsd(sleeve.deployedUsdc, 0)}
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
                        {isTestnetMode
                          ? liveVaultMetrics
                            ? `≈ ${formatNumber(liveWeightXlm, 2)} XLM pro-rata on Testnet`
                            : 'Mainnet sleeve target'
                          : `${liquidityDepth ? `${liquidityDepth} depth · ` : ''}${formatUsd(sleeve.liquidityBufferUsdc, 0)} liquid buffer`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right (5 cols): Auto-Sweep Rules */}
        <section className="flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-5">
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
                  hint={
                    isTestnetMode
                      ? 'Idle Testnet XLM deposits accumulate in the liquid buffer until they cross this XLM threshold before triggering an automated yield sweep.'
                      : 'Idle deposits accumulate in the liquid buffer until they cross this dollar amount before triggering an automated yield sweep.'
                  }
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
                  {isTestnetMode
                    ? `${testnetMinSweepXlm} XLM`
                    : formatUsd(autoSweepThresholdUsdc, 0)}
                </span>
              </div>
              <input
                id="min-sweep-threshold"
                type="range"
                min={isTestnetMode ? 1 : 5000}
                max={isTestnetMode ? 100 : 150000}
                step={isTestnetMode ? 1 : 2500}
                value={isTestnetMode ? testnetMinSweepXlm : autoSweepThresholdUsdc}
                onChange={(e) =>
                  isTestnetMode
                    ? setTestnetMinSweepXlm(Number(e.target.value))
                    : setAutoSweepThresholdUsdc(Number(e.target.value))
                }
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#E6E5DF] accent-[#111111]"
              />
              <div className="flex items-center justify-between font-mono text-xs text-[#8A8A84] tabular-nums">
                <span>{isTestnetMode ? '1 XLM' : '$5,000'}</span>
                <span>{isTestnetMode ? '100 XLM' : '$150,000'}</span>
              </div>
            </div>

            {/* Projected Earnings */}
            <div className="rounded-xl bg-[#F5F4F0] p-4 sm:p-5">
              <div className="text-xs font-medium text-[#5C5C58]">Projected Earnings</div>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                <div>
                  <div className="font-mono text-lg sm:text-xl font-semibold text-[#111111] tabular-nums whitespace-nowrap">
                    {isLiveTestnet && liveVaultMetrics
                      ? `+${formatNumber(projectedDailyYieldXlm, 4)} XLM`
                      : isTestnetMode
                        ? 'Syncing…'
                        : formatUsd(projectedDailyYield, 2)}
                  </div>
                  <div className="mt-0.5 text-xs text-[#8A8A84]">per day</div>
                </div>
                <div>
                  <div className="font-mono text-lg sm:text-xl font-semibold text-[#065F46] tabular-nums whitespace-nowrap">
                    {isLiveTestnet && liveVaultMetrics
                      ? `+${formatNumber(projectedAnnualYieldXlm, 4)} XLM`
                      : isTestnetMode
                        ? 'Syncing…'
                        : formatUsd(projectedAnnualYield, 0)}
                  </div>
                  <div className="mt-0.5 text-xs text-[#8A8A84]">per year</div>
                </div>
              </div>
              <p className="mt-3 text-[11px] text-[#8A8A84]">
                {isLiveTestnet && liveVaultMetrics
                  ? `Estimated on ${formatNumber(projectedDeployedXlm, 4)} XLM deployed at ${testnetStrategyApyPct.toFixed(2)}% APY.`
                  : isTestnetMode
                    ? 'Reading live OmnibusVault balance from Stellar Testnet RPC…'
                    : `Estimated on ${formatUsd(projectedDeployedUsdc, 0)} deployed at ${blendedApyPct.toFixed(2)}% blended APY.`}
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-[#F0EFEA] pt-4 flex items-center justify-between text-xs text-[#8A8A84]">
            <span>Active share index</span>
            <span className="font-mono font-medium text-[#111111] tabular-nums">
              {isLiveTestnet && liveVaultMetrics
                ? liveVaultMetrics.sharePrice.toFixed(6)
                : isTestnetMode
                  ? 'Syncing…'
                  : shareIndex.toFixed(6)}
            </span>
          </div>
        </section>
      </div>

      {/* Full-Width Interactive O(1) Share Math Card */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
          {/* Left: Formula + Plain-English Explanation */}
          <div className="space-y-4 lg:col-span-6 min-w-0">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                How your share of yield is calculated
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
                Harvesting updates one global share index, so 10 or 100,000 virtual accounts cost
                the exact same O(1) Soroban gas.
              </p>
            </div>

            <div className="max-w-full rounded-lg border border-[#E6E5DF] bg-[#F5F4F0] px-4 py-3 font-mono text-xs sm:text-sm text-[#111111] overflow-x-auto">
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
                {accounts.map((acct) => {
                  const liveBalXlm = liveSubAccountBalancesXlm[acct.muxId] ?? 0;
                  return (
                    <option key={acct.id} value={acct.muxId}>
                      {isTestnetMode
                        ? `#${acct.muxId} · ${acct.label} (${formatNumber(liveBalXlm, 4)} XLM)`
                        : `#${acct.muxId} · ${acct.label} (${formatUsd(acct.totalValueUsdc, 2)} USD)`}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">shares</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {isLiveTestnet && liveVaultMetrics
                    ? `${formatNumber(liveSelectedShares, 4)} shares`
                    : isTestnetMode
                      ? 'Syncing…'
                      : selectedAccount
                        ? formatNumber(selectedAccount.shares, 2)
                        : '0.00'}
                </div>
              </div>

              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">total_managed_assets</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {isLiveTestnet && liveVaultMetrics
                    ? `${formatNumber(liveTotalManagedXlm, 4)} XLM`
                    : isTestnetMode
                      ? 'Syncing…'
                      : formatUsd(totalTvlUsdc, 2)}
                </div>
              </div>

              <div className="rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#8A8A84]">total_shares</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#111111] tabular-nums">
                  {isLiveTestnet && liveVaultMetrics
                    ? `${formatNumber(liveTotalShares, 4)} shares`
                    : isTestnetMode
                      ? 'Syncing…'
                      : formatNumber(totalShares, 2)}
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
                    {isLiveTestnet && liveVaultMetrics
                      ? `${formatNumber(liveComputedAccountValueXlm, 4)} XLM`
                      : isTestnetMode
                        ? 'Syncing…'
                        : formatUsd(computedAccountValue, 2)}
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
