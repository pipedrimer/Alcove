import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import { formatUsd } from '../lib/format';
import type { AssetSymbol } from '../types/treasury';

const SLEEVE_LABELS: Record<AssetSymbol, { title: string; subtitle: string }> = {
  USDC: {
    title: 'USDC Blend v2.1',
    subtitle: 'Institutional lending pool with backstop insurance',
  },
  YLDS: {
    title: 'YLDS Treasury',
    subtitle: 'Tokenized short-term U.S. Treasury bills',
  },
  USDT0: {
    title: 'USDT0',
    subtitle: 'Omnichain dollar liquidity reserve',
  },
  MGUSD: {
    title: 'MGUSD',
    subtitle: 'Overcollateralized settlement reserve',
  },
};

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
    totalDeployedUsdc,
    totalBufferUsdc,
    totalAccruedYieldUsdc,
    oracle,
    protocolConfig,
    setActiveView,
  } = useTreasury();

  const [lastHarvested, setLastHarvested] = useState<number | null>(null);

  const isTripped = oracle.circuitBreakerTripped;
  const totalManagedUsdc = totalDeployedUsdc + totalBufferUsdc;
  const targetBufferPct = 100 - targetYieldAllocationPct;

  const projectedDeployedUsdc = totalManagedUsdc * (targetYieldAllocationPct / 100);
  const projectedAnnualYield = projectedDeployedUsdc * (blendedApyPct / 100);
  const projectedDailyYield = projectedAnnualYield / 365;

  const fundedAccountCount = useMemo(
    () => accounts.filter((a) => a.principalUsdc > 0).length,
    [accounts]
  );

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
          <button
            type="button"
            disabled={isTripped}
            onClick={handleHarvest}
            className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            <Sparkles className="h-4 w-4 text-[#065F46]" aria-hidden="true" />
            Harvest Yield
          </button>

          <button
            type="button"
            disabled={isTripped}
            onClick={() => triggerOmnibusSweep()}
            title={
              isTripped
                ? 'Sweeps paused while Safety Shield circuit breaker is active'
                : 'Sweep idle buffer into active yield sleeves'
            }
            className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Sweep Idle Cash
          </button>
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
            <span>Share Index {shareIndex.toFixed(6)}</span>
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

          <div className="divide-y divide-[#F0EFEA]">
            {yieldSleeves.map((sleeve) => {
              const meta = SLEEVE_LABELS[sleeve.symbol];
              const apyPct = (sleeve.apyBps / 100).toFixed(2);
              const explorerHref = `${protocolConfig.stellarExpertBase}/contract/${sleeve.contractId}`;

              return (
                <div key={sleeve.id} className="py-5 first:pt-5 last:pb-1">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold text-[#111111]">
                          {meta.title}
                        </span>
                        <span className="inline-flex items-center rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-xs font-medium text-[#065F46] tabular-nums">
                          {apyPct}% APY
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
                    <div className="mt-2 flex items-center justify-between text-[11px] text-[#8A8A84] font-mono tabular-nums">
                      <span>{sleeve.allocationPct}% target weight</span>
                      <span>{formatUsd(sleeve.liquidityBufferUsdc, 0)} liquid buffer</span>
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
                <label
                  htmlFor="target-yield-allocation"
                  className="text-sm font-medium text-[#111111]"
                >
                  Target Yield Allocation
                </label>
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
                <label
                  htmlFor="min-sweep-threshold"
                  className="text-sm font-medium text-[#111111]"
                >
                  Min Sweep Threshold
                </label>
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

          {/* Collapsible O(1) Share Accounting Explainer */}
          <details className="group mt-6 border-t border-[#F0EFEA] pt-4">
            <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-medium text-[#5C5C58] hover:text-[#111111] [&::-webkit-details-marker]:hidden">
              <span>How O(1) share accounting distributes yield</span>
              <ChevronDown
                className="h-4 w-4 text-[#8A8A84] transition-transform duration-200 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#5C5C58]">
              <p>
                Instead of paying gas to update every customer balance on every harvest, the vault
                increments one global <code className="font-mono text-[#111111]">share_index</code>{' '}
                (currently{' '}
                <span className="font-mono font-medium text-[#111111]">
                  {shareIndex.toFixed(6)}
                </span>
                ). All {fundedAccountCount} funded virtual accounts earn their exact pro-rata share
                in a single ledger write.
              </p>
              <div className="rounded-lg bg-[#F5F4F0] px-3 py-2 font-mono text-[11px] text-[#111111]">
                account_balance = shares[mux_id] × share_index
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
