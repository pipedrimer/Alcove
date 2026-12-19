import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssetSymbol,
  CctpTransfer,
  NavViewId,
  NetworkMode,
  OracleFeed,
  OracleState,
  ProtocolConfig,
  SettlementEvent,
  ToastItem,
  VirtualAccount,
  WalletProvider,
  WalletState,
  YieldHistoryPoint,
  YieldSleeve,
} from '../types/treasury';
import { DEFAULT_CONTRACT_IDS, encodeMuxedContractAddress } from '../lib/muxedAddress';
import { getDefaultProtocolConfig, treasuryApi } from '../lib/api';
import {
  connectWalletProvider,
  detectVarialExtension,
  disconnectWalletProvider,
  fetchHorizonXlmBalance,
  INITIAL_WALLET_STATE,
} from '../lib/wallet';
import {
  fetchLiveOracleReport,
  fetchLiveSubAccountValues,
  fetchLiveVaultMetrics,
  submitLiveDepositMuxed,
  submitLiveHarvestYield,
  submitLiveSweep,
  type LiveOracleReport,
  type LiveTxResult,
  type LiveVaultMetrics,
} from '../lib/sorobanTestnet';
import { randomHexHash } from '../lib/format';

const LEGACY_DEPLOY_COST_USD = 12.5; // Contract deploy + Soroban rent + trustline sponsorship estimate

interface SeedAccountSpec {
  muxId: string;
  label: string;
  customerRef: string;
  asset: AssetSymbol;
  principalUsdc: number;
  sourceChannel: VirtualAccount['sourceChannel'];
  depositCount: number;
  minutesAgo: number;
}

const INITIAL_SHARE_INDEX = 1.041826;

const SEED_ACCOUNTS: SeedAccountSpec[] = [
  {
    muxId: '1001',
    label: 'Live Testnet Primary Vault #1001',
    customerRef: 'TESTNET-LIVE-1001',
    asset: 'USDC',
    principalUsdc: 0,
    sourceChannel: 'native-stellar',
    depositCount: 1,
    minutesAgo: 2,
  },
  {
    muxId: '100001',
    label: 'Northstar Payroll Escrow',
    customerRef: 'INV-2026-8841',
    asset: 'USDC',
    principalUsdc: 482500,
    sourceChannel: 'cctp-base',
    depositCount: 14,
    minutesAgo: 9,
  },
  {
    muxId: '100002',
    label: 'Meridian Freight Settlement',
    customerRef: 'CUST-MER-019',
    asset: 'USDC',
    principalUsdc: 315000,
    sourceChannel: 'native-stellar',
    depositCount: 9,
    minutesAgo: 22,
  },
  {
    muxId: '100003',
    label: 'Helios Cloud Receivables',
    customerRef: 'INV-2026-8894',
    asset: 'YLDS',
    principalUsdc: 274800,
    sourceChannel: 'cctp-base',
    depositCount: 11,
    minutesAgo: 41,
  },
  {
    muxId: '100004',
    label: 'Kestrel LATAM Remittance Hub',
    customerRef: 'CUST-KES-402',
    asset: 'USDT0',
    principalUsdc: 198400,
    sourceChannel: 'native-stellar',
    depositCount: 27,
    minutesAgo: 64,
  },
  {
    muxId: '100005',
    label: 'Vanguard SaaS Billing Pool',
    customerRef: 'INV-2026-9012',
    asset: 'USDC',
    principalUsdc: 162000,
    sourceChannel: 'cctp-base',
    depositCount: 6,
    minutesAgo: 95,
  },
  {
    muxId: '100006',
    label: 'Atlas Commodity Margin Vault',
    customerRef: 'CUST-ATL-077',
    asset: 'MGUSD',
    principalUsdc: 129500,
    sourceChannel: 'native-stellar',
    depositCount: 4,
    minutesAgo: 140,
  },
  {
    muxId: '100007',
    label: 'Solstice Vendor Clearing #07',
    customerRef: 'INV-2026-9088',
    asset: 'USDC',
    principalUsdc: 84250,
    sourceChannel: 'batch-factory',
    depositCount: 3,
    minutesAgo: 215,
  },
  {
    muxId: '100008',
    label: 'Cinder API Usage Metering',
    customerRef: 'CUST-CIN-310',
    asset: 'USDC',
    principalUsdc: 0,
    sourceChannel: 'batch-factory',
    depositCount: 0,
    minutesAgo: 310,
  },
];

function buildInitialAccounts(contractId: string, shareIndex: number): VirtualAccount[] {
  const now = Date.now();
  return SEED_ACCOUNTS.map((spec) => {
    const wAddress = encodeMuxedContractAddress(contractId, spec.muxId);
    const shares = spec.principalUsdc > 0 ? spec.principalUsdc / shareIndex : 0;
    const accruedYieldUsdc = Number((spec.principalUsdc * 0.0118).toFixed(4));
    const totalValueUsdc = Number((spec.principalUsdc + accruedYieldUsdc).toFixed(4));
    const createdAt = new Date(now - (spec.minutesAgo + 1200) * 60_000).toISOString();
    const lastActivityAt = new Date(now - spec.minutesAgo * 60_000).toISOString();
    return {
      id: `va-${spec.muxId}`,
      muxId: spec.muxId,
      wAddress,
      contractId,
      label: spec.label,
      customerRef: spec.customerRef,
      asset: spec.asset,
      principalUsdc: spec.principalUsdc,
      shares,
      accruedYieldUsdc,
      totalValueUsdc,
      createdAt,
      lastActivityAt,
      status: spec.principalUsdc > 0 || spec.muxId === '1001' ? 'active' : 'idle',
      depositCount: spec.depositCount,
      sourceChannel: spec.sourceChannel,
      deployCostUsd: 0,
    };
  });
}

function buildInitialSleeves(): YieldSleeve[] {
  return [
    {
      id: 'sleeve-blend-usdc',
      symbol: 'USDC',
      name: 'Blend v2.1 Institutional USDC',
      protocol: 'Blend v2.1 Backstop Pool',
      apyBps: 685,
      allocationPct: 48,
      deployedUsdc: 718500,
      liquidityBufferUsdc: 78500,
      shareIndex: INITIAL_SHARE_INDEX,
      riskTier: 'Institutional Grade A',
      contractId: DEFAULT_CONTRACT_IDS.yieldAdapter,
      utilizationPct: 82.4,
    },
    {
      id: 'sleeve-ylds',
      symbol: 'YLDS',
      name: 'Figure YLDS Sovereign T-Bill',
      protocol: 'DeFindex RWA Vault',
      apyBps: 515,
      allocationPct: 24,
      deployedUsdc: 359200,
      liquidityBufferUsdc: 32000,
      shareIndex: 1.03142,
      riskTier: 'Sovereign T-Bill',
      contractId: DEFAULT_CONTRACT_IDS.yldsSleeve,
      utilizationPct: 91.2,
    },
    {
      id: 'sleeve-usdt0',
      symbol: 'USDT0',
      name: 'Omnichain USDT0 Liquidity Pool',
      protocol: 'Blend v2.1 / Soroswap LP',
      apyBps: 740,
      allocationPct: 16,
      deployedUsdc: 239500,
      liquidityBufferUsdc: 24800,
      shareIndex: 1.05218,
      riskTier: 'Omnichain Reserve',
      contractId: DEFAULT_CONTRACT_IDS.usdt0Sleeve,
      utilizationPct: 76.8,
    },
    {
      id: 'sleeve-mgusd',
      symbol: 'MGUSD',
      name: 'MGUSD Overcollateralized Reserve',
      protocol: 'DeFindex Multi-Strategy',
      apyBps: 590,
      allocationPct: 12,
      deployedUsdc: 179600,
      liquidityBufferUsdc: 18400,
      shareIndex: 1.02891,
      riskTier: 'Overcollateralized Pool',
      contractId: DEFAULT_CONTRACT_IDS.mgusdSleeve,
      utilizationPct: 68.5,
    },
  ];
}

