import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AssetSymbol,
  LiveEvent,
  NavViewId,
  NetworkMode,
  SettlementEventType,
  SourceChain,
  TestnetAccount,
  ToastItem,
  WalletProvider,
  WalletState,
} from '../types/treasury';
import { DEMO_MUX_ID, DEMO_W_ADDRESS, VAULT_ID } from '../lib/deployment';
import { encodeMuxedContractAddress } from '../lib/muxedAddress';
import {
  connectWalletProvider,
  detectVarialExtension,
  DISCONNECTED_WALLET,
  fetchXlmBalance,
  forgetWalletConnection,
  getDemoShop,
  restoreBrowserWallet,
} from '../lib/wallet';
import {
  fetchLatestLedger,
  fetchLiveOracleReport,
  fetchLiveStrategy,
  fetchLiveSubAccount,
  fetchLiveVaultMetrics,
  stroopsToDecimal,
  submitClaim,
  submitCollectHold,
  submitDeposit,
  submitHarvest,
  submitPlaceHold,
  submitReleaseHold,
  submitSweep,
  submitWithdraw,
  type LiveHold,
  type LiveOracleReport,
  type LiveStrategy,
  type LiveSubAccount,
  type LiveTxResult,
  type LiveVaultMetrics,
} from '../lib/sorobanTestnet';
import * as sim from './sandbox';
import { useRoute } from './routes';

const REFRESH_MS = 30_000;
const BRIDGE_STAGE_MS = 1_800;
const ACCOUNTS_KEY = `alcove_accounts_${VAULT_ID}`;
const EVENTS_KEY = `alcove_events_${VAULT_ID}`;

export const MAX_TESTNET_ACCOUNTS = 50;

/** The account of the recorded proof transactions. Visitors can read it but do not own it. */
const PROOF_ACCOUNT: TestnetAccount = {
  muxId: DEMO_MUX_ID,
  wAddress: DEMO_W_ADDRESS,
  label: 'Proof account',
  createdAt: null,
};

export interface LiveState {
  /** `error` means the last refresh failed; older values stay visible. */
  status: 'loading' | 'ready' | 'error';
  updatedAt: number | null;
  ledger: number | null;
  metrics: LiveVaultMetrics | null;
  oracle: LiveOracleReport | null;
  strategy: LiveStrategy | null;
}

export type LiveAction = 'claim' | 'hold' | 'collect' | 'release' | 'deposit' | 'withdraw' | 'sweep' | 'harvest';

interface TreasuryStore {
  activeView: NavViewId;
  setActiveView: (view: NavViewId) => void;
  networkMode: NetworkMode;
  setNetworkMode: (mode: NetworkMode) => void;
  toasts: ToastItem[];
  dismissToast: (id: string) => void;

  /* Live Stellar Testnet */
  live: LiveState;
  refreshLive: () => Promise<void>;
  wallet: WalletState;
  walletModalOpen: boolean;
  setWalletModalOpen: (open: boolean) => void;
  connectWallet: (provider: WalletProvider) => Promise<void>;
  disconnectWallet: () => void;
  testnetAccounts: TestnetAccount[];
  /** Missing while unread; null if the last read failed. */
  liveAccounts: Record<string, LiveSubAccount | null>;
  createTestnetAccounts: (count: number, label: string) => TestnetAccount[];
  liveEvents: LiveEvent[];
  liveTxPending: LiveAction | null;
  liveClaim: (account: TestnetAccount) => Promise<boolean>;
  liveDeposit: (account: TestnetAccount, stroops: bigint) => Promise<boolean>;
  liveWithdraw: (account: TestnetAccount, stroops: bigint) => Promise<boolean>;
  /** Approves up to `stroops` for one order at the demo shop. */
  livePlaceHold: (account: TestnetAccount, stroops: bigint, seconds: number) => Promise<boolean>;
  /** These two act as the demo shop. */
  liveCollectHold: (account: TestnetAccount, hold: LiveHold, stroops: bigint) => Promise<boolean>;
  liveReleaseHold: (account: TestnetAccount, hold: LiveHold) => Promise<boolean>;
  liveSweep: () => Promise<boolean>;
  liveHarvest: () => Promise<boolean>;

