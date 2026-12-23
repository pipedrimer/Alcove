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
import { ArrowDown, ArrowRight, Plus, ArrowLeftRight, RefreshCw, ExternalLink } from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import { formatCompactUsd, formatRelativeTime, formatUsd } from '../lib/format';
import { HoverHint, WAddressTerm } from '../components/ui/Primitives';
import type { NavViewId, SettlementEvent } from '../types/treasury';

type ChartHorizon = '7D' | '30D' | 'ALL';
type ActivityFilter = 'all' | 'deposits' | 'sweeps' | 'oracle';
type FlowNodeId = 'cctp' | 'stellar' | 'vault' | 'blend' | 'oracle';

interface FlowNodeInfo {
  id: FlowNodeId;
  label: string;
  description: string;
  targetView: NavViewId;
  ctaLabel: string;
}

const ACTIVITY_FILTERS: { id: ActivityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'deposits', label: 'Deposits' },
  { id: 'sweeps', label: 'Sweeps' },
  { id: 'oracle', label: 'Oracle' },
];

interface TestnetActivityItem {
  id: string;
  type: SettlementEvent['type'];
  title: string;
  subtitle: string;
  amountXlm?: number;
  txHash?: string;
  status: SettlementEvent['status'];
  timeLabel: string;
}

const STELLAR_EXPERT_TX_BASE = 'https://stellar.expert/explorer/testnet/tx';

const TESTNET_CONFIRMED_PROOFS: readonly TestnetActivityItem[] = [
  {
    id: 'proof-browser-deposit-100001',
    type: 'deposit',
    title: 'Browser W... Deposit → #100001',
    subtitle: 'Ledger #6337834 · Friendbot wallet signed live',
    amountXlm: 5,
    txHash: 'a2d72d48e9fd298f91b1d07ef2ca88a092bf7c11ef4889e47e881be45d65e28e',
    status: 'finalized',
    timeLabel: 'Ledger #6337834',
  },
  {
    id: 'proof-tripped-exit-1001',
    type: 'withdraw',
    title: 'Permissionless Exit While Tripped ← #1001',
    subtitle: 'Ledger #6333065 · oracle_healthy_at_exit: false',
    amountXlm: 25,
    txHash: '174edb014d33196013da4a7abcf78d62b39a6113b566d153071b7ee4fb225115',
    status: 'finalized',
    timeLabel: 'Ledger #6333065',
  },
  {
    id: 'proof-harvest-o1',
    type: 'harvest',
    title: 'O(1) Share Index Yield Harvest',
    subtitle: 'Ledger #6333063 · share_price_ray updated in 1 write',
    amountXlm: 0.0000431,
    txHash: 'f1fc97c7054013d046e4f2ced428e9db68e38a8c4a029d5a0d0c05053163a9a5',
    status: 'finalized',
    timeLabel: 'Ledger #6333063',
  },
  {
    id: 'proof-deposit-1001',
    type: 'deposit',
    title: 'CAP-0084 W... Deposit → #1001',
    subtitle: 'Ledger #6333021 · 90 XLM auto-swept, 10 XLM buffer',
    amountXlm: 100,
    txHash: '889106d733bbe52a675eb1d69bd759511fada57fd902747cc8e97d77a725308d',
    status: 'finalized',
    timeLabel: 'Ledger #6333021',
  },
  {
    id: 'proof-oracle-reset',
    type: 'oracle_reset',
    title: 'SEP-40 Oracle Circuit Breaker Reset',
    subtitle: 'Ledger #6333067 · Dual-oracle feeds restored',
    txHash: '3f4808eea234efb535bdf23a9eb247b44f7976dc907ef1db97b82cf83f5ec90c',
    status: 'finalized',
    timeLabel: 'Ledger #6333067',
  },
  {
    id: 'proof-oracle-trip',
    type: 'oracle_trip',
    title: 'SEP-40 Circuit Breaker Tripped (DIVERGE)',
    subtitle: 'Ledger #6333064 · Outbound sweeps paused',
    txHash: 'dbf35487c9b46eaafe7a5ace2ae4912fd33d810bd099e03dd3b60b9b86c9949e',
    status: 'blocked',
    timeLabel: 'Ledger #6333064',
  },
  {
    id: 'proof-yield-reserve',
    type: 'sweep',
    title: 'YieldAdapter Reserve Funded',
    subtitle: 'Ledger #6333061 · 50 XLM reserve streamed on-chain',
    amountXlm: 50,
    txHash: '8f69454c9476d843d76ff969e4bfb4b76d6671ff04094c13229cefc7beb053e0',
    status: 'finalized',
    timeLabel: 'Ledger #6333061',
  },
];

function formatXlmDelta(amountXlm: number): string {
  if (amountXlm > 0 && amountXlm < 0.01) {
    return `${amountXlm.toFixed(5)} XLM`;
  }
  return `${amountXlm.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} XLM`;
}