function buildHealthyOracleFeeds(): OracleFeed[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'feed-reflector',
      provider: 'Reflector',
      pair: 'USDC / USD',
      priceUsd: 0.9999,
      referenceUsd: 1.0,
      deviationBps: 1,
      updatedAt: now,
      stalenessSec: 4,
      status: 'healthy',
      weightPct: 40,
      contractAddress: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
    },
    {
      id: 'feed-reflector-dex',
      provider: 'RedStone',
      pair: 'USDC / USD',
      priceUsd: 1.0001,
      referenceUsd: 1.0,
      deviationBps: 1,
      updatedAt: now,
      stalenessSec: 3,
      status: 'healthy',
      weightPct: 35,
      contractAddress: 'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP',
    },
    {
      id: 'feed-pyth',
      provider: 'Pyth',
      pair: 'USDC / USD',
      priceUsd: 1.0,
      referenceUsd: 1.0,
      deviationBps: 0,
      updatedAt: now,
      stalenessSec: 2,
      status: 'healthy',
      weightPct: 25,
      contractAddress: 'CB7M2P9Q4R8T1V6X3Z5B9D2F7H0J4L8N1P5R9T2V6X0Z3B7D1F5H9J2K',
    },
  ];
}

function buildInitialOracleState(): OracleState {
  const feeds = buildHealthyOracleFeeds();
  const baseTimes = ['10:00', '10:15', '10:30', '10:45', '11:00', '11:15', '11:30', '11:45'];
  return {
    circuitBreakerTripped: false,
    maxDeviationBps: 150,
    currentDeviationBps: 2,
    feeds,
    attackActive: false,
    attackScenario: null,
    trippedAt: null,
    sweepsHalted: false,
    withdrawalsOpen: true,
    lastCheckAt: new Date().toISOString(),
    protectedCapitalUsdc: 1_665_842,
    telemetry: baseTimes.map((time, idx) => ({
      time,
      reflector: Number((1.0 + (idx % 2 === 0 ? -0.0001 : 0.0001)).toFixed(4)),
      redstone: Number((1.0 + (idx % 3 === 0 ? 0.0002 : -0.0001)).toFixed(4)),
      pyth: 1.0,
      deviationBps: (idx % 3) + 1,
    })),
  };
}

function buildInitialYieldHistory(): YieldHistoryPoint[] {
  const labels = [
    'Day 01',
    'Day 04',
    'Day 07',
    'Day 10',
    'Day 13',
    'Day 16',
    'Day 19',
    'Day 22',
    'Day 25',
    'Day 28',
    'Today',
  ];
  const baseTvl = [
    890_000, 965_000, 1_042_000, 1_118_000, 1_215_000, 1_298_000, 1_385_000, 1_460_000,
    1_528_000, 1_610_000, 1_665_842,
  ];
  const now = Date.now();
  return labels.map((label, i) => {
    const tvlUsdc = baseTvl[i];
    const deployedUsdc = Math.round(tvlUsdc * 0.902);
    const yieldAccruedUsdc = Math.round(6_400 + i * 1_315 + i * i * 32);
    return {
      label,
      timestamp: new Date(now - (labels.length - 1 - i) * 86_400_000).toISOString(),
      tvlUsdc,
      deployedUsdc,
      yieldAccruedUsdc,
      shareIndex: Number((1.018 + i * 0.00238).toFixed(6)),
      apyPct: Number((6.18 + Math.sin(i * 0.6) * 0.24).toFixed(2)),
    };
  });
}

function buildInitialEvents(accounts: VirtualAccount[]): SettlementEvent[] {
  const now = Date.now();
  const northstar = accounts.find((a) => a.muxId === '100001') ?? accounts[0];
  const meridian = accounts.find((a) => a.muxId === '100002') ?? accounts[1] ?? accounts[0];
  const solstice = accounts.find((a) => a.muxId === '100007') ?? accounts[6] ?? accounts[0];
  return [
    {
      id: 'evt-1',
      timestamp: new Date(now - 2 * 60_000).toISOString(),
      type: 'cctp_inbound',
      title: 'CCTP Domain 27 Auto-Settlement',
      subtitle: `Base Sepolia → ${northstar.label} (0 XLM / 0 Trustlines)`,
      amountUsdc: 85_000,
      wAddress: northstar.wAddress,
      muxId: northstar.muxId,
      txHash: randomHexHash(64),
      network: 'sandbox',
      status: 'finalized',
    },
    {
      id: 'evt-2',
      timestamp: new Date(now - 9 * 60_000).toISOString(),
      type: 'sweep',
      title: 'Omnibus Auto-Sweep → Blend v2.1',
      subtitle: 'Single atomic Soroban sweep across 7 funded W... sub-accounts',
      amountUsdc: 142_500,
      txHash: randomHexHash(64),
      network: 'sandbox',
      status: 'finalized',
    },
    {
      id: 'evt-3',
      timestamp: new Date(now - 24 * 60_000).toISOString(),
      type: 'deposit',
      title: 'Native Stellar CAP-0084 Payment',
      subtitle: `${meridian.label} credited via W... mux routing`,
      amountUsdc: 45_000,
      wAddress: meridian.wAddress,
      muxId: meridian.muxId,
      txHash: randomHexHash(64),
      network: 'sandbox',
      status: 'finalized',
    },
    {
      id: 'evt-4',
      timestamp: new Date(now - 52 * 60_000).toISOString(),
      type: 'harvest',
      title: 'Share Index Yield Accrual Harvest',
      subtitle: 'Blend v2.1 + YLDS RWA index updated to 1.041826',
      amountUsdc: 1_284.42,
      txHash: randomHexHash(64),
      network: 'sandbox',
      status: 'finalized',
    },
    {
      id: 'evt-5',
      timestamp: new Date(now - 84 * 60_000).toISOString(),
      type: 'spawn',
      title: 'Zero-Deploy Factory Batch',
      subtitle: 'Provisioned 8 CAP-0084 W... accounts at $0.00 gas (saved $100.00)',
      wAddress: solstice.wAddress,
      muxId: solstice.muxId,
      txHash: randomHexHash(64),
      network: 'sandbox',
      status: 'finalized',
    },
  ];
}