  /* Simulation */
  sandbox: sim.SandboxState;
  simCreateAccounts: (count: number, label: string, asset: AssetSymbol) => void;
  simDeposit: (muxId: string, usd: number) => void;
  simWithdraw: (muxId: string, usd: number) => void;
  simSweep: () => void;
  simHarvest: () => void;
  simAttack: (scenario: sim.AttackScenario) => void;
  simResetFeeds: () => void;
  simBridge: (chain: SourceChain, muxId: string, usd: number) => void;
}

const TreasuryContext = createContext<TreasuryStore | null>(null);

function loadList<T>(key: string, isValid: (item: T) => boolean): T[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(parsed) ? (parsed as T[]).filter((item) => item && isValid(item)) : [];
  } catch {
    return [];
  }
}

function saveList(key: string, value: unknown[]): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Rebuilds the address from the ID, so edited storage cannot point deposits elsewhere. */
function loadTestnetAccounts(): TestnetAccount[] {
  return loadList<TestnetAccount>(
    ACCOUNTS_KEY,
    (a) => typeof a.muxId === 'string' && /^[1-9]\d{0,14}$/.test(a.muxId) && a.muxId !== DEMO_MUX_ID
  ).map((a) => ({
    muxId: a.muxId,
    wAddress: encodeMuxedContractAddress(VAULT_ID, a.muxId),
    label: String(a.label ?? '').slice(0, 60) || `Account ${a.muxId}`,
    createdAt: typeof a.createdAt === 'string' ? a.createdAt : null,
  }));
}

/** Random 48-bit ID, so two visitors are very unlikely to pick the same account. */
function randomMuxId(): string {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return ((BigInt(high & 0xffff) << 32n) | BigInt(low) || 1n).toString();
}