function matchesActivityFilter(
  evt: Pick<SettlementEvent, 'type'>,
  filter: ActivityFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'deposits') return evt.type === 'deposit' || evt.type === 'cctp_inbound';
  if (filter === 'sweeps') return evt.type === 'sweep' || evt.type === 'harvest';
  return evt.type === 'oracle_trip' || evt.type === 'oracle_reset';
}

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
    networkMode,
    setNetworkMode,
    liveVaultMetrics,
    liveOracleReport,
    liveTxPending,
    lastLiveTx,
    accounts,
    totalTvlUsdc,
    totalDeployedUsdc,
    totalAccruedYieldUsdc,
    totalGasSavedUsd,
    blendedApyPct,
    shareIndex,
    oracle,
    yieldHistory,
    events,
    spawnAccounts,
    triggerOmnibusSweep,
  } = useTreasury();

  const [chartHorizon, setChartHorizon] = useState<ChartHorizon>('30D');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [selectedFlowNode, setSelectedFlowNode] = useState<FlowNodeId>('vault');

  const isTestnet = networkMode === 'testnet';
  const liveManagedXlm = liveVaultMetrics?.totalManagedXlm ?? 80;
  const liveDeployedXlm = liveVaultMetrics?.deployedXlm ?? 75;
  const liveSharePrice = liveVaultMetrics?.sharePrice ?? 1;
  const liveOracleSafe = liveOracleReport?.isSafe ?? true;
  const liveDivergenceBps = liveOracleReport?.divergenceBps ?? 0;
  const flowBreakerTripped = isTestnet
    ? liveOracleReport
      ? !liveOracleReport.isSafe
      : oracle.circuitBreakerTripped
    : oracle.circuitBreakerTripped;
  const shieldTripped = isTestnet
    ? liveOracleReport
      ? !liveOracleReport.isSafe
      : liveVaultMetrics
        ? !liveVaultMetrics.oracleHealthy
        : false
    : oracle.circuitBreakerTripped;

  const visibleChartData = useMemo(() => {
    if (chartHorizon === '7D') return yieldHistory.slice(-5);
    if (chartHorizon === '30D') return yieldHistory.slice(-9);
    return yieldHistory;
  }, [chartHorizon, yieldHistory]);

  const testnetChartData = useMemo(
    () => [
      { label: 'Init', balanceXlm: 0 },
      { label: 'Deposit #1001', balanceXlm: 100 },
      { label: 'Harvest', balanceXlm: 100.00004 },
      { label: 'Tripped Exit', balanceXlm: 75.00004 },
      { label: 'Live Now', balanceXlm: Number(liveManagedXlm.toFixed(5)) },
    ],
    [liveManagedXlm]
  );

  const recentSandboxEvents = useMemo(
    () =>
      events
        .filter((evt) => evt.network === 'sandbox' && matchesActivityFilter(evt, activityFilter))
        .slice(0, 5),
    [events, activityFilter]
  );

  const recentTestnetEvents = useMemo<TestnetActivityItem[]>(() => {
    const seenHashes = new Set<string>();
    const sessionItems: TestnetActivityItem[] = events
      .filter((evt) => evt.network === 'testnet')
      .map((evt) => {
        const hasChainTx = evt.type !== 'spawn' && /^[0-9a-fA-F]{64}$/.test(evt.txHash);
        if (hasChainTx) seenHashes.add(evt.txHash.toLowerCase());
        return {
          id: evt.id,
          type: evt.type,
          title: evt.title,
          subtitle: evt.subtitle,
          amountXlm: evt.amountUsdc,
          txHash: hasChainTx ? evt.txHash : undefined,
          status: evt.status,
          timeLabel: formatRelativeTime(evt.timestamp),
        };
      });

    const merged = [
      ...sessionItems,
      ...TESTNET_CONFIRMED_PROOFS.filter(
        (proof) => !proof.txHash || !seenHashes.has(proof.txHash.toLowerCase())
      ),
    ];

    return merged.filter((evt) => matchesActivityFilter(evt, activityFilter)).slice(0, 5);
  }, [events, activityFilter]);

  const flowNodes: Record<FlowNodeId, FlowNodeInfo> = useMemo(
    () => ({
      cctp: {
        id: 'cctp',
        label: 'Base / Eth / Arb (CCTP)',
        description:
          'Circle CCTP Domain 27 burns EVM USDC and mints straight into your Stellar vault with zero XLM or trustlines.',
        targetView: 'cctp',
        ctaLabel: 'Open module',
      },
      stellar: {
        id: 'stellar',
        label: 'Native Stellar W...',
        description: `${accounts.length} virtual CAP-0084 W... addresses route customer deposits into one shared vault at $0 gas.`,
        targetView: 'factory',
        ctaLabel: 'Open module',
      },
      vault: {
        id: 'vault',
        label: 'Omnibus Vault C...',
        description: isTestnet
          ? `Pools ${liveManagedXlm.toFixed(2)} XLM across ${liveVaultMetrics?.activeSubAccounts ?? 2} funded Stellar Testnet sub-accounts using O(1) share-index accounting (idx ${liveSharePrice.toFixed(4)}).`
          : `Pools ${formatCompactUsd(totalTvlUsdc)} across all sub-accounts using share-index accounting (idx ${shareIndex.toFixed(4)}).`,
        targetView: 'inspector',
        ctaLabel: 'Open module',
      },
      blend: {
        id: 'blend',
        label: 'Blend v2.1 + RWAs',
        description: flowBreakerTripped
          ? 'Automatic sweeps to Blend v2.1 and RWA sleeves are paused by the Safety Shield; balances stay liquid.'
          : isTestnet
            ? `Sweeps idle Testnet XLM into YieldAdapter (${liveDeployedXlm.toFixed(2)} XLM deployed earning 7.20% Testnet APY).`
            : `Sweeps idle omnibus cash into Blend v2.1 and tokenized T-Bills earning ${blendedApyPct.toFixed(2)}% blended APY.`,
        targetView: 'yield',
        ctaLabel: 'Open module',
      },
      oracle: {
        id: 'oracle',
        label: 'SEP-40 Oracle Guard',
        description: isTestnet
          ? flowBreakerTripped
            ? `Live Testnet OracleGuard tripped at ${liveDivergenceBps} bps (${liveOracleReport?.reasonCode ?? 'GUARD'})—sweeps halted while withdrawals remain 100% open.`
            : `Live Testnet SEP-40 dual-oracle consensus verified at ${liveDivergenceBps} bps spread before every automated sweep.`
          : oracle.circuitBreakerTripped
            ? `Circuit breaker tripped at ${oracle.currentDeviationBps} bps deviation—sweeps halted while withdrawals remain 100% open.`
            : `Monitors Reflector, RedStone, and Pyth feeds (${oracle.currentDeviationBps} bps spread) before every automated sweep.`,
        targetView: 'oracle',
        ctaLabel: 'Open module',
      },
    }),
    [
      accounts.length,
      blendedApyPct,
      flowBreakerTripped,
      isTestnet,
      liveDeployedXlm,
      liveDivergenceBps,
      liveManagedXlm,
      liveOracleReport?.reasonCode,
      liveSharePrice,
      liveVaultMetrics?.activeSubAccounts,
      oracle.circuitBreakerTripped,
      oracle.currentDeviationBps,
      shareIndex,
      totalTvlUsdc,
    ]
  );

  const activeFlowInfo = flowNodes[selectedFlowNode];

  const handleFlowKeyDown = (nodeId: FlowNodeId) => (e: React.KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedFlowNode(nodeId);
    }
  };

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
          <div className="flex flex-wrap items-center gap-2">
            <HoverHint
              position="bottom"
              align="left"
              title={
                networkMode === 'testnet'
                  ? 'Live On-Chain Stellar Testnet Vault'
                  : 'Pre-Seeded Interactive Sandbox'
              }
              hint={
                networkMode === 'testnet'
                  ? `Fetched live via Soroban RPC get_vault_metrics() from OmnibusVault (${liveVaultMetrics ? `${liveVaultMetrics.totalManagedXlm.toFixed(4)} XLM managed · ${liveVaultMetrics.deployedXlm.toFixed(4)} XLM deployed` : 'syncing...'}). Connect Varial or a 1-click Friendbot wallet to deposit live on-chain.`
                  : `Pre-seeded sample accounts (~$1.66M simulated USDC) for pre-mainnet stress testing. Live Testnet vault currently holds ${liveVaultMetrics ? `${liveVaultMetrics.totalManagedXlm.toFixed(4)} XLM` : 'live on-chain XLM'}.`
              }
            >
              <p className="cursor-help text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A8A84] underline decoration-dotted decoration-[#C8C7BF] underline-offset-4">
                {networkMode === 'testnet'
                  ? 'LIVE STELLAR TESTNET VAULT BALANCE'
                  : 'SIMULATED SANDBOX TREASURY (PRE-MAINNET)'}
              </p>
            </HoverHint>
            {networkMode === 'sandbox' ? (
              <button
                type="button"
                onClick={() => setNetworkMode('testnet')}
                className="text-[11px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                Switch to Live Testnet ({liveVaultMetrics ? `${liveVaultMetrics.totalManagedXlm.toFixed(2)} XLM` : 'live'}) →
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-[#065F46]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                Live RPC · {liveVaultMetrics ? `${liveVaultMetrics.activeSubAccounts} on-chain sub-acct` : 'Syncing...'}
              </span>
            )}
            {lastLiveTx && (
              <a
                href={lastLiveTx.explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-[#1D4ED8] hover:underline"
              >
                Latest tx: {lastLiveTx.txHash.slice(0, 8)}… ↗
              </a>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3.5">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight tabular-nums text-[#111111] break-words">
              {networkMode === 'testnet'
                ? liveVaultMetrics
                  ? `${liveVaultMetrics.totalManagedXlm.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 7 })} XLM`
                  : 'Loading Testnet…'
                : formatUsd(totalTvlUsdc, 2)}
            </h1>

            {shieldTripped ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1 text-xs font-medium text-[#B91C1C]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B91C1C]" aria-hidden="true" />
                Shield Tripped
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-xs font-medium tabular-nums text-[#065F46]">
                {isTestnet ? '+7.20% Testnet APY' : `+${blendedApyPct.toFixed(2)}% APY`}
              </span>
            )}
            {liveTxPending && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8]">
                Confirming on Stellar Testnet…
              </span>
            )}
          </div>

          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">
            Create unlimited free Stellar deposit addresses (<WAddressTerm />) backed by one vault.
            Idle cash earns yield automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <HoverHint
            position="bottom"
            align="center"
            title="Zero-Deploy W... Account"
            hint="Instantly derives a new CAP-0084 customer deposit address off the shared Omnibus Vault at $0 gas and 0 bytes extra Soroban rent."
          >
            <button
              type="button"
              onClick={() => spawnAccounts(1, 'Virtual Deposit Account')}
              className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#111111] px-4 text-sm font-medium text-white hover:bg-[#262624] cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Virtual Account
            </button>
          </HoverHint>

          <HoverHint
            position="bottom"
            align="center"
            title="Circle CCTP Domain 27"
            hint="Move native USDC from Base, Ethereum, or Arbitrum straight into any W... virtual account without buying XLM or adding trustlines."
          >
            <button
              type="button"
              onClick={() => setActiveView('cctp')}
              className="pressable inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-4 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
            >
              <ArrowLeftRight className="h-4 w-4 text-[#5C5C58]" aria-hidden="true" />
              Bridge USDC
            </button>
          </HoverHint>

          <HoverHint
            position="bottom"
            align="right"
            title="O(1) Omnibus Yield Sweep"
            hint={
              shieldTripped
                ? 'Sweeps are paused while the SEP-40 Safety Shield is active. Customer withdrawals remain 100% open.'
                : 'Sweeps idle treasury liquidity across all virtual accounts into yield sleeves in one atomic Soroban call.'
            }
          >
            <button
              type="button"
              onClick={() => triggerOmnibusSweep()}
              disabled={shieldTripped}
              className="pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium text-[#5C5C58] hover:bg-[#EFECE6] hover:text-[#111111] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Sweep idle cash
            </button>
          </HoverHint>
        </div>
      </section>

      {/* Section 1b — Plain-English Concept & Problem/Solution Brief */}
      <section
        aria-labelledby="why-muxsweep"
        className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#F0EFEA] pb-4">
          <h2
            id="why-muxsweep"
            className="text-[15px] font-semibold tracking-tight text-[#111111]"
          >
            Why MuxSweep?
          </h2>
          <span className="text-xs text-[#8A8A84]">
            Omnibus treasury infrastructure on Stellar Protocol 30 (CAP-0084)
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-2 md:divide-x md:divide-[#F0EFEA]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A8A84]">
              The Problem
            </p>
            <ul className="mt-2.5 space-y-2 text-sm leading-relaxed text-[#5C5C58]">
              <li>
                <strong className="font-medium text-[#111111]">Expensive per-user vaults:</strong>{' '}
                Giving every customer their own smart contract vault costs deploy fees and ongoing
                storage rent.
              </li>
              <li>
                <strong className="font-medium text-[#111111]">Clunky cross-chain onboarding:</strong>{' '}
                Sending USDC from Ethereum or Base to Stellar normally forces users to buy XLM and
                set up trustlines first.
              </li>
              <li>
                <strong className="font-medium text-[#111111]">Single-oracle hacks:</strong> Vaults
                that trust just one price feed can be tricked by a brief fake price spike—like the
                Feb 2026 YieldBlox exploit ($10.8M drained).
              </li>
            </ul>
          </div>

          <div className="md:pl-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#065F46]">
              How MuxSweep Solves It
            </p>
            <ul className="mt-2.5 space-y-2 text-sm leading-relaxed text-[#5C5C58]">
              <li>
                <strong className="font-medium text-[#111111]">Free virtual addresses ($0):</strong>{' '}
                One shared Stellar vault creates unlimited customer deposit addresses (
                <WAddressTerm />
                ) with zero extra contracts or rent.
              </li>
              <li>
                <strong className="font-medium text-[#111111]">1-click cross-chain USDC:</strong>{' '}
                Receive USDC from Base or Ethereum straight into any customer&apos;s address—no XLM
                or trustlines required.
              </li>
              <li>
                <strong className="font-medium text-[#111111]">Automatic yield with a safety brake:</strong>{' '}
                Idle balances automatically earn yield in Blend, while two independent price feeds
                block bad moves without ever freezing withdrawals.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* Section 2 — Clean 3-Column Metric Bar */}
      <section
        aria-label="Treasury summary metrics"
        className="grid grid-cols-1 divide-y divide-[#E6E5DF] rounded-xl border border-[#E6E5DF] bg-white md:grid-cols-3 md:divide-x md:divide-y-0"
      >
        <div className="p-4 sm:p-6">
          <p className="text-xs font-medium text-[#5C5C58]">
            {networkMode === 'testnet' ? 'Deployed in Yield (On-Chain)' : 'Earning Yield'}
          </p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {networkMode === 'testnet'
              ? liveVaultMetrics
                ? `${liveVaultMetrics.deployedXlm.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} XLM`
                : 'Syncing…'
              : formatUsd(totalDeployedUsdc, 2)}
          </p>
          <p className="mt-1.5 text-xs font-medium tabular-nums text-[#065F46]">
            {networkMode === 'testnet'
              ? liveVaultMetrics
                ? `Idle buffer: ${liveVaultMetrics.idleXlm.toFixed(4)} XLM · idx ${liveVaultMetrics.sharePrice.toFixed(6)}`
                : 'Reading live OmnibusVault state…'
              : `+${formatUsd(totalAccruedYieldUsdc, 2)} earned so far`}
          </p>
        </div>

        <div className="p-4 sm:p-6">
          <p className="text-xs font-medium text-[#5C5C58]">Virtual Deposit Accounts</p>
          <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[#111111]">
            {networkMode === 'testnet'
              ? liveVaultMetrics
                ? `${liveVaultMetrics.activeSubAccounts} on-chain · ${accounts.length} ready`
                : `Syncing… · ${accounts.length} ready`
              : `${accounts.length} active`}
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-[#5C5C58]">
            {formatUsd(totalGasSavedUsd, 0)} saved in contract deploys &amp; rent
          </p>
        </div>

        <div className="p-4 sm:p-6">
          <p className="text-xs font-medium text-[#5C5C58]">Safety Shield</p>
          <p
            className={`mt-2 text-2xl font-semibold tracking-tight ${
              shieldTripped ? 'text-[#B91C1C]' : 'text-[#065F46]'
            }`}
          >
            {shieldTripped ? 'Paused (Protected)' : 'Healthy'}
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-[#5C5C58]">
            {isTestnet
              ? shieldTripped
                ? `Withdrawals open · ${liveDivergenceBps} bps (${liveOracleReport?.reasonCode ?? 'GUARD'})`
                : `Withdrawals always open · ${liveDivergenceBps} bps live spread`
              : `Withdrawals always open · ${oracle.currentDeviationBps} bps spread`}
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
                className="pressable group flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-5 text-left transition-colors hover:border-[#C8C7BF] cursor-pointer"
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

      {/* Section 3b — Interactive Money Flow Map (Light Editorial SVG) */}
      <section
        aria-labelledby="how-money-moves"
        className="rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2
              id="how-money-moves"
              className="text-[15px] font-semibold text-[#111111]"
            >
              How money moves
            </h2>
            <p className="mt-0.5 text-xs text-[#8A8A84]">
              Select any node to inspect how deposits route through the omnibus vault
            </p>
          </div>
          {flowBreakerTripped && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-[11px] font-medium text-[#B91C1C]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
              Vault → Yield sweep halted
            </span>
          )}
        </div>

        {/* Mobile Vertical Interactive Flow */}
        <div
          className="mt-4 space-y-2.5 md:hidden"
          role="group"
          aria-label="MuxSweep interactive money flow diagram"
        >
          {/* Row 1: Inbound Rails */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={selectedFlowNode === 'cctp'}
              onClick={() => setSelectedFlowNode('cctp')}
              className={`min-w-0 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                selectedFlowNode === 'cctp'
                  ? 'border-[#111111] bg-[#FAFAF8] ring-1 ring-[#111111]/10'
                  : 'border-[#DCDCD6] bg-white hover:bg-[#FAFAF8]'
              }`}
            >
              <div className="text-xs font-semibold leading-snug text-[#111111]">
                Base / Eth / Arb (CCTP)
              </div>
              <div className="mt-1 text-[11px] leading-snug text-[#5C5C58]">
                Domain 6 / 0 / 3 → 27
              </div>
            </button>

            <button
              type="button"
              aria-pressed={selectedFlowNode === 'stellar'}
              onClick={() => setSelectedFlowNode('stellar')}
              className={`min-w-0 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                selectedFlowNode === 'stellar'
                  ? 'border-[#111111] bg-[#FAFAF8] ring-1 ring-[#111111]/10'
                  : 'border-[#DCDCD6] bg-white hover:bg-[#FAFAF8]'
              }`}
            >
              <div className="text-xs font-semibold leading-snug text-[#111111]">
                Native Stellar W...
              </div>
              <div className="mt-1 text-[11px] leading-snug text-[#5C5C58]">
                {accounts.length} CAP-0084 · $0 gas
              </div>
            </button>
          </div>

          {/* Connector Arrow */}
          <div aria-hidden="true" className="flex justify-center text-[#8A8A84]">
            <ArrowDown className="h-4 w-4" />
          </div>

          {/* Row 2: Center Omnibus Vault */}
          <button
            type="button"
            aria-pressed={selectedFlowNode === 'vault'}
            onClick={() => setSelectedFlowNode('vault')}
            className={`w-full rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
              selectedFlowNode === 'vault'
                ? 'border-[#111111] bg-[#FAFAF8] ring-1 ring-[#111111]/10'
                : 'border-[#DCDCD6] bg-white hover:bg-[#FAFAF8]'
            }`}
          >
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8A8A84]">
              {isTestnet ? 'LIVE TESTNET VAULT' : 'SHARED TREASURY'}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-[#111111]">Omnibus Vault C...</span>
              <span className="font-mono text-xs font-semibold tabular-nums text-[#111111]">
                {isTestnet ? `${liveManagedXlm.toFixed(2)} XLM` : formatCompactUsd(totalTvlUsdc)}
              </span>
            </div>
            <div className="mt-1 font-mono text-[11px] tabular-nums text-[#5C5C58]">
              idx {(isTestnet ? liveSharePrice : shareIndex).toFixed(4)}
            </div>
          </button>

          {/* Connector Arrow */}
          <div
            aria-hidden="true"
            className={`flex items-center justify-center gap-2 ${
              flowBreakerTripped ? 'text-[#DC2626]' : 'text-[#8A8A84]'
            }`}
          >
            <ArrowDown className="h-4 w-4" />
            {flowBreakerTripped && (
              <span className="rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
                Paused
              </span>
            )}
          </div>

          {/* Row 3: Yield + Oracle */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={selectedFlowNode === 'blend'}
              onClick={() => setSelectedFlowNode('blend')}
              className={`min-w-0 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                selectedFlowNode === 'blend'
                  ? 'border-[#111111] bg-[#FAFAF8] ring-1 ring-[#111111]/10'
                  : 'border-[#DCDCD6] bg-white hover:bg-[#FAFAF8]'
              }`}
            >
              <div className="text-xs font-semibold leading-snug text-[#111111]">
                Blend v2.1 + RWAs
              </div>
              <div
                className={`mt-1 font-mono text-[11px] font-semibold tabular-nums ${
                  flowBreakerTripped ? 'text-[#8A8A84]' : 'text-[#065F46]'
                }`}
              >
                {isTestnet
                  ? `7.20% APY${flowBreakerTripped ? ' (paused)' : ''}`
                  : `${blendedApyPct.toFixed(2)}% APY${flowBreakerTripped ? ' (paused)' : ''}`}
              </div>
              {isTestnet && (
                <div className="mt-0.5 font-mono text-[10.5px] tabular-nums text-[#5C5C58]">
                  {liveDeployedXlm.toFixed(2)} XLM deployed
                </div>
              )}
            </button>

            <button
              type="button"
              aria-pressed={selectedFlowNode === 'oracle'}
              onClick={() => setSelectedFlowNode('oracle')}
              className={`min-w-0 rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                flowBreakerTripped
                  ? selectedFlowNode === 'oracle'
                    ? 'border-[#DC2626] bg-[#FEF2F2] ring-1 ring-[#DC2626]/20'
                    : 'border-[#FECACA] bg-[#FEF2F2]'
                  : selectedFlowNode === 'oracle'
                    ? 'border-[#111111] bg-[#FAFAF8] ring-1 ring-[#111111]/10'
                    : 'border-[#DCDCD6] bg-white hover:bg-[#FAFAF8]'
              }`}
            >
              <div className="text-xs font-semibold leading-snug text-[#111111]">
                SEP-40 Oracle Guard
              </div>
              <div className="mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] font-medium tabular-nums">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    isTestnet
                      ? liveOracleSafe
                        ? 'bg-[#059669]'
                        : 'bg-[#DC2626]'
                      : oracle.circuitBreakerTripped
                        ? 'bg-[#DC2626]'
                        : 'bg-[#059669]'
                  }`}
                  aria-hidden="true"
                />
                <span
                  className={
                    isTestnet
                      ? liveOracleSafe
                        ? 'text-[#065F46]'
                        : 'text-[#B91C1C]'
                      : oracle.circuitBreakerTripped
                        ? 'text-[#B91C1C]'
                        : 'text-[#065F46]'
                  }
                >
                  {isTestnet
                    ? `${liveDivergenceBps} bps · ${liveOracleSafe ? 'Healthy' : 'Tripped'}`
                    : `${oracle.currentDeviationBps} bps · ${oracle.circuitBreakerTripped ? 'Tripped' : 'Healthy'}`}
                </span>
              </div>
            </button>
          </div>
        </div>

        {/* Desktop Horizontal SVG Flow */}
        <div className="mt-4 hidden w-full overflow-x-auto md:block">
          <svg
            viewBox="0 0 840 230"
            className="h-auto w-full min-w-[620px] select-none"
            role="group"
            aria-label="MuxSweep interactive money flow diagram"
          >
            <defs>
              <marker
                id="flow-arrow"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5" fill="none" stroke="#C8C7BF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
              <marker
                id="flow-arrow-crimson"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5.5"
                markerHeight="5.5"
                orient="auto"
              >
                <path d="M 1 1.5 L 8.5 5 L 1 8.5" fill="none" stroke="#DC2626" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </marker>
            </defs>

            {/* Connecting Bezier Paths */}
            {/* CCTP -> Omnibus Vault */}
            <path
              d="M 232 62 C 268 62, 268 96, 302 96"
              fill="none"
              stroke="#C8C7BF"
              strokeWidth="1.5"
              markerEnd="url(#flow-arrow)"
            />
            {/* Native Stellar W... -> Omnibus Vault */}
            <path
              d="M 232 168 C 268 168, 268 134, 302 134"
              fill="none"
              stroke="#C8C7BF"
              strokeWidth="1.5"
              markerEnd="url(#flow-arrow)"
            />
            {/* Omnibus Vault -> Blend v2.1 + RWAs (dashed crimson when circuit breaker tripped) */}
            <path
              d="M 536 96 C 570 96, 570 62, 606 62"
              fill="none"
              stroke={flowBreakerTripped ? '#DC2626' : '#C8C7BF'}
              strokeWidth={flowBreakerTripped ? '1.75' : '1.5'}
              strokeDasharray={flowBreakerTripped ? '6 5' : undefined}
              markerEnd={
                flowBreakerTripped ? 'url(#flow-arrow-crimson)' : 'url(#flow-arrow)'
              }
            />
            {/* Omnibus Vault <-> SEP-40 Oracle Guard */}
            <path
              d="M 536 134 C 570 134, 570 168, 606 168"
              fill="none"
              stroke={flowBreakerTripped ? '#DC2626' : '#C8C7BF'}
              strokeWidth="1.5"
              strokeDasharray="4 4"
              markerEnd={
                flowBreakerTripped ? 'url(#flow-arrow-crimson)' : 'url(#flow-arrow)'
              }
            />

            {flowBreakerTripped && (
              <g aria-hidden="true">
                <rect
                  x="547"
                  y="68"
                  width="50"
                  height="18"
                  rx="9"
                  fill="#FEF2F2"
                  stroke="#FECACA"
                  strokeWidth="1"
                />
                <text
                  x="572"
                  y="80"
                  textAnchor="middle"
                  fill="#B91C1C"
                  fontSize="10"
                  fontWeight="600"
                >
                  Paused
                </text>
              </g>
            )}

            {/* Node 1: Left Top — Base / Eth / Arb (CCTP) */}
            <g
              role="button"
              tabIndex={0}
              aria-pressed={selectedFlowNode === 'cctp'}
              aria-label="Inspect Base, Ethereum, and Arbitrum CCTP bridge flow"
              onClick={() => setSelectedFlowNode('cctp')}
              onKeyDown={handleFlowKeyDown('cctp')}
              className="cursor-pointer focus:outline-none [&:focus-visible_rect.node-box]:stroke-[#1D4ED8] [&:focus-visible_rect.node-box]:stroke-[1.75]"
            >
              <rect
                className="node-box"
                x="16"
                y="24"
                width="216"
                height="76"
                rx="10"
                fill={selectedFlowNode === 'cctp' ? '#FAFAF8' : '#FFFFFF'}
                stroke={selectedFlowNode === 'cctp' ? '#111111' : '#DCDCD6'}
                strokeWidth={selectedFlowNode === 'cctp' ? '1.5' : '1'}
              />
              <text x="32" y="54" fill="#111111" fontSize="13" fontWeight="600">
                Base / Eth / Arb (CCTP)
              </text>
              <text x="32" y="76" fill="#5C5C58" fontSize="11.5">
                Domain 6 / 0 / 3 → Domain 27
              </text>
            </g>

            {/* Node 2: Left Bottom — Native Stellar W... */}
            <g
              role="button"
              tabIndex={0}
              aria-pressed={selectedFlowNode === 'stellar'}
              aria-label="Inspect Native Stellar W... virtual deposit accounts"
              onClick={() => setSelectedFlowNode('stellar')}
              onKeyDown={handleFlowKeyDown('stellar')}
              className="cursor-pointer focus:outline-none [&:focus-visible_rect.node-box]:stroke-[#1D4ED8] [&:focus-visible_rect.node-box]:stroke-[1.75]"
            >
              <rect
                className="node-box"
                x="16"
                y="130"
                width="216"
                height="76"
                rx="10"
                fill={selectedFlowNode === 'stellar' ? '#FAFAF8' : '#FFFFFF'}
                stroke={selectedFlowNode === 'stellar' ? '#111111' : '#DCDCD6'}
                strokeWidth={selectedFlowNode === 'stellar' ? '1.5' : '1'}
              />
              <text x="32" y="160" fill="#111111" fontSize="13" fontWeight="600">
                Native Stellar W...
              </text>
              <text x="32" y="182" fill="#5C5C58" fontSize="11.5">
                {accounts.length} CAP-0084 addresses · $0 gas
              </text>
            </g>

            {/* Node 3: Center — Omnibus Vault C... */}
            <g
              role="button"
              tabIndex={0}
              aria-pressed={selectedFlowNode === 'vault'}
              aria-label={`Inspect Omnibus Vault holding ${
                isTestnet ? `${liveManagedXlm.toFixed(2)} XLM` : formatCompactUsd(totalTvlUsdc)
              }`}
              onClick={() => setSelectedFlowNode('vault')}
              onKeyDown={handleFlowKeyDown('vault')}
              className="cursor-pointer focus:outline-none [&:focus-visible_rect.node-box]:stroke-[#1D4ED8] [&:focus-visible_rect.node-box]:stroke-[1.75]"
            >
              <rect
                className="node-box"
                x="304"
                y="62"
                width="232"
                height="106"
                rx="12"
                fill={selectedFlowNode === 'vault' ? '#FAFAF8' : '#FFFFFF'}
                stroke={selectedFlowNode === 'vault' ? '#111111' : '#DCDCD6'}
                strokeWidth={selectedFlowNode === 'vault' ? '1.5' : '1'}
              />
              <text x="322" y="92" fill="#8A8A84" fontSize="10.5" fontWeight="600" letterSpacing="0.06em">
                {isTestnet ? 'LIVE TESTNET VAULT' : 'SHARED TREASURY'}
              </text>
              <text x="322" y="114" fill="#111111" fontSize="14" fontWeight="600">
                Omnibus Vault C...
              </text>
              <text
                x="322"
                y="142"
                fill="#111111"
                fontSize="13"
                fontWeight="600"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {isTestnet ? `${liveManagedXlm.toFixed(2)} XLM` : formatCompactUsd(totalTvlUsdc)}
              </text>
              <text
                x="518"
                y="142"
                textAnchor="end"
                fill="#5C5C58"
                fontSize="11.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                idx {(isTestnet ? liveSharePrice : shareIndex).toFixed(4)}
              </text>
            </g>

            {/* Node 4: Right Top — Blend v2.1 + RWAs */}
            <g
              role="button"
              tabIndex={0}
              aria-pressed={selectedFlowNode === 'blend'}
              aria-label={
                isTestnet
                  ? `Inspect Blend v2.1 and RWAs yield at 7.20% Testnet APY with ${liveDeployedXlm.toFixed(2)} XLM deployed`
                  : `Inspect Blend v2.1 and RWAs yield at ${blendedApyPct.toFixed(2)}% APY`
              }
              onClick={() => setSelectedFlowNode('blend')}
              onKeyDown={handleFlowKeyDown('blend')}
              className="cursor-pointer focus:outline-none [&:focus-visible_rect.node-box]:stroke-[#1D4ED8] [&:focus-visible_rect.node-box]:stroke-[1.75]"
            >
              <rect
                className="node-box"
                x="608"
                y="24"
                width="216"
                height="76"
                rx="10"
                fill={selectedFlowNode === 'blend' ? '#FAFAF8' : '#FFFFFF'}
                stroke={selectedFlowNode === 'blend' ? '#111111' : '#DCDCD6'}
                strokeWidth={selectedFlowNode === 'blend' ? '1.5' : '1'}
              />
              <text x="624" y={isTestnet ? '47' : '54'} fill="#111111" fontSize="13" fontWeight="600">
                Blend v2.1 + RWAs
              </text>
              <text
                x="624"
                y={isTestnet ? '67' : '76'}
                fill={flowBreakerTripped ? '#8A8A84' : '#065F46'}
                fontSize={isTestnet ? '11.5' : '12'}
                fontWeight="600"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {isTestnet
                  ? `7.20% Testnet APY${flowBreakerTripped ? ' (paused)' : ''}`
                  : `${blendedApyPct.toFixed(2)}% APY${flowBreakerTripped ? ' (paused)' : ''}`}
              </text>
              {isTestnet && (
                <text
                  x="624"
                  y="85"
                  fill="#5C5C58"
                  fontSize="10.5"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {liveDeployedXlm.toFixed(2)} XLM deployed
                </text>
              )}
            </g>

            {/* Node 5: Right Bottom — SEP-40 Oracle Guard */}
            <g
              role="button"
              tabIndex={0}
              aria-pressed={selectedFlowNode === 'oracle'}
              aria-label={`Inspect SEP-40 Oracle Guard at ${
                isTestnet ? liveDivergenceBps : oracle.currentDeviationBps
              } bps`}
              onClick={() => setSelectedFlowNode('oracle')}
              onKeyDown={handleFlowKeyDown('oracle')}
              className="cursor-pointer focus:outline-none [&:focus-visible_rect.node-box]:stroke-[#1D4ED8] [&:focus-visible_rect.node-box]:stroke-[1.75]"
            >
              <rect
                className="node-box"
                x="608"
                y="130"
                width="216"
                height="76"
                rx="10"
                fill={
                  flowBreakerTripped
                    ? '#FEF2F2'
                    : selectedFlowNode === 'oracle'
                      ? '#FAFAF8'
                      : '#FFFFFF'
                }
                stroke={
                  flowBreakerTripped
                    ? '#FECACA'
                    : selectedFlowNode === 'oracle'
                      ? '#111111'
                      : '#DCDCD6'
                }
                strokeWidth={selectedFlowNode === 'oracle' ? '1.5' : '1'}
              />
              <text x="624" y="160" fill="#111111" fontSize="13" fontWeight="600">
                SEP-40 Oracle Guard
              </text>
              <circle
                cx="629"
                cy="178"
                r="3.5"
                fill={
                  isTestnet
                    ? liveOracleSafe
                      ? '#059669'
                      : '#DC2626'
                    : oracle.circuitBreakerTripped
                      ? '#DC2626'
                      : '#059669'
                }
              />
              <text
                x="639"
                y="182"
                fill={
                  isTestnet
                    ? liveOracleSafe
                      ? '#065F46'
                      : '#B91C1C'
                    : oracle.circuitBreakerTripped
                      ? '#B91C1C'
                      : '#065F46'
                }
                fontSize="12"
                fontWeight="500"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {isTestnet
                  ? `${liveDivergenceBps} bps · ${liveOracleSafe ? 'Healthy' : 'Tripped'}`
                  : `${oracle.currentDeviationBps} bps${oracle.circuitBreakerTripped ? ' · Tripped' : ' · Healthy'}`}
              </text>
            </g>
          </svg>
        </div>

        {/* Selected Node Plain-English Inspector Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E6E5DF] bg-[#F7F6F3] px-4 py-3">
          <p className="m-0 text-xs leading-relaxed text-[#5C5C58]">
            <span className="font-semibold text-[#111111]">{activeFlowInfo.label}:</span>{' '}
            {activeFlowInfo.description}
          </p>
          <button
            type="button"
            onClick={() => setActiveView(activeFlowInfo.targetView)}
            className="shrink-0 text-xs font-medium text-[#111111] hover:text-[#1D4ED8] cursor-pointer"
          >
            {activeFlowInfo.ctaLabel} →
          </button>
        </div>
      </section>

      {/* Section 4 — Clean 2-Column Split: Chart + Recent Activity */}
      <section className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Balance & Yield Over Time */}
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#111111]">
                {isTestnet ? 'Live Testnet Vault Balance (XLM)' : 'Sandbox Treasury Balance (USD)'}
              </h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                {isTestnet
                  ? 'Verified on-chain Stellar Testnet milestones & live RPC vault balance'
                  : 'Combined simulated omnibus balance across all virtual accounts'}
              </p>
            </div>

            {isTestnet ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 font-mono text-[11px] font-medium text-[#065F46]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                Live RPC · XLM
              </span>
            ) : (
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
            )}
          </div>

          <div className="mt-6 h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              {isTestnet ? (
                <AreaChart
                  data={testnetChartData}
                  margin={{ top: 8, right: 12, left: -4, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="muxsweepTestnetWash" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#059669" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="#059669" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#EFECE6" strokeDasharray="0" vertical={false} />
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
                    domain={[0, Math.max(100, Math.ceil(liveManagedXlm / 25) * 25)]}
                    ticks={liveManagedXlm <= 100 ? [0, 50, 100] : undefined}
                    tick={{ fill: '#8A8A84', fontSize: 11 }}
                    tickFormatter={(value: number) => `${Math.round(value)} XLM`}
                    width={64}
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
                    formatter={(value: number | string) => [
                      `${Number(value).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 5,
                      })} XLM`,
                      'Testnet Vault Balance',
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="balanceXlm"
                    stroke="#065F46"
                    strokeWidth={2}
                    fill="url(#muxsweepTestnetWash)"
                    isAnimationActive={false}
                    activeDot={{ r: 4, fill: '#065F46', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                </AreaChart>
              ) : (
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
              )}
            </ResponsiveContainer>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F0EFEA] pt-3.5 text-xs text-[#8A8A84]">
            <span>
              Share index: {(isTestnet ? liveSharePrice : shareIndex).toFixed(6)}
            </span>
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
        <div className="min-w-0 flex flex-col justify-between rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-5">
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[#111111]">
                  {isTestnet ? 'Recent On-Chain Activity' : 'Recent Activity'}
                </h2>
                <p className="mt-0.5 text-xs text-[#8A8A84]">
                  {isTestnet
                    ? 'Confirmed Stellar Testnet proofs & live session transactions'
                    : 'Latest deposits, bridges, sweeps, and shield checks'}
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Filter recent activity"
                className="inline-flex items-center gap-1 rounded-lg bg-[#F5F4F0] p-1"
              >
                {ACTIVITY_FILTERS.map((tab) => {
                  const active = activityFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActivityFilter(tab.id)}
                      className={`rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-white font-semibold text-[#111111] shadow-xs'
                          : 'font-medium text-[#8A8A84] hover:text-[#111111]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {isTestnet ? (
              recentTestnetEvents.length === 0 ? (
                <p className="mt-6 rounded-lg bg-[#F7F6F3] px-4 py-6 text-center text-xs text-[#8A8A84]">
                  No {activityFilter} Testnet proofs recorded yet.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-[#F0EFEA]">
                  {recentTestnetEvents.map((evt) => {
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
                            {evt.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[#8A8A84]">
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

                        <div className="shrink-0 text-right">
                          {typeof evt.amountXlm === 'number' ? (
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
                              {formatXlmDelta(evt.amountXlm)}
                            </span>
                          ) : (
                            <span
                              className={`text-xs font-medium ${
                                isBlocked ? 'text-[#B91C1C]' : 'text-[#5C5C58]'
                              }`}
                            >
                              {isBlocked ? 'Tripped' : 'Confirmed'}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : recentSandboxEvents.length === 0 ? (
              <p className="mt-6 rounded-lg bg-[#F7F6F3] px-4 py-6 text-center text-xs text-[#8A8A84]">
                No {activityFilter} events recorded yet.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-[#F0EFEA]">
                {recentSandboxEvents.map((evt) => {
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
            )}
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