function buildInitialCctpTransfers(accounts: VirtualAccount[]): CctpTransfer[] {
  const now = Date.now();
  const northstar = accounts.find((a) => a.muxId === '100001') ?? accounts[0];
  const helios = accounts.find((a) => a.muxId === '100003') ?? accounts[2] ?? accounts[0];
  return [
    {
      id: 'cctp-seed-1',
      sourceChain: 'Base Sepolia',
      sourceDomain: 6,
      destDomain: 27,
      txHashBase: `0x${randomHexHash(64)}`,
      irisAttestationId: `iris_att_${randomHexHash(16)}`,
      stellarTxHash: randomHexHash(64),
      recipientMuxId: northstar.muxId,
      recipientWAddress: northstar.wAddress,
      recipientLabel: northstar.label,
      amountUsdc: 85_000,
      stage: 'swept',
      progress: 100,
      createdAt: new Date(now - 5 * 60_000).toISOString(),
      completedAt: new Date(now - 2 * 60_000).toISOString(),
      feeUsd: 0.01,
      hookPayloadHex: '0x00000000000186a1',
    },
    {
      id: 'cctp-seed-2',
      sourceChain: 'Base Sepolia',
      sourceDomain: 6,
      destDomain: 27,
      txHashBase: `0x${randomHexHash(64)}`,
      irisAttestationId: `iris_att_${randomHexHash(16)}`,
      stellarTxHash: randomHexHash(64),
      recipientMuxId: helios.muxId,
      recipientWAddress: helios.wAddress,
      recipientLabel: helios.label,
      amountUsdc: 64_800,
      stage: 'swept',
      progress: 100,
      createdAt: new Date(now - 46 * 60_000).toISOString(),
      completedAt: new Date(now - 41 * 60_000).toISOString(),
      feeUsd: 0.01,
      hookPayloadHex: '0x00000000000186a3',
    },
  ];
}

export interface TreasuryContextValue {
  // Navigation & mode
  activeView: NavViewId;
  setActiveView: (view: NavViewId) => void;
  networkMode: NetworkMode;
  setNetworkMode: (mode: NetworkMode) => void;
  apiConnected: boolean;
  testnetLedger: number | null;
  lastSyncedAt: string;
  protocolConfig: ProtocolConfig;
  liveVaultMetrics: LiveVaultMetrics | null;
  liveOracleReport: LiveOracleReport | null;
  liveSubAccountBalancesXlm: Record<string, number>;
  liveTxPending: boolean;
  lastLiveTx: (LiveTxResult & { action: string }) | null;
  refreshLiveVaultMetrics: () => Promise<void>;

  // Wallet
  wallet: WalletState;
  connectWallet: (provider: WalletProvider) => Promise<void>;
  disconnectWallet: () => void;

  // Virtual W... Accounts
  accounts: VirtualAccount[];
  spawnAccounts: (count: number, prefix?: string, asset?: AssetSymbol) => VirtualAccount[];
  depositToAccount: (
    muxId: string,
    amountUsdc: number,
    source?: 'native-stellar' | 'cctp-base'
  ) => void;
  withdrawFromAccount: (muxId: string, amountUsdc: number) => boolean;

  // Cross-chain CCTP Domain 27
  cctpTransfers: CctpTransfer[];
  initiateCctpBridge: (params: {
    recipientMuxId: string;
    amountUsdc: number;
    sourceChain?: CctpTransfer['sourceChain'];
    autoSweep?: boolean;
  }) => CctpTransfer | null;

  // Yield Engine & RWA Sleeves
  yieldSleeves: YieldSleeve[];
  shareIndex: number;
  blendedApyPct: number;
  autoSweepThresholdUsdc: number;
  setAutoSweepThresholdUsdc: (val: number) => void;
  targetYieldAllocationPct: number;
  setTargetYieldAllocationPct: (val: number) => void;
  triggerOmnibusSweep: () => boolean;
  harvestYield: () => number;
  yieldHistory: YieldHistoryPoint[];

  // SEP-40 Oracle Circuit Breaker
  oracle: OracleState;
  simulateYieldBloxAttack: () => void;
  resetOracleCircuitBreaker: () => void;
  setMaxDeviationBps: (bps: number) => void;

  // Aggregated KPIs
  totalTvlUsdc: number;
  totalDeployedUsdc: number;
  totalBufferUsdc: number;
  totalAccruedYieldUsdc: number;
  totalGasSavedUsd: number;