export function TreasuryProvider({ children }: { children: ReactNode }) {
  const [activeView, setActiveView] = useRoute();
  const [networkMode, setNetworkMode] = useState<NetworkMode>('testnet');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = sim.nextId('toast');
    setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
    window.setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      toast.tone === 'crimson' ? 9_000 : 5_500
    );
  }, []);

  /* ── Live reads ─────────────────────────────────────────────────────────── */

  const [live, setLive] = useState<LiveState>({
    status: 'loading',
    updatedAt: null,
    ledger: null,
    metrics: null,
    oracle: null,
    strategy: null,
  });

  const refreshProtocol = useCallback(async () => {
    const [ledger, metrics, oracle, strategy] = await Promise.allSettled([
      fetchLatestLedger(),
      fetchLiveVaultMetrics(),
      fetchLiveOracleReport(),
      fetchLiveStrategy(),
    ]);
    setLive((prev) => {
      const ok = [ledger, metrics, oracle, strategy].every((r) => r.status === 'fulfilled');
      return {
        status: ok ? 'ready' : 'error',
        updatedAt: ok ? Date.now() : prev.updatedAt,
        ledger: ledger.status === 'fulfilled' ? ledger.value : prev.ledger,
        metrics: metrics.status === 'fulfilled' ? metrics.value : prev.metrics,
        oracle: oracle.status === 'fulfilled' ? oracle.value : prev.oracle,
        strategy: strategy.status === 'fulfilled' ? strategy.value : prev.strategy,
      };
    });
  }, []);

  const [ownAccounts, setOwnAccounts] = useState<TestnetAccount[]>(loadTestnetAccounts);
  const testnetAccounts = useMemo(() => [...ownAccounts, PROOF_ACCOUNT], [ownAccounts]);
  const [liveAccounts, setLiveAccounts] = useState<Record<string, LiveSubAccount | null>>({});

  const refreshAccounts = useCallback(async (muxIds: string[]) => {
    for (let i = 0; i < muxIds.length; i += 5) {
      const chunk = muxIds.slice(i, i + 5);
      const results = await Promise.allSettled(chunk.map(fetchLiveSubAccount));
      setLiveAccounts((prev) => ({
        ...prev,
        ...Object.fromEntries(
          results.map((r, j) => [chunk[j], r.status === 'fulfilled' ? r.value : null])
        ),
      }));
    }
  }, []);

  const accountIdsRef = useRef<string[]>([]);
  accountIdsRef.current = testnetAccounts.map((a) => a.muxId);
  // Accounts that change without the visitor: a failed read, or an order that can expire.
  const recheckIdsRef = useRef<string[]>([]);
  recheckIdsRef.current = accountIdsRef.current.filter((id) => {
    const state = liveAccounts[id];
    return state === null || (state !== undefined && state.holds.length > 0);
  });

  const refreshLive = useCallback(async () => {
    await Promise.all([refreshProtocol(), refreshAccounts(accountIdsRef.current)]);
  }, [refreshAccounts, refreshProtocol]);

  useEffect(() => {
    if (networkMode !== 'testnet') return;
    void refreshLive();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void refreshProtocol();
      void refreshAccounts(recheckIdsRef.current);
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [networkMode, refreshAccounts, refreshLive, refreshProtocol]);

  /* ── Wallet ─────────────────────────────────────────────────────────────── */

  const [wallet, setWallet] = useState<WalletState>(DISCONNECTED_WALLET);
  const [walletModalOpen, setWalletModalOpen] = useState(false);

  useEffect(() => {
    void detectVarialExtension().then((varialDetected) =>
      setWallet((prev) => ({ ...prev, varialDetected }))
    );
    void restoreBrowserWallet().then((restored) => {
      if (restored) setWallet((prev) => (prev.connected ? prev : { ...prev, ...restored }));
    });
  }, []);

  const connectWallet = useCallback(
    async (provider: WalletProvider) => {
      setWallet((prev) => ({ ...prev, connecting: true, error: null }));
      try {
        const next = await connectWalletProvider(provider);
        setWallet((prev) => ({ ...prev, ...next }));
        setWalletModalOpen(false);
        pushToast({
          tone: 'emerald',
          title: 'Testnet wallet connected',
          description: 'It can sign real Stellar Testnet transactions.',
        });
      } catch (err) {
        const error = err instanceof Error ? err.message : 'The wallet could not be connected.';
        setWallet((prev) => ({ ...prev, connecting: false, error }));
      }
    },
    [pushToast]
  );

  const disconnectWallet = useCallback(() => {
    forgetWalletConnection();
    setWallet((prev) => ({ ...DISCONNECTED_WALLET, varialDetected: prev.varialDetected }));
  }, []);

  /* ── Live writes ────────────────────────────────────────────────────────── */

  const [liveEvents, setLiveEvents] = useState<LiveEvent[]>(() =>
    loadList<LiveEvent>(
      EVENTS_KEY,
      (e) => /^[0-9a-f]{64}$/.test(e.txHash) && Number.isInteger(e.ledger)
    )
  );
  const [liveTxPending, setLiveTxPending] = useState<LiveAction | null>(null);
  const pendingRef = useRef(false);

  const createTestnetAccounts = useCallback(
    (count: number, label: string): TestnetAccount[] => {
      const room = MAX_TESTNET_ACCOUNTS - ownAccounts.length;
      const total = Math.min(count, room);
      if (total <= 0) {
        pushToast({
          tone: 'gold',
          title: 'Account limit reached',
          description: `This page keeps up to ${MAX_TESTNET_ACCOUNTS} accounts per browser. The vault has no such limit.`,
        });
        return [];
      }
      const created = Array.from({ length: total }, (_, i): TestnetAccount => {
        const muxId = randomMuxId();
        return {
          muxId,
          wAddress: encodeMuxedContractAddress(VAULT_ID, muxId),
          label: total > 1 ? `${label} ${i + 1}` : label,
          createdAt: new Date().toISOString(),
        };
      });
      const next = [...created, ...ownAccounts];
      setOwnAccounts(next);
      const saved = saveList(ACCOUNTS_KEY, next);
      void refreshAccounts(created.map((a) => a.muxId));
      pushToast({
        tone: saved ? 'emerald' : 'gold',
        title: total === 1 ? 'Address created' : `${total} addresses created`,
        description: saved
          ? 'Nothing was sent to the network. Claim the address before you share it.'
          : 'This browser blocks storage. Copy the account ID before you close the page.',
      });
      return created;
    },
    [ownAccounts, pushToast, refreshAccounts]
  );

  const runLive = useCallback(
    async (
      action: LiveAction,
      details: { type: SettlementEventType; title: string; muxId?: string; amountXlm?: number },
      submit: () => Promise<LiveTxResult>
    ): Promise<boolean> => {
      if (!wallet.connected || !wallet.publicKey) {
        setWalletModalOpen(true);
        return false;
      }
      if (pendingRef.current) return false;
      pendingRef.current = true;
      setLiveTxPending(action);
      const publicKey = wallet.publicKey;
      try {
        const { txHash, ledger } = await submit();
        const event: LiveEvent = {
          ...details,
          id: txHash,
          timestamp: new Date().toISOString(),
          txHash,
          ledger,
        };
        setLiveEvents((prev) => {
          const next = [event, ...prev].slice(0, 50);
          saveList(EVENTS_KEY, next);
          return next;
        });
        pushToast({
          tone: 'emerald',
          title: `${details.title} confirmed`,
          description: `Stellar Testnet ledger ${ledger.toLocaleString('en-US')}.`,
        });
        return true;
      } catch (err) {
        pushToast({
          tone: 'crimson',
          title: 'Transaction not completed',
          description: err instanceof Error ? err.message : String(err),
        });
        return false;
      } finally {
        pendingRef.current = false;
        setLiveTxPending(null);
        void refreshLive();
        void fetchXlmBalance(publicKey).then((xlmBalance) => {
          if (xlmBalance === null) return;
          setWallet((prev) => (prev.publicKey === publicKey ? { ...prev, xlmBalance } : prev));
        });
      }
    },
    [pushToast, refreshLive, wallet.connected, wallet.publicKey]
  );

  const liveClaim = useCallback(
    (account: TestnetAccount) =>
      runLive('claim', { type: 'claim', title: `Claim of ${account.label}`, muxId: account.muxId }, () =>
        submitClaim(wallet, account.muxId)
      ),
    [runLive, wallet]
  );

  const liveDeposit = useCallback(
    (account: TestnetAccount, stroops: bigint) =>
      runLive(
        'deposit',
        {
          type: 'deposit',
          title: `Deposit to ${account.label}`,
          muxId: account.muxId,
          amountXlm: Number(stroopsToDecimal(stroops)),
        },
        async () => {
          // Read the owner again. If it is not the one shown on screen, somebody claimed the
          // account in the meantime and the money would go to them.
          const { owner } = await fetchLiveSubAccount(account.muxId);
          const shown = liveAccounts[account.muxId]?.owner ?? null;
          if (owner && owner !== wallet.publicKey && owner !== shown) {
            throw new Error('Another wallet has just become the owner of this account. Nothing was sent.');
          }
          return submitDeposit(wallet, account.wAddress, stroops);
        }
      ),
    [liveAccounts, runLive, wallet]
  );

  const liveWithdraw = useCallback(
    (account: TestnetAccount, stroops: bigint) =>
      runLive(
        'withdraw',
        {
          type: 'withdraw',
          title: `Withdrawal from ${account.label}`,
          muxId: account.muxId,
          amountXlm: Number(stroopsToDecimal(stroops)),
        },
        () => submitWithdraw(wallet, account.muxId, stroops)
      ),
    [runLive, wallet]
  );

  const livePlaceHold = useCallback(
    (account: TestnetAccount, stroops: bigint, seconds: number) => {
      const orderId = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9_000_000));
      return runLive(
        'hold',
        {
          type: 'hold',
          title: `Hold for order ${orderId}`,
          muxId: account.muxId,
          amountXlm: Number(stroopsToDecimal(stroops)),
        },
        async () => {
          const shop = await getDemoShop();
          const expiresAt = Math.floor(Date.now() / 1000) + seconds;
          return submitPlaceHold(wallet, account.muxId, shop.publicKey(), orderId, stroops, expiresAt);
        }
      );
    },
    [runLive, wallet]
  );

  const liveCollectHold = useCallback(
    (account: TestnetAccount, hold: LiveHold, stroops: bigint) =>
      runLive(
        'collect',
        {
          type: 'collect',
          title: `Shop collection for order ${hold.orderId}`,
          muxId: account.muxId,
          amountXlm: Number(stroopsToDecimal(stroops)),
        },
        async () => submitCollectHold(await getDemoShop(), account.muxId, hold.orderId, stroops)
      ),
    [runLive]
  );

  const liveReleaseHold = useCallback(
    (account: TestnetAccount, hold: LiveHold) =>
      runLive(
        'release',
        { type: 'release', title: `Cancellation of order ${hold.orderId}`, muxId: account.muxId },
        async () => submitReleaseHold(await getDemoShop(), account.muxId, hold.orderId)
      ),
    [runLive]
  );

  const liveSweep = useCallback(
    () => runLive('sweep', { type: 'sweep', title: 'Sweep' }, () => submitSweep(wallet)),
    [runLive, wallet]
  );

  const liveHarvest = useCallback(
    () => runLive('harvest', { type: 'harvest', title: 'Harvest' }, () => submitHarvest(wallet)),
    [runLive, wallet]
  );

  /* ── Simulation ─────────────────────────────────────────────────────────── */

  const [sandbox, setSandbox] = useState<sim.SandboxState>(sim.createSandbox);
  const timersRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const simulation = useMemo(
    () => ({
      simCreateAccounts: (count: number, label: string, asset: AssetSymbol) =>
        setSandbox((s) => sim.createAccounts(s, count, label, asset)),
      simDeposit: (muxId: string, usd: number) => setSandbox((s) => sim.deposit(s, muxId, usd)),
      simWithdraw: (muxId: string, usd: number) => setSandbox((s) => sim.withdraw(s, muxId, usd)),
      simSweep: () => setSandbox(sim.sweep),
      simHarvest: () => setSandbox(sim.harvest),
      simAttack: (scenario: sim.AttackScenario) => setSandbox((s) => sim.attack(s, scenario)),
      simResetFeeds: () => setSandbox(sim.resetFeeds),
      simBridge: (chain: SourceChain, muxId: string, usd: number) => {
        const id = sim.nextId('transfer');
        setSandbox((s) => sim.startTransfer(s, id, chain, muxId, usd));
        for (let step = 1; step < sim.STAGES.length; step++) {
          const timer = window.setTimeout(() => {
            timersRef.current.delete(timer);
            setSandbox((s) => sim.advanceTransfer(s, id));
          }, step * BRIDGE_STAGE_MS);
          timersRef.current.add(timer);
        }
      },
    }),
    []
  );

  const value: TreasuryStore = {
    activeView,
    setActiveView,
    networkMode,
    setNetworkMode,
    toasts,
    dismissToast,
    live,
    refreshLive,
    wallet,
    walletModalOpen,
    setWalletModalOpen,
    connectWallet,
    disconnectWallet,
    testnetAccounts,
    liveAccounts,
    createTestnetAccounts,
    liveEvents,
    liveTxPending,
    liveClaim,
    liveDeposit,
    liveWithdraw,
    livePlaceHold,
    liveCollectHold,
    liveReleaseHold,
    liveSweep,
    liveHarvest,
    sandbox,
    ...simulation,
  };

  return <TreasuryContext.Provider value={value}>{children}</TreasuryContext.Provider>;
}

export function useTreasury(): TreasuryStore {
  const store = useContext(TreasuryContext);
  if (!store) throw new Error('useTreasury must be used inside TreasuryProvider');
  return store;
}
