import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Plus, ArrowLeftRight } from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import { formatCompactUsd, formatRelativeTime, formatUsd } from '../lib/format';
import type { NavViewId, SettlementEvent } from '../types/treasury';

type ChartHorizon = '7D' | '30D' | 'ALL';

function getFriendlyEventTitle(evt: SettlementEvent): string {
  switch (evt.type) {
    case 'cctp_inbound':
      return evt.title.replace('CCTP Domain 27 Auto-Settlement', 'Bridged USDC from Base');
    case 'sweep':
      return 'Swept idle cash into yield';
    case 'deposit':
      return evt.title.replace('Native Stellar CAP-0084 Payment', 'Received Stellar USDC deposit');
    case 'withdraw':
      return evt.title;
    case 'harvest':
      return 'Earned yield credited';
    case 'spawn':
      return evt.title
        .replace('Zero-Deploy Factory Batch', 'Created virtual deposit accounts')
        .replace('CAP-0084 ', '');
    case 'oracle_trip':
      return 'Safety Shield paused yield sweeps';
    case 'oracle_reset':
      return 'Safety Shield restored to healthy';
    default:
      return evt.title;
  }
}

export function OverviewView() {
  const {
    setActiveView,
    accounts,
    totalTvlUsdc,
    totalDeployedUsdc,
    totalAccruedYieldUsdc,
    blendedApyPct,
    shareIndex,
    oracle,
    yieldHistory,
    events,
    spawnAccounts,
  } = useTreasury();

  const [chartHorizon, setChartHorizon] = useState<ChartHorizon>('30D');

  const visibleChartData = useMemo(() => {
    if (chartHorizon === '7D') return yieldHistory.slice(-5);
    if (chartHorizon === '30D') return yieldHistory.slice(-9);
    return yieldHistory;
  }, [chartHorizon, yieldHistory]);

  const recentEvents = useMemo(() => events.slice(0, 5), [events]);

  const steps: {
    step: string;
    title: string;
    description: string;
    cta: string;
    view: NavViewId;
  }[] = [
    {
      step: '1',
      title: 'Create Free W... Address',
      description: 'Zero contract deploys, $0 gas.',
      cta: 'Manage Accounts',
      view: 'factory',
    },
    {
      step: '2',
      title: 'Receive or Bridge USDC',
      description: 'From Stellar or Base (0 XLM needed).',
      cta: 'Open Bridge',
      view: 'cctp',
    },
    {
      step: '3',
      title: 'Auto-Earn Safely',
      description: 'Sweeps into Blend yield under oracle guard.',
      cta: 'Test Safety Shield',
      view: 'oracle',
    },
  ];

  return (
    <div className="space-y-10">
      {/* Section 1 — Clean Hero Header directly on warm-white canvas */}
      <section className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A8A84]">
            TOTAL TREASURY BALANCE
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-3.5">
            <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight tabular-nums text-[#111111]">
              {formatUsd(totalTvlUsdc, 2)}
            </h1>

            {oracle.circuitBreakerTripped ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1 text-xs font-medium text-[#B91C1C]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B91C1C]" aria-hidden="true" />
                Shield Tripped
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-xs font-medium tabular-nums text-[#065F46]">
                +{blendedApyPct.toFixed(2)}% APY
              </span>
            )}
          </div>

          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">
            Create unlimited free Stellar deposit addresses (
            <code className="rounded bg-[#ECEBE5] px-1.5 py-0.5 font-mono text-[13px] text-[#111111]">
              W...
            </code>
            ) backed by one vault. Idle cash earns yield automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => spawnAccounts(1, 'Virtual Deposit Account')}
            className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Virtual Account
          </button>

          <button
            type="button"
            onClick={() => setActiveView('cctp')}
            className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
          >
            <ArrowLeftRight className="h-4 w-4 text-[#5C5C58]" aria-hidden="true" />
            Bridge USDC
          </button>
        </div>
      </section>

      {/* Section 2 — Clean 3-Column Metric Bar */}
      <section
        aria-label="Treasury summary metrics"
        className="grid grid-cols-1 divide-y divide-[#E6E5DF] rounded-xl border border-[#E6E5DF] bg-white md:grid-cols-3 md:divide-x md:divide-y-0"
      >
        <div className="p-6">
          <p className="text-xs font-medium text-[#5C5C58]">Earning Yield</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {formatUsd(totalDeployedUsdc, 2)}
          </p>
          <p className="mt-1.5 text-xs font-medium tabular-nums text-[#065F46]">
            +{formatUsd(totalAccruedYieldUsdc, 2)} earned so far
          </p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#5C5C58]">Virtual Deposit Accounts</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {accounts.length} active
          </p>
          <p className="mt-1.5 text-xs text-[#5C5C58]">$0.00 gas to create</p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#5C5C58]">Safety Shield</p>
          <p
            className={`mt-2 text-2xl font-semibold tracking-tight ${
              oracle.circuitBreakerTripped ? 'text-[#B91C1C]' : 'text-[#065F46]'
            }`}
          >
            {oracle.circuitBreakerTripped ? 'Paused (Protected)' : 'Healthy'}
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-[#5C5C58]">
            Withdrawals always open · {oracle.currentDeviationBps} bps spread
          </p>
        </div>
      </section>

      {/* Section 3 — Plain-English 3-Step Visual Flow */}
      <section aria-labelledby="how-muxsweep-works">
        <h2
          id="how-muxsweep-works"
          className="mb-3.5 text-sm font-semibold tracking-tight text-[#111111]"
        >
          How MuxSweep Works
        </h2>

        <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr]">
          {steps.map((item, idx) => (
            <div key={item.step} className="contents">
              <button
                type="button"
                onClick={() => setActiveView(item.view)}
                className="pressable group flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-5 text-left transition-colors hover:border-[#C8C7BF] cursor-pointer"
              >
                <div>
                  <h3 className="text-[15px] font-semibold text-[#111111]">
                    {item.step}. {item.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
                    {item.description}
                  </p>
                </div>

                <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-[#111111] group-hover:text-[#1D4ED8]">
                  {item.cta}
                  <ArrowRight
                    className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </span>
              </button>

              {idx < steps.length - 1 && (
                <div
                  aria-hidden="true"
                  className="hidden items-center justify-center px-1 text-[#8A8A84] md:flex"
                >
                  <ArrowRight className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Section 4 — Clean 2-Column Split: Chart + Recent Activity */}
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Balance & Yield Over Time */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#111111]">
                Balance &amp; Yield Over Time
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Combined omnibus balance across all virtual accounts
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] p-1">
              {(['7D', '30D', 'ALL'] as const).map((horizon) => {
                const active = chartHorizon === horizon;
                return (
                  <button
                    key={horizon}
                    type="button"
                    onClick={() => setChartHorizon(horizon)}
                    className={`rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-white font-semibold text-[#111111] shadow-xs'
                        : 'font-medium text-[#8A8A84] hover:text-[#111111]'
                    }`}
                  >
                    {horizon}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={visibleChartData}
                margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="muxsweepEmeraldWash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0F766E" stopOpacity={0.16} />
                    <stop offset="100%" stopColor="#0F766E" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="#EFECE6"
                  strokeDasharray="0"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#8A8A84', fontSize: 11 }}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#8A8A84', fontSize: 11 }}
                  tickFormatter={(value: number) => formatCompactUsd(value)}
                  width={68}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E6E5DF',
                    borderRadius: '10px',
                    boxShadow: '0 8px 24px -8px rgba(17, 17, 17, 0.12)',
                    fontSize: '12px',
                    color: '#111111',
                  }}
                  labelStyle={{ color: '#5C5C58', fontWeight: 600, marginBottom: '4px' }}
                  formatter={(value: number | string, name: string) => [
                    formatUsd(Number(value), 2),
                    name === 'tvlUsdc' ? 'Treasury Balance' : 'Yield Earned',
                  ]}
                />
                <Area
                  type="monotone"
                  dataKey="tvlUsdc"
                  stroke="#111111"
                  strokeWidth={2}
                  fill="url(#muxsweepEmeraldWash)"
                  isAnimationActive={false}
                  activeDot={{ r: 4, fill: '#111111', stroke: '#FFFFFF', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EFEA] pt-3.5 text-xs text-[#8A8A84]">
            <span>Share index: {shareIndex.toFixed(6)}</span>
            <button
              type="button"
              onClick={() => setActiveView('yield')}
              className="font-medium text-[#111111] hover:text-[#1D4ED8] cursor-pointer"
            >
              Inspect yield sleeves →
            </button>
          </div>
        </div>

        {/* Right: Recent Activity */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-6 lg:col-span-5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#111111]">Recent Activity</h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              Latest deposits, bridges, sweeps, and shield checks
            </p>

            <ul className="mt-4 divide-y divide-[#F0EFEA]">
              {recentEvents.map((evt) => {
                const isCredit =
                  evt.type === 'deposit' ||
                  evt.type === 'cctp_inbound' ||
                  evt.type === 'harvest';
                const isBlocked = evt.status === 'blocked';

                return (
                  <li
                    key={evt.id}
                    className="flex items-start justify-between gap-4 py-3.5 first:pt-1"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[#111111]">
                        {getFriendlyEventTitle(evt)}
                      </p>
                      <p className="mt-0.5 text-xs text-[#8A8A84]">
                        {formatRelativeTime(evt.timestamp)}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      {typeof evt.amountUsdc === 'number' ? (
                        <span
                          className={`font-mono text-sm font-medium tabular-nums ${
                            isBlocked
                              ? 'text-[#B91C1C]'
                              : isCredit
                                ? 'text-[#065F46]'
                                : 'text-[#111111]'
                          }`}
                        >
                          {evt.type === 'withdraw' ? '−' : isCredit ? '+' : ''}
                          {formatUsd(evt.amountUsdc, 2)}
                        </span>
                      ) : (
                        <span
                          className={`text-xs font-medium ${
                            isBlocked ? 'text-[#B91C1C]' : 'text-[#5C5C58]'
                          }`}
                        >
                          {isBlocked ? 'Blocked' : 'Completed'}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-4 border-t border-[#F0EFEA] pt-3.5">
            <button
              type="button"
              onClick={() => setActiveView('inspector')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#111111] hover:text-[#1D4ED8] cursor-pointer"
            >
              View Live Testnet Proofs
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