  // Settlement tape & toasts
  events: SettlementEvent[];
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const TreasuryContext = createContext<TreasuryContextValue | null>(null);

export function TreasuryProvider({ children }: { children: React.ReactNode }) {
  const [activeView, setActiveView] = useState<NavViewId>('overview');
  const [networkMode, setNetworkModeState] = useState<NetworkMode>('testnet');
  const [protocolConfig, setProtocolConfig] = useState<ProtocolConfig>(() =>
    getDefaultProtocolConfig('testnet')
  );
  const [apiConnected, setApiConnected] = useState(false);
  const [testnetLedger, setTestnetLedger] = useState<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(() => new Date().toISOString());
  const [liveVaultMetrics, setLiveVaultMetrics] = useState<LiveVaultMetrics | null>(null);
  const [liveOracleReport, setLiveOracleReport] = useState<LiveOracleReport | null>(null);
  const [liveSubAccountBalancesXlm, setLiveSubAccountBalancesXlm] = useState<Record<string, number>>({});
  const [liveTxPending, setLiveTxPending] = useState(false);
  const [lastLiveTx, setLastLiveTx] = useState<(LiveTxResult & { action: string }) | null>(null);

  const [wallet, setWallet] = useState<WalletState>(INITIAL_WALLET_STATE);
  const [shareIndex, setShareIndex] = useState<number>(INITIAL_SHARE_INDEX);
  const [accounts, setAccounts] = useState<VirtualAccount[]>(() =>
    buildInitialAccounts(DEFAULT_CONTRACT_IDS.omnibusVault, INITIAL_SHARE_INDEX)
  );
  const [yieldSleeves, setYieldSleeves] = useState<YieldSleeve[]>(buildInitialSleeves);
  const [autoSweepThresholdUsdc, setAutoSweepThresholdUsdc] = useState<number>(25_000);
  const [targetYieldAllocationPct, setTargetYieldAllocationPct] = useState<number>(90);
  const [yieldHistory, setYieldHistory] = useState<YieldHistoryPoint[]>(buildInitialYieldHistory);
  const [oracle, setOracle] = useState<OracleState>(buildInitialOracleState);
  const [events, setEvents] = useState<SettlementEvent[]>(() =>
    buildInitialEvents(buildInitialAccounts(DEFAULT_CONTRACT_IDS.omnibusVault, INITIAL_SHARE_INDEX))
  );
  const [cctpTransfers, setCctpTransfers] = useState<CctpTransfer[]>(() =>
    buildInitialCctpTransfers(
      buildInitialAccounts(DEFAULT_CONTRACT_IDS.omnibusVault, INITIAL_SHARE_INDEX)
    )
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const nextMuxIdRef = useRef<bigint>(100009n);
  const cctpTimersRef = useRef<number[]>([]);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4400);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const appendEvent = useCallback(
    (evt: Omit<SettlementEvent, 'id' | 'timestamp' | 'network'>) => {
      const full: SettlementEvent = {
        ...evt,
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        network: networkMode,
      };
      setEvents((prev) => [full, ...prev].slice(0, 60));
    },
    [networkMode]
  );

  // Detect Varial extension & probe backend API + Testnet RPC on mount
  useEffect(() => {
    let active = true;
    (async () => {
      const [varialDetected, health, rpc] = await Promise.all([
        detectVarialExtension(),
        treasuryApi.checkHealth(),
        treasuryApi.probeStellarTestnetLedger(),
      ]);
      if (!active) return;
      setWallet((prev) => ({ ...prev, varialDetected }));
      setApiConnected(health.online);
      setLastSyncedAt(new Date().toISOString());
      if (rpc.reachable && rpc.sequence) {
        setTestnetLedger(rpc.sequence);
      } else if (health.latestLedger) {
        setTestnetLedger(health.latestLedger);
      }
      if (health.online && health.contracts) {
        setProtocolConfig((prev) => ({
          ...prev,
          omnibusVaultId: health.contracts?.omnibusVaultId || prev.omnibusVaultId,
          cctpForwarderId: health.contracts?.cctpForwarderId || prev.cctpForwarderId,
          yieldAdapterId: health.contracts?.yieldAdapterId || prev.yieldAdapterId,
          oracleGuardId: health.contracts?.oracleGuardId || prev.oracleGuardId,
          usdcAssetId: health.contracts?.usdcAssetId || prev.usdcAssetId,
        }));
      }
    })();

    return () => {
      active = false;
      cctpTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      cctpTimersRef.current = [];
    };
  }, []);

  // Gentle real-time continuous yield accrual tick (pauses automatically if SEP-40 circuit breaker trips)
  useEffect(() => {
    const interval = window.setInterval(() => {
      setOracle((currentOracle) => {
        if (currentOracle.circuitBreakerTripped) return currentOracle;
        return {
          ...currentOracle,
          lastCheckAt: new Date().toISOString(),
          feeds: currentOracle.feeds.map((f) => ({
            ...f,
            stalenessSec: ((f.stalenessSec + 1) % 6) + 1,
          })),
        };
      });

      if (oracle.circuitBreakerTripped) return;

      // Accrue realistic micro-yield every 2.5s (~6.4% APY)
      const tickYieldFactor = 0.0642 / (365 * 24 * 1440);
      setShareIndex((prev) => Number((prev + tickYieldFactor).toFixed(6)));
      setAccounts((prev) =>
        prev.map((acct) => {
          if (acct.principalUsdc <= 0) return acct;
          const delta = acct.principalUsdc * tickYieldFactor * 18;
          const accruedYieldUsdc = Number((acct.accruedYieldUsdc + delta).toFixed(4));
          return {
            ...acct,
            accruedYieldUsdc,
            totalValueUsdc: Number((acct.principalUsdc + accruedYieldUsdc).toFixed(4)),
          };
        })
      );
    }, 2500);

    return () => window.clearInterval(interval);
  }, [oracle.circuitBreakerTripped]);

  const setNetworkMode = useCallback(
    (mode: NetworkMode) => {
      setNetworkModeState(mode);
      setProtocolConfig((prev) => ({ ...prev, network: mode }));
      pushToast({
        title:
          mode === 'testnet'
            ? 'Switched to Stellar Testnet Mode'
            : 'Switched to Full-Power Sandbox Mode',
        description:
          mode === 'testnet'
            ? 'Connected to Soroban Testnet RPC (Protocol 30) with local simulation safety fallback.'
            : 'Deterministic instant execution enabled across all 6 treasury modules.',
        tone: 'cyan',
      });
    },
    [pushToast]
  );

  const connectWallet = useCallback(
    async (provider: WalletProvider) => {
      setWallet((prev) => ({ ...prev, connecting: true, error: null }));
      const next = await connectWalletProvider(provider);
      setWallet((prev) => ({ ...prev, ...next }));
      if (next.connected) {
        pushToast({
          title:
            next.provider === 'varial'
              ? 'Varial Wallet Connected'
              : next.provider === 'testnet-burner'
                ? 'Live Testnet Wallet Funded (10,000 XLM)'
                : next.provider === 'metamask-stellar'
                  ? 'MetaMask Stellar Snap Connected'
                  : 'Sandbox Demo Signer Active',
          description:
            next.error ||
            (next.provider === 'testnet-burner'
              ? `Funded via Stellar Friendbot (${next.publicKey?.slice(0, 6)}...${next.publicKey?.slice(-4)}). Ready to sign live Testnet transactions!`
              : `Signed in on ${next.network}`),
          tone: next.error ? 'gold' : 'emerald',
        });
      } else if (next.error) {
        pushToast({
          title: 'Wallet Connection Notice',
          description: next.error,
          tone: 'crimson',
        });
      }
    },
    [pushToast]
  );

  const topMuxIdsKey = ['1001', ...accounts.slice(0, 10).map((a) => a.muxId)].join(',');

  const refreshLiveVaultMetrics = useCallback(async () => {
    const muxIds = Array.from(new Set(topMuxIdsKey.split(',').filter(Boolean)));
    const [metrics, oracleReport, subAccountValues] = await Promise.all([
      fetchLiveVaultMetrics(protocolConfig.omnibusVaultId, protocolConfig.rpcUrl),
      fetchLiveOracleReport(protocolConfig.oracleGuardId, protocolConfig.rpcUrl),
      fetchLiveSubAccountValues(protocolConfig.omnibusVaultId, muxIds, protocolConfig.rpcUrl),
    ]);
    if (metrics) {
      setLiveVaultMetrics(metrics);
    }
    if (oracleReport) {
      setLiveOracleReport(oracleReport);
    }
    if (Object.keys(subAccountValues).length > 0) {
      setLiveSubAccountBalancesXlm((prev) => ({ ...prev, ...subAccountValues }));
    }
    if (wallet.connected && wallet.publicKey && wallet.provider !== 'demo') {
      const xlm = await fetchHorizonXlmBalance(wallet.publicKey);
      if (xlm > 0) {
        setWallet((prev) => ({ ...prev, xlmBalance: xlm }));
      }
    }
  }, [
    protocolConfig.omnibusVaultId,
    protocolConfig.oracleGuardId,
    protocolConfig.rpcUrl,
    topMuxIdsKey,
    wallet.connected,
    wallet.provider,
    wallet.publicKey,
  ]);

  useEffect(() => {
    void refreshLiveVaultMetrics();
    const timer = window.setInterval(() => {
      void refreshLiveVaultMetrics();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [refreshLiveVaultMetrics]);

  const disconnectWallet = useCallback(() => {
    void disconnectWalletProvider(wallet.provider);
    setWallet((prev) => ({
      ...prev,
      connected: false,
      provider: null,
      publicKey: null,
      error: null,
    }));
    pushToast({
      title: 'Wallet Disconnected',
      description: 'Read-only treasury inspection mode active.',
      tone: 'cyan',
    });
  }, [pushToast, wallet.provider]);

  const spawnAccounts = useCallback(
    (count: number, prefix = 'Treasury Sub-Account', asset: AssetSymbol = 'USDC') => {
      const clamped = Math.max(1, Math.min(50, count));
      const now = new Date().toISOString();
      const created: VirtualAccount[] = [];

      for (let i = 0; i < clamped; i++) {
        const muxBig = nextMuxIdRef.current;
        nextMuxIdRef.current = muxBig + 1n;
        const muxId = muxBig.toString();
        const wAddress = encodeMuxedContractAddress(protocolConfig.omnibusVaultId, muxBig);
        const seqLabel = clamped === 1 ? prefix : `${prefix} #${muxId.slice(-3)}`;

        created.push({
          id: `va-${muxId}`,
          muxId,
          wAddress,
          contractId: protocolConfig.omnibusVaultId,
          label: seqLabel,
          customerRef: `INV-2026-${muxId.slice(-4)}`,
          asset,
          principalUsdc: 0,
          shares: 0,
          accruedYieldUsdc: 0,
          totalValueUsdc: 0,
          createdAt: now,
          lastActivityAt: now,
          status: 'idle',
          depositCount: 0,
          sourceChannel: 'batch-factory',
          deployCostUsd: 0,
        });
      }

      setAccounts((prev) => [...created, ...prev]);

      const savedUsd = (clamped * LEGACY_DEPLOY_COST_USD).toFixed(2);
      appendEvent({
        type: 'spawn',
        title: `Spawned ${clamped} CAP-0084 W... Account${clamped > 1 ? 's' : ''}`,
        subtitle: `$0.00 gas deployed · Saved $${savedUsd} vs legacy contract-per-user`,
        wAddress: created[0].wAddress,
        muxId: created[0].muxId,
        txHash: randomHexHash(64),
        status: 'finalized',
      });

      pushToast({
        title: `${clamped} Virtual W... Account${clamped > 1 ? 's' : ''} Provisioned`,
        description: `Zero-deploy CAP-0084 StrKey ready. Saved $${savedUsd} in Soroban rent & gas.`,
        tone: 'emerald',
      });

      void treasuryApi.syncSpawn({
        count: clamped,
        prefix,
        asset,
        accounts: created.map((a) => ({ muxId: a.muxId, wAddress: a.wAddress, label: a.label })),
      });

      return created;
    },
    [appendEvent, protocolConfig.omnibusVaultId, pushToast]
  );

  const depositToAccount = useCallback(
    (
      muxId: string,
      amountUsdc: number,
      source: 'native-stellar' | 'cctp-base' = 'native-stellar'
    ) => {
      if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) return;

      // LIVE STELLAR TESTNET EXECUTION PATH
      if (networkMode === 'testnet' && source === 'native-stellar') {
        if (wallet.provider !== 'varial' && wallet.provider !== 'testnet-burner') {
          pushToast({
            title: 'Real Testnet Signer Required',
            description:
              'Open the Wallet menu (top right) to connect Varial or click "Create & Fund Live Testnet Wallet (Friendbot)" to sign a real on-chain deposit.',
            tone: 'gold',
          });
          return;
        }

        const existing = accounts.find((a) => a.muxId === muxId);
        const wAddress =
          existing?.wAddress ?? encodeMuxedContractAddress(protocolConfig.omnibusVaultId, muxId);
        const label = existing?.label ?? `Mux #${muxId}`;

        setLiveTxPending(true);
        pushToast({
          title: `Submitting ${amountUsdc} XLM to Stellar Testnet...`,
          description: `Calling OmnibusVault.deposit_muxed(${wAddress.slice(0, 10)}...${wAddress.slice(-6)})`,
          tone: 'cyan',
        });

        void submitLiveDepositMuxed({
          vaultContractId: protocolConfig.omnibusVaultId,
          toWAddress: wAddress,
          amountXlm: amountUsdc,
          wallet,
          rpcUrl: protocolConfig.rpcUrl,
        })
          .then(async (res) => {
            setLastLiveTx({ ...res, action: `deposit_muxed (${amountUsdc} XLM → #${muxId})` });
            appendEvent({
              type: 'deposit',
              title: `Live Testnet Deposit → ${label}`,
              subtitle: `Confirmed on ledger #${res.ledger ?? 'Testnet'} · ${amountUsdc} XLM routed via W... #${muxId}`,
              amountUsdc,
              wAddress,
              muxId,
              txHash: res.txHash,
              status: 'finalized',
            });
            pushToast({
              title: `Confirmed on Stellar Testnet! (+${amountUsdc} XLM)`,
              description: `Tx ${res.txHash.slice(0, 12)}... confirmed on ledger #${res.ledger ?? 'live'}. Vault metrics refreshed.`,
              tone: 'emerald',
            });
            await refreshLiveVaultMetrics();
          })
          .catch((err) => {
            pushToast({
              title: 'Live Testnet Deposit Failed',
              description: err instanceof Error ? err.message : 'Transaction rejected on Testnet.',
              tone: 'crimson',
            });
          })
          .finally(() => {
            setLiveTxPending(false);
          });
        return;
      }

      const now = new Date().toISOString();
      let target: VirtualAccount | undefined;

      setAccounts((prev) =>
        prev.map((acct) => {
          if (acct.muxId !== muxId) return acct;
          target = acct;
          const principalUsdc = Number((acct.principalUsdc + amountUsdc).toFixed(2));
          const shares = Number((acct.shares + amountUsdc / shareIndex).toFixed(6));
          const totalValueUsdc = Number((principalUsdc + acct.accruedYieldUsdc).toFixed(4));
          return {
            ...acct,
            principalUsdc,
            shares,
            totalValueUsdc,
            lastActivityAt: now,
            status: 'active',
            depositCount: acct.depositCount + 1,
            sourceChannel: source,
          };
        })
      );

      // Update liquidity buffer (or deployed if auto-sweep healthy)
      const autoDeploy = !oracle.circuitBreakerTripped;
      setYieldSleeves((prev) =>
        prev.map((sleeve, idx) => {
          if (idx !== 0) return sleeve;
          const deployPortion = autoDeploy ? amountUsdc * (targetYieldAllocationPct / 100) : 0;
          const bufferPortion = amountUsdc - deployPortion;
          return {
            ...sleeve,
            deployedUsdc: Number((sleeve.deployedUsdc + deployPortion).toFixed(2)),
            liquidityBufferUsdc: Number((sleeve.liquidityBufferUsdc + bufferPortion).toFixed(2)),
          };
        })
      );

      const wAddress =
        target?.wAddress ?? encodeMuxedContractAddress(protocolConfig.omnibusVaultId, muxId);
      const label = target?.label ?? `Mux #${muxId}`;

      appendEvent({
        type: source === 'cctp-base' ? 'cctp_inbound' : 'deposit',
        title:
          source === 'cctp-base'
            ? `CCTP Deposit Settled → ${label}`
            : `Instant Deposit → ${label}`,
        subtitle: autoDeploy
          ? `Routed via W... mux #${muxId} & auto-swept into Blend v2.1`
          : `Credited to W... mux #${muxId} (held in liquid buffer while oracle guard active)`,
        amountUsdc,
        wAddress,
        muxId,
        txHash: randomHexHash(64),
        status: 'finalized',
      });

      pushToast({
        title: `Deposited $${amountUsdc.toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC`,
        description: `Credited to ${label} (Mux #${muxId}) with 0 trustlines required.`,
        tone: 'cyan',
      });

      void treasuryApi.syncDeposit({ muxId, wAddress, amountUsdc, source });
    },
    [
      accounts,
      appendEvent,
      networkMode,
      oracle.circuitBreakerTripped,
      protocolConfig.omnibusVaultId,
      protocolConfig.rpcUrl,
      pushToast,
      refreshLiveVaultMetrics,
      shareIndex,
      targetYieldAllocationPct,
      wallet,
    ]
  );

  const withdrawFromAccount = useCallback(
    (muxId: string, amountUsdc: number): boolean => {
      if (!Number.isFinite(amountUsdc) || amountUsdc <= 0) return false;
      const acct = accounts.find((a) => a.muxId === muxId);
      if (!acct || amountUsdc > acct.totalValueUsdc + 0.001) {
        pushToast({
          title: 'Insufficient Virtual Account Balance',
          description: 'Requested withdrawal exceeds available principal plus accrued yield.',
          tone: 'crimson',
        });
        return false;
      }

      const now = new Date().toISOString();
      const yieldDraw = Math.min(acct.accruedYieldUsdc, amountUsdc);
      const principalDraw = Math.max(0, amountUsdc - yieldDraw);

      setAccounts((prev) =>
        prev.map((item) => {
          if (item.muxId !== muxId) return item;
          const nextPrincipal = Math.max(0, Number((item.principalUsdc - principalDraw).toFixed(2)));
          const nextYield = Math.max(0, Number((item.accruedYieldUsdc - yieldDraw).toFixed(4)));
          const nextTotal = Number((nextPrincipal + nextYield).toFixed(4));
          return {
            ...item,
            principalUsdc: nextPrincipal,
            accruedYieldUsdc: nextYield,
            totalValueUsdc: nextTotal,
            shares: nextPrincipal > 0 ? Number((nextPrincipal / shareIndex).toFixed(6)) : 0,
            lastActivityAt: now,
            status: nextTotal > 0 ? 'active' : 'idle',
          };
        })
      );

      setYieldSleeves((prev) =>
        prev.map((sleeve, idx) => {
          if (idx !== 0) return sleeve;
          const fromBuffer = Math.min(sleeve.liquidityBufferUsdc, amountUsdc);
          const fromDeployed = Math.max(0, amountUsdc - fromBuffer);
          return {
            ...sleeve,
            liquidityBufferUsdc: Math.max(
              0,
              Number((sleeve.liquidityBufferUsdc - fromBuffer).toFixed(2))
            ),
            deployedUsdc: Math.max(0, Number((sleeve.deployedUsdc - fromDeployed).toFixed(2))),
          };
        })
      );

      appendEvent({
        type: 'withdraw',
        title: `Instant Withdrawal ← ${acct.label}`,
        subtitle: oracle.circuitBreakerTripped
          ? 'Unblocked customer redemption verified while sweeps halted by SEP-40 guard'
          : `Redeemed from Omnibus Vault via mux #${muxId}`,
        amountUsdc,
        wAddress: acct.wAddress,
        muxId,
        txHash: randomHexHash(64),
        status: 'finalized',
      });

      pushToast({
        title: `Withdrew $${amountUsdc.toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC`,
        description: oracle.circuitBreakerTripped
          ? 'Emergency liquidity redemption succeeded even with Oracle Circuit Breaker active.'
          : `Disbursed from ${acct.label} in 1 ledger close (~5s).`,
        tone: 'emerald',
      });

      void treasuryApi.syncWithdraw({ muxId, wAddress: acct.wAddress, amountUsdc });
      return true;
    },
    [accounts, appendEvent, oracle.circuitBreakerTripped, pushToast, shareIndex]
  );

  const initiateCctpBridge = useCallback(
    (params: {
      recipientMuxId: string;
      amountUsdc: number;
      sourceChain?: CctpTransfer['sourceChain'];
      autoSweep?: boolean;
    }): CctpTransfer | null => {
      const acct = accounts.find((a) => a.muxId === params.recipientMuxId);
      if (!acct || params.amountUsdc <= 0) return null;

      const sourceChain = params.sourceChain ?? 'Base Sepolia';
      const sourceDomain = sourceChain === 'Base Sepolia' ? 6 : sourceChain === 'Ethereum Sepolia' ? 0 : 3;
      const muxHex = BigInt(acct.muxId).toString(16).padStart(16, '0');
      const id = `cctp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const txHashBase = `0x${randomHexHash(64)}`;
      const irisAttestationId = `iris_att_${randomHexHash(16)}`;

      const transfer: CctpTransfer = {
        id,
        sourceChain,
        sourceDomain,
        destDomain: 27,
        txHashBase,
        irisAttestationId,
        stellarTxHash: null,
        recipientMuxId: acct.muxId,
        recipientWAddress: acct.wAddress,
        recipientLabel: acct.label,
        amountUsdc: params.amountUsdc,
        stage: 'burn',
        progress: 22,
        createdAt: new Date().toISOString(),
        completedAt: null,
        feeUsd: 0.01,
        hookPayloadHex: `0x${muxHex}`,
      };

      setCctpTransfers((prev) => [transfer, ...prev].slice(0, 20));
      pushToast({
        title: `CCTP Burn Broadcast on ${sourceChain}`,
        description: `deposit_for_burn_with_hook → Stellar Domain 27 (Mux #${acct.muxId})`,
        tone: 'cyan',
      });

      void treasuryApi.syncCctp({
        recipientMuxId: acct.muxId,
        recipientWAddress: acct.wAddress,
        amountUsdc: params.amountUsdc,
        sourceChain,
      });

      // Stage 2: Circle Iris Attestation
      const t1 = window.setTimeout(() => {
        setCctpTransfers((prev) =>
          prev.map((item) =>
            item.id === id ? { ...item, stage: 'attestation', progress: 52 } : item
          )
        );
      }, 1500);

      // Stage 3: Stellar CctpForwarder receive_message
      const t2 = window.setTimeout(() => {
        setCctpTransfers((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, stage: 'forwarder', progress: 82, stellarTxHash: randomHexHash(64) }
              : item
          )
        );
      }, 3100);

      // Stage 4: Finalized & Auto-Swept into Blend v2.1
      const t3 = window.setTimeout(() => {
        setCctpTransfers((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  stage: 'swept',
                  progress: 100,
                  completedAt: new Date().toISOString(),
                }
              : item
          )
        );
        depositToAccount(acct.muxId, params.amountUsdc, 'cctp-base');
      }, 4700);

      cctpTimersRef.current.push(t1, t2, t3);
      return transfer;
    },
    [accounts, depositToAccount, pushToast]
  );

