import { useMemo } from 'react';
import {
  Activity,
  Ban,
  CheckCircle2,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTreasury } from '../store/treasuryStore';
import { HoverHint } from '../components/ui/Primitives';
import { formatNumber, formatRelativeTime } from '../lib/format';
import type { OracleFeed, SettlementEvent } from '../types/treasury';

const FEED_LABELS: Record<string, string> = {
  'feed-reflector': 'Reflector External',
  'feed-reflector-dex': 'Reflector Stellar DEX',
  'feed-pyth': 'Pyth Consensus',
};

const MAX_STALENESS_SECS = 300;

interface LightTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    name?: string;
    value?: number;
    color?: string;
    dataKey?: string;
  }>;
}

function PriceChartTooltip({ active, label, payload }: LightTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-lg border border-[#E6E5DF] bg-white px-3.5 py-2.5 shadow-sm">
      <div className="mb-1.5 font-mono text-[11px] font-medium text-[#8A8A84]">{label} UTC</div>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.dataKey} className="flex items-center justify-between gap-5 text-xs">
            <span className="flex items-center gap-2 text-[#5C5C58]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-mono font-semibold text-[#111111] tabular-nums">
              ${typeof entry.value === 'number' ? entry.value.toFixed(4) : '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OracleDefenseView() {
  const {
    oracle,
    simulateYieldBloxAttack,
    resetOracleCircuitBreaker,
    setMaxDeviationBps,
    triggerOmnibusSweep,
    withdrawFromAccount,
    accounts,
    events,
    protocolConfig,
  } = useTreasury();

  const isTripped = oracle.circuitBreakerTripped;
  const isSpreadOverLimit = oracle.currentDeviationBps > oracle.maxDeviationBps;

  const shieldEvents = useMemo(
    () =>
      events
        .filter(
          (evt) =>
            evt.type === 'oracle_trip' ||
            evt.type === 'oracle_reset' ||
            evt.type === 'sweep'
        )
        .slice(0, 8),
    [events]
  );

  const getEventBadge = (evt: SettlementEvent): { label: string; className: string } => {
    if (evt.type === 'oracle_reset') {
      return {
        label: 'Reset',
        className: 'bg-[#ECFDF5] text-[#065F46]',
      };
    }
    if (evt.type === 'oracle_trip') {
      const isBlockedSweep = evt.title.toLowerCase().includes('blocked') || evt.title.toLowerCase().includes('sweep');
      if (isBlockedSweep) {
        return {
          label: 'Blocked',
          className: 'bg-[#FFFBEB] text-[#92400E]',
        };
      }
      return {
        label: 'Tripped',
        className: 'bg-[#FEF2F2] text-[#B91C1C]',
      };
    }
    if (evt.status === 'blocked') {
      return {
        label: 'Blocked',
        className: 'bg-[#FFFBEB] text-[#92400E]',
      };
    }
    return {
      label: 'Healthy',
      className: 'bg-[#F5F4F0] text-[#5C5C58]',
    };
  };

  const primaryFundedAccount = useMemo(
    () =>
      [...accounts]
        .filter((a) => a.totalValueUsdc >= 1_000)
        .sort((a, b) => b.totalValueUsdc - a.totalValueUsdc)[0] ?? null,
    [accounts]
  );

  const pegUpper = Number((1 + oracle.maxDeviationBps / 10_000).toFixed(4));
  const pegLower = Number((1 - oracle.maxDeviationBps / 10_000).toFixed(4));

  const yDomain = useMemo<[number, number]>(() => {
    const prices = oracle.telemetry.flatMap((pt) => [pt.reflector, pt.redstone, pt.pyth]);
    const maxPrice = Math.max(...prices, pegUpper);
    const minPrice = Math.min(...prices, pegLower);
    if (isTripped || maxPrice > 1.03) {
      return [0.98, Number((maxPrice + 0.025).toFixed(3))];
    }
    const pad = Math.max(0.004, (maxPrice - minPrice) * 0.25);
    return [Number((minPrice - pad).toFixed(4)), Number((maxPrice + pad).toFixed(4))];
  }, [isTripped, oracle.telemetry, pegLower, pegUpper]);

  const maxFeedDeviationBps = useMemo(
    () => Math.max(...oracle.feeds.map((f) => f.deviationBps), 0),
    [oracle.feeds]
  );

  const maxStalenessSec = useMemo(
    () => Math.max(...oracle.feeds.map((f) => f.stalenessSec), 0),
    [oracle.feeds]
  );

  const pegRulePassing = !isTripped && maxFeedDeviationBps <= oracle.maxDeviationBps;
  const spreadRulePassing = !isTripped && !isSpreadOverLimit;
  const freshnessRulePassing = !isTripped && maxStalenessSec <= MAX_STALENESS_SECS;

  const handleTestWithdrawal = () => {
    if (!primaryFundedAccount) return;
    withdrawFromAccount(primaryFundedAccount.muxId, 1_000);
  };

  return (
    <div className="space-y-8 pb-10">
      {/* Header */}
      <div className="max-w-3xl">
        <h1 className="font-editorial text-4xl leading-[1.1] tracking-tight text-[#111111]">
          Safety Shield
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#5C5C58]">
          Protects your treasury against oracle manipulation (like the Feb 2026 $10.8M YieldBlox
          exploit). If price feeds disagree, new sweeps pause automatically—while customer
          withdrawals stay 100% open.
        </p>
      </div>

      {/* Hero Interactive Test Strip */}
      <section
        className={`rounded-xl border p-6 sm:p-7 transition-colors duration-200 ${
          isTripped
            ? 'border-[#FECACA] border-l-4 border-l-[#DC2626] bg-[#FEF2F2]'
            : 'border-[#E6E5DF] border-l-4 border-l-[#065F46] bg-white'
        }`}
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4 max-w-2xl">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                isTripped ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#065F46]'
              }`}
            >
              {isTripped ? (
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2
                  className={`text-lg font-semibold tracking-tight ${
                    isTripped ? 'text-[#B91C1C]' : 'text-[#111111]'
                  }`}
                >
                  {isTripped
                    ? 'Price Anomaly Detected — Sweeps Halted (Withdrawals Open)'
                    : 'All Price Feeds Agree — Sweeps Active'}
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums ${
                    isTripped
                      ? 'bg-white text-[#B91C1C] border border-[#FECACA]'
                      : 'bg-[#ECFDF5] text-[#065F46]'
                  }`}
                >
                  {formatNumber(oracle.currentDeviationBps)} bps spread
                </span>
              </div>

              <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
                {isTripped
                  ? 'Reflector External spiked to $1.1840 (+1,840 bps) while secondary feeds held steady at $1.0000. Outbound yield sweeps are frozen, and customer exits remain completely unblocked.'
                  : `All three independent feeds sit within ${oracle.currentDeviationBps} bps of each other (safety limit: ${oracle.maxDeviationBps} bps). Test the circuit breaker below.`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {!isTripped ? (
              <HoverHint
                title="Simulate Oracle Attack"
                hint="Injects a +1,840 bps price spike on Reflector (like the Feb 2026 YieldBlox exploit) to test the SEP-40 circuit breaker live."
                position="bottom"
                align="right"
              >
                <button
                  type="button"
                  onClick={simulateYieldBloxAttack}
                  className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#DC2626] px-4 text-sm font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  Simulate Oracle Attack
                </button>
              </HoverHint>
            ) : (
              <>
                <HoverHint
                  title="Verify Sweeps Are Blocked"
                  hint="Attempts an outbound yield sweep while the breaker is tripped so you can confirm OracleGuard rejects it."
                  position="bottom"
                  align="right"
                >
                  <button
                    type="button"
                    onClick={() => triggerOmnibusSweep()}
                    className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                  >
                    <Ban className="h-4 w-4 text-[#92400E]" aria-hidden="true" />
                    Try a Sweep
                  </button>
                </HoverHint>
                <HoverHint
                  title="Verify Customer Exits Stay Open"
                  hint="Withdraws $1,000 from a funded sub-account during an active anomaly to prove customer redemptions are never frozen."
                  position="bottom"
                  align="right"
                >
                  <button
                    type="button"
                    onClick={handleTestWithdrawal}
                    disabled={!primaryFundedAccount}
                    className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <Unlock className="h-4 w-4 text-[#065F46]" aria-hidden="true" />
                    Test Withdrawal ($1K)
                  </button>
                </HoverHint>
                <HoverHint
                  title="Restore Normal Feeds"
                  hint="Brings Reflector back into consensus with secondary feeds and re-enables automated yield sweeps."
                  position="bottom"
                  align="right"
                >
                  <button
                    type="button"
                    onClick={resetOracleCircuitBreaker}
                    className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Restore Normal Feeds
                  </button>
                </HoverHint>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 2-Column Main Layout */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left (7 cols): Live Price Feed Comparison */}
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#111111]">
                Live Price Feed Comparison
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                USDC / USD consensus across primary and secondary Stellar SEP-40 oracles
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-[#5C5C58]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: isTripped ? '#DC2626' : '#111111' }}
                />
                Primary (Reflector)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#1D4ED8]" />
                Secondary (DEX / Pyth)
              </span>
            </div>
          </div>

          <div className="mt-6 h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={oracle.telemetry}
                margin={{ top: 10, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid stroke="#EFECE6" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fill: '#8A8A84', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: '#EFECE6' }}
                  tickLine={false}
                />
                <YAxis
                  domain={yDomain}
                  tickFormatter={(v) => `$${Number(v).toFixed(3)}`}
                  tick={{ fill: '#8A8A84', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  width={58}
                />
                <ReferenceLine
                  y={1.0}
                  stroke="#DCDCD6"
                  strokeDasharray="4 4"
                />
                <Tooltip content={<PriceChartTooltip />} />
                <Line
                  type="monotone"
                  dataKey="reflector"
                  name="Reflector External"
                  stroke={isTripped ? '#DC2626' : '#111111'}
                  strokeWidth={2.25}
                  isAnimationActive={false}
                  dot={{ r: 3, fill: isTripped ? '#DC2626' : '#111111', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                />
                <Line
                  type="monotone"
                  dataKey="redstone"
                  name="Reflector Stellar DEX"
                  stroke="#1D4ED8"
                  strokeWidth={2}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
                <Line
                  type="monotone"
                  dataKey="pyth"
                  name="Pyth Consensus"
                  stroke="#065F46"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Clean 3-row Oracle Feeds Table */}
          <div className="mt-6 border-t border-[#F0EFEA] pt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#F0EFEA] text-xs font-medium text-[#8A8A84]">
                  <th className="pb-2.5 pr-4 font-medium">Oracle Feed</th>
                  <th className="pb-2.5 px-3 text-right font-medium">Quote</th>
                  <th className="pb-2.5 px-3 text-right font-medium">Spread</th>
                  <th className="pb-2.5 px-3 font-medium">
                    <HoverHint
                      title="Consensus Weight"
                      hint="Each independent oracle's share in the weighted median price check—no single feed can force a sweep alone."
                      position="bottom"
                      align="center"
                    >
                      <span className="cursor-help border-b border-dotted border-[#CFCFC8]">
                        Weight
                      </span>
                    </HoverHint>
                  </th>
                  <th className="pb-2.5 px-3 text-right font-medium">Updated</th>
                  <th className="pb-2.5 pl-3 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0EFEA]">
                {oracle.feeds.map((feed: OracleFeed) => {
                  const feedTripped = feed.status === 'tripped';
                  const displayName = FEED_LABELS[feed.id] ?? feed.provider;

                  return (
                    <tr key={feed.id}>
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[#111111]">{displayName}</span>
                          <a
                            href={`${protocolConfig.stellarExpertBase}/contract/${feed.contractAddress}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Inspect ${displayName} contract on Stellar Expert`}
                            className="text-[#8A8A84] hover:text-[#111111] transition-colors"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </td>
                      <td
                        className={`py-3.5 px-3 text-right font-mono tabular-nums ${
                          feedTripped ? 'font-semibold text-[#B91C1C]' : 'text-[#111111]'
                        }`}
                      >
                        ${feed.priceUsd.toFixed(4)}
                      </td>
                      <td
                        className={`py-3.5 px-3 text-right font-mono text-xs tabular-nums ${
                          feedTripped ? 'font-semibold text-[#B91C1C]' : 'text-[#5C5C58]'
                        }`}
                      >
                        {feed.priceUsd >= feed.referenceUsd ? '+' : '-'}
                        {formatNumber(feed.deviationBps)} bps
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="flex items-center gap-2.5">
                          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-[#F0EFEA]">
                            <div
                              className="h-full rounded-full bg-[#111111]"
                              style={{ width: `${feed.weightPct}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs text-[#5C5C58] tabular-nums">
                            {feed.weightPct}%
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-xs text-[#8A8A84] tabular-nums">
                        {feed.stalenessSec}s ago
                      </td>
                      <td className="py-3.5 pl-3 text-right">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            feedTripped
                              ? 'bg-[#FEF2F2] text-[#B91C1C]'
                              : 'bg-[#ECFDF5] text-[#065F46]'
                          }`}
                        >
                          {feedTripped ? 'Anomaly' : 'Healthy'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right (5 cols): 4 Automatic Safety Rules */}
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7 lg:col-span-5">
          <div>
            <h2 className="text-base font-semibold text-[#111111]">4 Automatic Safety Rules</h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              Checked on-chain by <code className="font-mono text-[#5C5C58]">OracleGuard</code>{' '}
              before every yield sweep.
            </p>
          </div>

          <div className="mt-5 divide-y divide-[#F0EFEA]">
            {/* Rule 1: Stablecoin Peg Bounds */}
            <div className="flex items-start gap-3.5 py-4 first:pt-2">
              {pegRulePassing ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#065F46]"
                  aria-hidden="true"
                />
              ) : (
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#111111]">
                    1. Stablecoin Peg Bounds
                  </span>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      pegRulePassing ? 'text-[#065F46]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {pegRulePassing ? 'Passing' : 'Tripped'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                  Rejects quotes outside ${pegLower.toFixed(4)} – ${pegUpper.toFixed(4)} before
                  minting shares or deploying funds.
                </p>
              </div>
            </div>

            {/* Rule 2: Multi-Oracle Spread Cap (with slider) */}
            <div className="flex items-start gap-3.5 py-4">
              {spreadRulePassing ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#065F46]"
                  aria-hidden="true"
                />
              ) : (
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <HoverHint
                    title="Multi-Oracle Spread Cap"
                    hint="Maximum allowed price gap (in basis points) between independent SEP-40 feeds before new yield sweeps automatically halt."
                    position="top"
                    align="left"
                  >
                    <label
                      htmlFor="oracle-spread-cap"
                      className="cursor-help border-b border-dotted border-[#CFCFC8] text-sm font-semibold text-[#111111]"
                    >
                      2. Multi-Oracle Spread Cap
                    </label>
                  </HoverHint>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      spreadRulePassing ? 'text-[#065F46]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {oracle.maxDeviationBps} bps max
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                  Halts sweeps whenever primary and secondary feeds diverge beyond your cap.
                </p>
                <div className="mt-3">
                  <input
                    id="oracle-spread-cap"
                    type="range"
                    min={25}
                    max={150}
                    step={5}
                    value={Math.min(150, Math.max(25, oracle.maxDeviationBps))}
                    onChange={(e) => setMaxDeviationBps(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[#E6E5DF] accent-[#111111]"
                  />
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[#8A8A84] tabular-nums">
                    <span>25 bps (strict)</span>
                    <span className={isSpreadOverLimit ? 'font-semibold text-[#B91C1C]' : ''}>
                      Live: {formatNumber(oracle.currentDeviationBps)} bps
                    </span>
                    <span>150 bps</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Rule 3: Freshness Check */}
            <div className="flex items-start gap-3.5 py-4">
              {freshnessRulePassing ? (
                <CheckCircle2
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#065F46]"
                  aria-hidden="true"
                />
              ) : (
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#111111]">
                    3. Freshness Check
                  </span>
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      freshnessRulePassing ? 'text-[#065F46]' : 'text-[#B91C1C]'
                    }`}
                  >
                    {maxStalenessSec}s / {MAX_STALENESS_SECS}s
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                  Blocks stale oracle updates older than 5 minutes or sudden single-block price
                  spikes.
                </p>
              </div>
            </div>

            {/* Rule 4: Customer Withdrawals Always Open */}
            <div className="flex items-start gap-3.5 py-4 last:pb-1">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-[#065F46]"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#111111]">
                    4. Customer Withdrawals Always Open
                  </span>
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-medium text-[#065F46]">
                    Always Open
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                  Withdrawals never block on oracle health—even during an active exploit, customer
                  funds can exit immediately.
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Shield Activity Log Card */}
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-6 sm:p-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#F0EFEA]">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#5C5C58]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-[#111111]">Shield Activity Log</h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Latest SEP-40 circuit breaker checks, blocked sweeps, and feed consensus restorations
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-[#8A8A84] tabular-nums">
            {shieldEvents.length} {shieldEvents.length === 1 ? 'event' : 'events'}
          </span>
        </div>

        {shieldEvents.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8A8A84]">
            No shield events yet — click <span className="font-medium text-[#111111]">Simulate Oracle Attack</span> above to test.
          </div>
        ) : (
          <div className="divide-y divide-[#F0EFEA]">
            {shieldEvents.map((evt) => {
              const badge = getEventBadge(evt);
              return (
                <div
                  key={evt.id}
                  className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 first:pt-4 last:pb-1"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#111111]">{evt.title}</div>
                    <p className="mt-0.5 text-xs text-[#5C5C58]">{evt.subtitle}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-xs text-[#8A8A84] tabular-nums">
                      {formatRelativeTime(evt.timestamp)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
