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
import { formatAddress, formatNumber, formatRelativeTime } from '../lib/format';
import type { OracleFeed, SettlementEvent } from '../types/treasury';

const FEED_LABELS: Record<string, string> = {
  'feed-reflector': 'Reflector External',
  'feed-reflector-dex': 'Reflector Stellar DEX',
  'feed-pyth': 'Pyth Consensus',
};

const MAX_STALENESS_SECS = 300;

interface ConfirmedTestnetShieldEvent {
  id: string;
  title: string;
  subtitle: string;
  txHash: string;
  shortHash: string;
  badgeLabel: string;
  badgeClassName: string;
}

const CONFIRMED_TESTNET_SHIELD_EVENTS: ReadonlyArray<ConfirmedTestnetShieldEvent> = [
  {
    id: 'testnet-oracle-reset',
    title: 'reset_circuit_breaker',
    subtitle:
      'Confirmed live on Stellar Testnet — SEP-40 feed consensus restored and outbound sweeps re-armed.',
    txHash: '3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c',
    shortHash: '3f4808ee…',
    badgeLabel: 'Reset',
    badgeClassName: 'bg-[#ECFDF5] text-[#065F46]',
  },
  {
    id: 'testnet-oracle-withdraw-tripped',
    title: 'withdraw while tripped',
    subtitle:
      'Confirmed live on Stellar Testnet — 25 XLM customer exit succeeded with oracle_healthy_at_exit: false.',
    txHash: '174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115',
    shortHash: '174edb01…',
    badgeLabel: 'Open Exit',
    badgeClassName: 'bg-[#EFF6FF] text-[#1D4ED8]',
  },
  {
    id: 'testnet-oracle-trip',
    title: 'trip_circuit_breaker("DIVERGE")',
    subtitle:
      'Confirmed live on Stellar Testnet — OracleGuard flagged dual-oracle divergence and paused sweeps.',
    txHash: 'dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e',
    shortHash: 'dbf35487…',
    badgeLabel: 'Tripped',
    badgeClassName: 'bg-[#FEF2F2] text-[#B91C1C]',
  },
];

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
    networkMode,
    liveOracleReport,
    liveVaultMetrics,
    setActiveView,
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

  const isTestnetMode = networkMode === 'testnet';
  const isLiveTestnetInspection = isTestnetMode && !oracle.attackActive;
  const isTripped = oracle.circuitBreakerTripped;
  const isLiveOnChainSafe = liveOracleReport
    ? liveOracleReport.isSafe
    : (liveVaultMetrics?.oracleHealthy ?? true);
  const effectiveTripped = isLiveTestnetInspection ? !isLiveOnChainSafe : isTripped;
  const displayedSpreadBps = isLiveTestnetInspection
    ? (liveOracleReport?.divergenceBps ?? 0)
    : oracle.currentDeviationBps;
  const isSpreadOverLimit = displayedSpreadBps > oracle.maxDeviationBps;
  const livePrimaryPriceUsd = liveOracleReport?.primaryPriceUsd ?? 1.0;
  const liveSecondaryPriceUsd = liveOracleReport?.secondaryPriceUsd ?? 1.0;
  const liveReasonCode = liveOracleReport?.reasonCode ?? (isLiveOnChainSafe ? 'OK' : 'TRIPPED');
  const oracleGuardShortId = formatAddress(protocolConfig.oracleGuardId, 4, 4);

  const shieldEvents = useMemo(
    () =>
      events
        .filter(
          (evt) =>
            (evt.type === 'oracle_trip' ||
              evt.type === 'oracle_reset' ||
              evt.type === 'sweep') &&
            (!isTestnetMode || evt.network === 'testnet')
        )
        .slice(0, 8),
    [events, isTestnetMode]
  );

  const totalShieldEventCount =
    shieldEvents.length + (isTestnetMode ? CONFIRMED_TESTNET_SHIELD_EVENTS.length : 0);

  const displayedFeeds = useMemo<OracleFeed[]>(() => {
    if (!isLiveTestnetInspection || !liveOracleReport) return oracle.feeds;
    return oracle.feeds.map((feed) => {
      if (feed.id === 'feed-reflector') {
        const diffBps = Math.round(Math.abs(liveOracleReport.primaryPriceUsd - 1) * 10_000);
        return {
          ...feed,
          priceUsd: liveOracleReport.primaryPriceUsd,
          deviationBps: diffBps,
          status: !liveOracleReport.isSafe ? 'tripped' : 'healthy',
        };
      }
      if (feed.id === 'feed-reflector-dex') {
        const diffBps = Math.round(Math.abs(liveOracleReport.secondaryPriceUsd - 1) * 10_000);
        return {
          ...feed,
          priceUsd: liveOracleReport.secondaryPriceUsd,
          deviationBps: diffBps,
          status:
            !liveOracleReport.isSafe && liveOracleReport.reasonCode === 'DIVERGE'
              ? 'tripped'
              : 'healthy',
        };
      }
      return feed;
    });
  }, [isLiveTestnetInspection, liveOracleReport, oracle.feeds]);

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

  const pegRulePassing =
    !effectiveTripped &&
    (isLiveTestnetInspection && liveOracleReport
      ? liveOracleReport.depegBps <= oracle.maxDeviationBps
      : maxFeedDeviationBps <= oracle.maxDeviationBps);
  const spreadRulePassing = !effectiveTripped && !isSpreadOverLimit;
  const freshnessRulePassing =
    !effectiveTripped &&
    (isLiveTestnetInspection && liveOracleReport
      ? !liveOracleReport.isStale
      : maxStalenessSec <= MAX_STALENESS_SECS);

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
        className={`rounded-xl border p-4 sm:p-6 transition-colors duration-200 ${
          effectiveTripped
            ? 'border-[#FECACA] border-l-4 border-l-[#DC2626] bg-[#FEF2F2]'
            : 'border-[#E6E5DF] border-l-4 border-l-[#065F46] bg-white'
        }`}
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3.5 sm:gap-4 max-w-2xl min-w-0">
            <div
              className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                effectiveTripped ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#065F46]'
              }`}
            >
              {effectiveTripped ? (
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              {isLiveTestnetInspection && (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <a
                    href={`${protocolConfig.stellarExpertBase}/contract/${protocolConfig.oracleGuardId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                      isLiveOnChainSafe
                        ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] hover:bg-[#D1FAE5]'
                        : 'border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEE2E2]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isLiveOnChainSafe ? 'bg-[#059669]' : 'bg-[#DC2626]'
                      }`}
                      aria-hidden="true"
                    />
                    Live On-Chain OracleGuard ({oracleGuardShortId})
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                  <span className="inline-flex items-center rounded-full border border-[#E6E5DF] bg-[#F5F4F0] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#5C5C58] tabular-nums">
                    Primary ${livePrimaryPriceUsd.toFixed(4)} · Secondary $
                    {liveSecondaryPriceUsd.toFixed(4)} · {liveReasonCode}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <h2
                  className={`text-lg font-semibold tracking-tight ${
                    effectiveTripped ? 'text-[#B91C1C]' : 'text-[#111111]'
                  }`}
                >
                  {isLiveTestnetInspection
                    ? isLiveOnChainSafe
                      ? 'All Price Feeds Agree — On-Chain Sweeps Active'
                      : 'On-Chain Circuit Breaker Tripped'
                    : isTripped
                      ? 'Price Anomaly Detected — Sweeps Halted (Withdrawals Open)'
                      : 'All Price Feeds Agree — Sweeps Active'}
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-xs font-medium tabular-nums ${
                    effectiveTripped
                      ? 'bg-white text-[#B91C1C] border border-[#FECACA]'
                      : 'bg-[#ECFDF5] text-[#065F46]'
                  }`}
                >
                  {formatNumber(displayedSpreadBps)} bps spread
                </span>
              </div>

              <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
                {isLiveTestnetInspection
                  ? isLiveOnChainSafe
                    ? `Live Soroban RPC check_safety() reports ${liveReasonCode}: Primary ($${livePrimaryPriceUsd.toFixed(4)}) and Secondary ($${liveSecondaryPriceUsd.toFixed(4)}) feeds sit within ${displayedSpreadBps} bps${liveVaultMetrics ? ` protecting ${formatNumber(liveVaultMetrics.totalManagedXlm, 2)} XLM on Testnet` : ''}.`
                    : `Live on-chain OracleGuard reported ${liveReasonCode} (${displayedSpreadBps} bps spread). Outbound yield sweeps are halted on-chain while customer exits remain 100% open.`
                  : isTripped
                    ? 'Reflector External spiked to $1.1840 (+1,840 bps) while secondary feeds held steady at $1.0000. Outbound yield sweeps are frozen, and customer exits remain completely unblocked.'
                    : `All three independent feeds sit within ${oracle.currentDeviationBps} bps of each other (safety limit: ${oracle.maxDeviationBps} bps). Test the circuit breaker below.`}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 w-full lg:w-auto shrink-0">
            {!isTripped ? (
              <>
                <HoverHint
                  title={
                    isTestnetMode
                      ? 'Interactive Attack Lab (Safe Local Simulation)'
                      : 'Simulate Oracle Attack'
                  }
                  hint={
                    isTestnetMode
                      ? 'Runs a safe local simulation of the Feb 2026 +1,840 bps YieldBlox oracle spike in your browser without tripping live Stellar Testnet for other judges.'
                      : 'Injects a +1,840 bps price spike on Reflector (like the Feb 2026 YieldBlox exploit) to test the SEP-40 circuit breaker live.'
                  }
                  position="bottom"
                  align="right"
                  className="w-full sm:w-auto"
                >
                  <button
                    type="button"
                    onClick={simulateYieldBloxAttack}
                    className="pressable inline-flex min-h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-center text-sm font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isTestnetMode
                        ? 'Simulate YieldBlox Attack (Interactive Lab)'
                        : 'Simulate Oracle Attack'}
                    </span>
                  </button>
                </HoverHint>
                {isTestnetMode && (
                  <button
                    type="button"
                    onClick={() => setActiveView('inspector')}
                    className="pressable inline-flex min-h-10 w-full sm:w-auto items-center justify-center gap-1 rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-3.5 py-2 text-center text-xs font-medium text-[#5C5C58] hover:border-[#DCDCD6] hover:bg-[#EFECE6] hover:text-[#111111] transition-colors cursor-pointer"
                  >
                    View Real On-Chain Trip &amp; Exit Proofs ↗
                  </button>
                )}
              </>
            ) : (
              <>
                <HoverHint
                  title="Verify Sweeps Are Blocked"
                  hint="Attempts an outbound yield sweep while the breaker is tripped so you can confirm OracleGuard rejects it."
                  position="bottom"
                  align="right"
                  className="w-full sm:w-auto"
                >
                  <button
                    type="button"
                    onClick={() => triggerOmnibusSweep()}
                    className="pressable inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                  >
                    <Ban className="h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
                    Try a Sweep
                  </button>
                </HoverHint>
                <HoverHint
                  title="Verify Customer Exits Stay Open"
                  hint="Withdraws $1,000 from a funded sub-account during an active anomaly to prove customer redemptions are never frozen."
                  position="bottom"
                  align="right"
                  className="w-full sm:w-auto"
                >
                  <button
                    type="button"
                    onClick={handleTestWithdrawal}
                    disabled={!primaryFundedAccount}
                    className="pressable inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <Unlock className="h-4 w-4 shrink-0 text-[#065F46]" aria-hidden="true" />
                    Test Withdrawal ($1K)
                  </button>
                </HoverHint>
                <HoverHint
                  title="Restore Normal Feeds"
                  hint="Brings Reflector back into consensus with secondary feeds and re-enables automated yield sweeps."
                  position="bottom"
                  align="right"
                  className="w-full sm:w-auto"
                >
                  <button
                    type="button"
                    onClick={resetOracleCircuitBreaker}
                    className="pressable inline-flex h-10 w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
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
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-7">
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

          {/* Mobile Stacked List (< md) */}
          <div className="md:hidden divide-y divide-[#F0EFEA] mt-4 border-t border-[#F0EFEA]">
            {displayedFeeds.map((feed: OracleFeed) => {
              const feedTripped = feed.status === 'tripped';
              const displayName = FEED_LABELS[feed.id] ?? feed.provider;

              return (
                <div key={feed.id} className="py-3.5 first:pt-4 last:pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate text-sm font-medium text-[#111111]">
                        {displayName}
                      </span>
                      <a
                        href={`${protocolConfig.stellarExpertBase}/contract/${feed.contractAddress}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Inspect ${displayName} contract on Stellar Expert`}
                        className="shrink-0 text-[#8A8A84] hover:text-[#111111] transition-colors"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        feedTripped
                          ? 'bg-[#FEF2F2] text-[#B91C1C]'
                          : 'bg-[#ECFDF5] text-[#065F46]'
                      }`}
                    >
                      {feedTripped ? 'Anomalous' : 'Healthy'}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums">
                    <span
                      className={
                        feedTripped ? 'font-semibold text-[#B91C1C]' : 'font-semibold text-[#111111]'
                      }
                    >
                      ${feed.priceUsd.toFixed(4)}
                    </span>
                    <span className="text-[#DCDCD6]" aria-hidden="true">
                      ·
                    </span>
                    <span
                      className={
                        feedTripped ? 'font-semibold text-[#B91C1C]' : 'text-[#5C5C58]'
                      }
                    >
                      {feed.priceUsd >= feed.referenceUsd ? '+' : '-'}
                      {formatNumber(feed.deviationBps)} bps
                    </span>
                    <span className="text-[#DCDCD6]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#5C5C58]">{feed.weightPct}% wt</span>
                    <span className="text-[#DCDCD6]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#8A8A84]">{feed.stalenessSec}s ago</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Clean 3-row Oracle Feeds Table (md+) */}
          <div className="hidden md:block mt-6 border-t border-[#F0EFEA] pt-5 overflow-x-auto">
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
                {displayedFeeds.map((feed: OracleFeed) => {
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
        <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-5">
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
                      Live: {formatNumber(displayedSpreadBps)} bps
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
      <section className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#F0EFEA]">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#5C5C58]" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-[#111111]">Shield Activity Log</h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                {isTestnetMode
                  ? 'Confirmed live Stellar Testnet OracleGuard proofs alongside any interactive attack lab runs'
                  : 'Latest SEP-40 circuit breaker checks, blocked sweeps, and feed consensus restorations'}
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-[#8A8A84] tabular-nums">
            {totalShieldEventCount} {totalShieldEventCount === 1 ? 'event' : 'events'}
          </span>
        </div>

        {totalShieldEventCount === 0 ? (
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
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[#111111]">{evt.title}</span>
                      {isTestnetMode && (
                        <span className="inline-flex items-center rounded-full border border-[#E6E5DF] bg-[#F5F4F0] px-2 py-0.5 font-mono text-[10px] font-medium text-[#5C5C58]">
                          Interactive Lab
                        </span>
                      )}
                    </div>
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

            {isTestnetMode &&
              CONFIRMED_TESTNET_SHIELD_EVENTS.map((proof) => (
                <div
                  key={proof.id}
                  className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 first:pt-4 last:pb-1"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium text-[#111111]">
                        {proof.title}
                      </span>
                      <span className="inline-flex items-center rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[10px] font-medium text-[#065F46]">
                        On-Chain Testnet
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#5C5C58]">{proof.subtitle}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <a
                      href={`${protocolConfig.stellarExpertBase}/tx/${proof.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#1D4ED8] hover:underline"
                    >
                      {proof.shortHash}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${proof.badgeClassName}`}
                    >
                      {proof.badgeLabel}
                    </span>
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