  const triggerOmnibusSweep = useCallback((): boolean => {
    if (networkMode === 'testnet' && (wallet.provider === 'varial' || wallet.provider === 'testnet-burner')) {
      setLiveTxPending(true);
      pushToast({
        title: 'Submitting Live sweep_to_yield() to Stellar Testnet...',
        description: `Calling OmnibusVault (${protocolConfig.omnibusVaultId.slice(0, 8)}...)`,
        tone: 'cyan',
      });
      void submitLiveSweep({
        vaultContractId: protocolConfig.omnibusVaultId,
        wallet,
        rpcUrl: protocolConfig.rpcUrl,
      })
        .then(async (res) => {
          setLastLiveTx({ ...res, action: 'sweep_to_yield()' });
          appendEvent({
            type: 'sweep',
            title: 'Live Testnet Omnibus Sweep Executed',
            subtitle: `Confirmed on ledger #${res.ledger ?? 'Testnet'} · Tx ${res.txHash.slice(0, 12)}...`,
            txHash: res.txHash,
            status: 'finalized',
          });
          pushToast({
            title: 'Live Testnet Sweep Confirmed!',
            description: `Tx ${res.txHash.slice(0, 12)}... confirmed on Stellar Testnet.`,
            tone: 'emerald',
          });
          await refreshLiveVaultMetrics();
        })
        .catch((err) => {
          pushToast({
            title: 'Live Testnet Sweep Rejected',
            description: err instanceof Error ? err.message : 'Sweep failed on Testnet.',
            tone: 'crimson',
          });
        })
        .finally(() => setLiveTxPending(false));
      return true;
    }

    if (oracle.circuitBreakerTripped) {
      appendEvent({
        type: 'oracle_trip',
        title: 'Omnibus Sweep Blocked by SEP-40 Guard',
        subtitle: `Oracle deviation ${oracle.currentDeviationBps} bps exceeds ${oracle.maxDeviationBps} bps safety cap`,
        txHash: randomHexHash(64),
        status: 'blocked',
      });
      pushToast({
        title: 'Sweep Halted — Circuit Breaker Active',
        description:
          'SEP-40 Oracle Guard blocked capital deployment to protect against price manipulation.',
        tone: 'crimson',
      });
      return false;
    }

    const totalBuffer = yieldSleeves.reduce((sum, s) => sum + s.liquidityBufferUsdc, 0);
    const totalDeployed = yieldSleeves.reduce((sum, s) => sum + s.deployedUsdc, 0);
    const totalPool = totalBuffer + totalDeployed;
    const desiredDeployed = totalPool * (targetYieldAllocationPct / 100);
    const sweepDelta = Math.max(12_500, Math.round(desiredDeployed - totalDeployed));

    setYieldSleeves((prev) =>
      prev.map((sleeve) => {
        const share = sleeve.allocationPct / 100;
        const move = Math.min(sleeve.liquidityBufferUsdc * 0.75, sweepDelta * share);
        return {
          ...sleeve,
          deployedUsdc: Number((sleeve.deployedUsdc + move).toFixed(2)),
          liquidityBufferUsdc: Math.max(
            4_000,
            Number((sleeve.liquidityBufferUsdc - move).toFixed(2))
          ),
        };
      })
    );

    appendEvent({
      type: 'sweep',
      title: 'Omnibus Atomic Sweep Executed',
      subtitle: `Rebalanced to ${targetYieldAllocationPct}% target yield across Blend v2.1 & RWA sleeves`,
      amountUsdc: sweepDelta,
      txHash: randomHexHash(64),
      status: 'finalized',
    });

    pushToast({
      title: 'Omnibus Sweep Completed',
      description: `Deployed $${sweepDelta.toLocaleString()} across 4 sleeves in 1 Soroban tx.`,
      tone: 'gold',
    });

    void treasuryApi.syncSweep({
      amountUsdc: sweepDelta,
      targetAllocationPct: targetYieldAllocationPct,
    });

    return true;
  }, [
    appendEvent,
    networkMode,
    oracle,
    protocolConfig.omnibusVaultId,
    protocolConfig.rpcUrl,
    pushToast,
    refreshLiveVaultMetrics,
    targetYieldAllocationPct,
    wallet,
    yieldSleeves,
  ]);

  const harvestYield = useCallback((): number => {
    if (networkMode === 'testnet' && (wallet.provider === 'varial' || wallet.provider === 'testnet-burner')) {
      setLiveTxPending(true);
      pushToast({
        title: 'Submitting Live O(1) harvest_yield() to Stellar Testnet...',
        description: `Calling OmnibusVault (${protocolConfig.omnibusVaultId.slice(0, 8)}...)`,
        tone: 'cyan',
      });
      void submitLiveHarvestYield({
        vaultContractId: protocolConfig.omnibusVaultId,
        wallet,
        rpcUrl: protocolConfig.rpcUrl,
      })
        .then(async (res) => {
          setLastLiveTx({ ...res, action: 'harvest_yield()' });
          appendEvent({
            type: 'harvest',
            title: 'Live Testnet O(1) Yield Harvested',
            subtitle: `Confirmed on ledger #${res.ledger ?? 'Testnet'} · share_price_ray updated on-chain`,
            txHash: res.txHash,
            status: 'finalized',
          });
          pushToast({
            title: 'Live Testnet Harvest Confirmed!',
            description: `Tx ${res.txHash.slice(0, 12)}... updated global share_price_ray on-chain.`,
            tone: 'emerald',
          });
          await refreshLiveVaultMetrics();
        })
        .catch((err) => {
          pushToast({
            title: 'Live Testnet Harvest Failed',
            description: err instanceof Error ? err.message : 'Harvest failed on Testnet.',
            tone: 'crimson',
          });
        })
        .finally(() => setLiveTxPending(false));
      return 0;
    }

    if (oracle.circuitBreakerTripped) {
      pushToast({
        title: 'Harvest Paused — Oracle Circuit Breaker Active',
        description: 'Reset oracle consensus before compounding yield into Blend pools.',
        tone: 'crimson',
      });
      return 0;
    }

    const totalPrincipal = accounts.reduce((sum, a) => sum + a.principalUsdc, 0);
    const harvested = Number((totalPrincipal * 0.00145).toFixed(2));
    const nextIndex = Number((shareIndex + 0.00151).toFixed(6));

    setShareIndex(nextIndex);
    setAccounts((prev) =>
      prev.map((acct) => {
        if (acct.principalUsdc <= 0 || totalPrincipal <= 0) return acct;
        const proRata = harvested * (acct.principalUsdc / totalPrincipal);
        const accruedYieldUsdc = Number((acct.accruedYieldUsdc + proRata).toFixed(4));
        return {
          ...acct,
          accruedYieldUsdc,
          totalValueUsdc: Number((acct.principalUsdc + accruedYieldUsdc).toFixed(4)),
        };
      })
    );

    setYieldHistory((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      return [
        ...prev.slice(0, -1),
        {
          ...last,
          yieldAccruedUsdc: Math.round(last.yieldAccruedUsdc + harvested),
          shareIndex: nextIndex,
        },
      ];
    });

    appendEvent({
      type: 'harvest',
      title: 'Blend v2.1 Yield Harvested',
      subtitle: `Share index bumped to ${nextIndex.toFixed(6)} pro-rata across funded W... accounts`,
      amountUsdc: harvested,
      txHash: randomHexHash(64),
      status: 'finalized',
    });

    pushToast({
      title: `Harvested +$${harvested.toLocaleString('en-US', { minimumFractionDigits: 2 })} Yield`,
      description: `Global share index advanced to ${nextIndex.toFixed(6)}.`,
      tone: 'gold',
    });

    return harvested;
  }, [
    accounts,
    appendEvent,
    networkMode,
    oracle.circuitBreakerTripped,
    protocolConfig.omnibusVaultId,
    protocolConfig.rpcUrl,
    pushToast,
    refreshLiveVaultMetrics,
    shareIndex,
    wallet,
  ]);

  const simulateYieldBloxAttack = useCallback(() => {
    const now = new Date().toISOString();
    const timeLabel = new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    });

    setOracle((prev) => ({
      ...prev,
      circuitBreakerTripped: true,
      attackActive: true,
      attackScenario:
        'Feb 2026 YieldBlox-Style Thin-Orderbook Oracle Spoof (+1,840 bps Reflector Skew)',
      currentDeviationBps: 1840,
      trippedAt: now,
      sweepsHalted: true,
      withdrawalsOpen: true,
      lastCheckAt: now,
      feeds: prev.feeds.map((feed) => {
        if (feed.provider === 'Reflector') {
          return {
            ...feed,
            priceUsd: 1.184,
            deviationBps: 1840,
            stalenessSec: 1,
            status: 'tripped',
            updatedAt: now,
          };
        }
        return {
          ...feed,
          priceUsd: feed.provider === 'RedStone' ? 1.0002 : 0.9999,
          deviationBps: feed.provider === 'RedStone' ? 2 : 1,
          status: 'healthy',
          updatedAt: now,
        };
      }),
      telemetry: [
        ...prev.telemetry.slice(-9),
        {
          time: timeLabel,
          reflector: 1.184,
          redstone: 1.0002,
          pyth: 0.9999,
          deviationBps: 1840,
        },
      ],
    }));

    appendEvent({
      type: 'oracle_trip',
      title: 'CIRCUIT BREAKER TRIPPED — YieldBlox Attack Deflected',
      subtitle:
        'Reflector deviated +1,840 bps vs RedStone/Pyth median. Auto-sweeps frozen; customer withdrawals remain 100% open.',
      txHash: randomHexHash(64),
      status: 'blocked',
    });

    pushToast({
      title: 'SEP-40 Circuit Breaker Tripped!',
      description:
        'Detected +1,840 bps oracle manipulation. Sweeps halted; customer withdrawals remain open.',
      tone: 'crimson',
    });

    void treasuryApi.syncOracleAction('simulate-attack', { deviationBps: 1840 });
  }, [appendEvent, pushToast]);

  const resetOracleCircuitBreaker = useCallback(() => {
    const now = new Date().toISOString();
    const timeLabel = new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    });

    setOracle((prev) => ({
      ...prev,
      circuitBreakerTripped: false,
      attackActive: false,
      attackScenario: null,
      currentDeviationBps: 2,
      trippedAt: null,
      sweepsHalted: false,
      withdrawalsOpen: true,
      lastCheckAt: now,
      feeds: buildHealthyOracleFeeds(),
      telemetry: [
        ...prev.telemetry.slice(-9),
        {
          time: timeLabel,
          reflector: 1.0,
          redstone: 1.0001,
          pyth: 1.0,
          deviationBps: 1,
        },
      ],
    }));

    appendEvent({
      type: 'oracle_reset',
      title: 'SEP-40 Oracle Consensus Restored',
      subtitle: 'Reflector, RedStone & Pyth within 2 bps. Omnibus auto-sweeps resumed.',
      txHash: randomHexHash(64),
      status: 'finalized',
    });

    pushToast({
      title: 'Oracle Circuit Breaker Cleared',
      description: 'Multi-oracle median verified within 2 bps tolerance.',
      tone: 'emerald',
    });

    void treasuryApi.syncOracleAction('reset');
  }, [appendEvent, pushToast]);

  const setMaxDeviationBps = useCallback((bps: number) => {
    setOracle((prev) => ({
      ...prev,
      maxDeviationBps: Math.max(25, Math.min(500, bps)),
    }));
  }, []);

  const totalTvlUsdc = useMemo(
    () => accounts.reduce((sum, acct) => sum + acct.totalValueUsdc, 0),
    [accounts]
  );

  const totalAccruedYieldUsdc = useMemo(
    () => accounts.reduce((sum, acct) => sum + acct.accruedYieldUsdc, 0),
    [accounts]
  );

  const totalDeployedUsdc = useMemo(
    () => yieldSleeves.reduce((sum, s) => sum + s.deployedUsdc, 0),
    [yieldSleeves]
  );

  const totalBufferUsdc = useMemo(
    () => yieldSleeves.reduce((sum, s) => sum + s.liquidityBufferUsdc, 0),
    [yieldSleeves]
  );

  const blendedApyPct = useMemo(() => {
    const weighted = yieldSleeves.reduce(
      (sum, s) => sum + (s.apyBps / 100) * (s.allocationPct / 100),
      0
    );
    return Number(weighted.toFixed(2));
  }, [yieldSleeves]);

  const totalGasSavedUsd = useMemo(
    () => Number((accounts.length * LEGACY_DEPLOY_COST_USD).toFixed(2)),
    [accounts.length]
  );

  const value = useMemo<TreasuryContextValue>(
    () => ({
      activeView,
      setActiveView,
      networkMode,
      setNetworkMode,
      apiConnected,
      testnetLedger,
      lastSyncedAt,
      protocolConfig,
      liveVaultMetrics,
      liveOracleReport,
      liveSubAccountBalancesXlm,
      liveTxPending,
      lastLiveTx,
      refreshLiveVaultMetrics,
      wallet,
      connectWallet,
      disconnectWallet,
      accounts,
      spawnAccounts,
      depositToAccount,
      withdrawFromAccount,
      cctpTransfers,
      initiateCctpBridge,
      yieldSleeves,
      shareIndex,
      blendedApyPct,
      autoSweepThresholdUsdc,
      setAutoSweepThresholdUsdc,
      targetYieldAllocationPct,
      setTargetYieldAllocationPct,
      triggerOmnibusSweep,
      harvestYield,
      yieldHistory,
      oracle,
      simulateYieldBloxAttack,
      resetOracleCircuitBreaker,
      setMaxDeviationBps,
      totalTvlUsdc,
      totalDeployedUsdc,
      totalBufferUsdc,
      totalAccruedYieldUsdc,
      totalGasSavedUsd,
      events,
      toasts,
      pushToast,
      dismissToast,
    }),
    [
      activeView,
      networkMode,
      setNetworkMode,
      apiConnected,
      testnetLedger,
      lastSyncedAt,
      protocolConfig,
      liveVaultMetrics,
      liveOracleReport,
      liveSubAccountBalancesXlm,
      liveTxPending,
      lastLiveTx,
      refreshLiveVaultMetrics,
      wallet,
      connectWallet,
      disconnectWallet,
      accounts,
      spawnAccounts,
      depositToAccount,
      withdrawFromAccount,
      cctpTransfers,
      initiateCctpBridge,
      yieldSleeves,
      shareIndex,
      blendedApyPct,
      autoSweepThresholdUsdc,
      targetYieldAllocationPct,
      triggerOmnibusSweep,
      harvestYield,
      yieldHistory,
      oracle,
      simulateYieldBloxAttack,
      resetOracleCircuitBreaker,
      setMaxDeviationBps,
      totalTvlUsdc,
      totalDeployedUsdc,
      totalBufferUsdc,
      totalAccruedYieldUsdc,
      totalGasSavedUsd,
      events,
      toasts,
      pushToast,
      dismissToast,
    ]
  );

  return <TreasuryContext.Provider value={value}>{children}</TreasuryContext.Provider>;
}

export function useTreasury(): TreasuryContextValue {
  const ctx = useContext(TreasuryContext);
  if (!ctx) {
    throw new Error('useTreasury must be used inside <TreasuryProvider>');
  }
  return ctx;
}
