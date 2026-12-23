import { VAULT_ID } from '../lib/deployment';
import { encodeMuxedContractAddress } from '../lib/muxedAddress';
import type {
  AssetSymbol,
  CctpStage,
  SandboxAccount,
  SandboxEvent,
  SimulatedTransfer,
  SourceChain,
  YieldSleeve,
} from '../types/treasury';

/**
 * The Sandbox: a simulation that runs in the browser and never contacts Stellar.
 * All names and amounts are sample data. The rules (10% liquid buffer, share price,
 * safety limits, withdrawals while tripped) follow the contracts.
 */

/** Same limits as the deployed OracleGuard. */
export const SANDBOX_LIMITS = {
  divergenceBps: 25,
  depegBps: 50,
  stalenessSecs: 3600,
};
const IDLE_BUFFER = 0.1;

export type TripReason = 'STALE' | 'DIVERGE' | 'DEPEG';
export type AttackScenario = 'spike' | 'depeg' | 'stale';

export interface SandboxFeeds {
  primary: number;
  secondary: number;
  ageSecs: number;
}

export interface SandboxState {
  accounts: SandboxAccount[];
  sharePrice: number;
  deployedUsd: number;
  feeds: SandboxFeeds;
  tripReason: TripReason | null;
  transfers: SimulatedTransfer[];
  events: SandboxEvent[];
  history: { label: string; balanceUsd: number }[];
}

export const SANDBOX_SLEEVES: YieldSleeve[] = [
  { symbol: 'USDC', title: 'USDC lending', description: 'Sample lending-pool sleeve', apyPct: 6.85, weightPct: 48 },
  { symbol: 'YLDS', title: 'YLDS treasury bills', description: 'Sample tokenized T-bill sleeve', apyPct: 5.15, weightPct: 24 },
  { symbol: 'USDT0', title: 'USDT0 lending', description: 'Sample lending-pool sleeve', apyPct: 7.4, weightPct: 16 },
  { symbol: 'MGUSD', title: 'MGUSD reserve', description: 'Sample collateralized-dollar sleeve', apyPct: 5.9, weightPct: 12 },
];

export const SANDBOX_APY_PCT =
  SANDBOX_SLEEVES.reduce((sum, s) => sum + s.apyPct * s.weightPct, 0) / 100;

const HEALTHY_FEEDS: SandboxFeeds = { primary: 0.9999, secondary: 1.0001, ageSecs: 240 };

export const ATTACKS: Record<
  AttackScenario,
  { title: string; description: string; feeds: SandboxFeeds }
> = {
  spike: {
    title: 'Fake price spike',
    description: 'One feed is pushed to $1.184. The other stays at $1.000.',
    feeds: { primary: 1.184, secondary: 1, ageSecs: 30 },
  },
  depeg: {
    title: 'Dollar loses its peg',
    description: 'Both feeds agree, but on $0.982.',
    feeds: { primary: 0.982, secondary: 0.982, ageSecs: 30 },
  },
  stale: {
    title: 'Feeds stop updating',
    description: 'Both prices look normal but are two hours old.',
    feeds: { primary: 1, secondary: 1, ageSecs: 7200 },
  },
};

const bps = (diff: number, base: number) =>
  Math.floor((Math.abs(Math.round(diff * 1e7)) * 10_000) / Math.round(base * 1e7));

/** Same formulas and order as `evaluate_safety` in the OracleGuard contract. */
export function evaluateFeeds(feeds: SandboxFeeds) {
  const divergenceBps = bps(feeds.primary - feeds.secondary, feeds.primary);
  const depegBps = Math.max(bps(feeds.primary - 1, 1), bps(feeds.secondary - 1, 1));
  let reason: TripReason | null = null;
  if (feeds.ageSecs > SANDBOX_LIMITS.stalenessSecs) reason = 'STALE';
  else if (divergenceBps > SANDBOX_LIMITS.divergenceBps) reason = 'DIVERGE';
  else if (depegBps > SANDBOX_LIMITS.depegBps) reason = 'DEPEG';
  return { divergenceBps, depegBps, reason };
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

export const accountValue = (state: SandboxState, account: SandboxAccount) =>
  account.shares * state.sharePrice;

export const totalBalance = (state: SandboxState) =>
  state.accounts.reduce((sum, a) => sum + accountValue(state, a), 0);

export const idleBalance = (state: SandboxState) =>
  Math.max(0, totalBalance(state) - state.deployedUsd);

/** What a sweep would move: everything above the 10% buffer. */
export const sweepableAmount = (state: SandboxState) =>
  Math.max(0, idleBalance(state) - totalBalance(state) * IDLE_BUFFER);

export const oneDayYield = (state: SandboxState) =>
  (state.deployedUsd * SANDBOX_APY_PCT) / 100 / 365;

let eventCounter = 0;
export const nextId = (prefix: string) => `${prefix}-${Date.now()}-${++eventCounter}`;

function withEvent(
  state: SandboxState,
  event: Omit<SandboxEvent, 'id' | 'timestamp'>
): SandboxState {
  return {
    ...state,
    events: [
      { ...event, id: nextId('sim'), timestamp: new Date().toISOString() },
      ...state.events,
    ].slice(0, 50),
  };
}

function withBalancePoint(state: SandboxState): SandboxState {
  return {
    ...state,
    history: [...state.history.slice(0, -1), { label: 'Now', balanceUsd: totalBalance(state) }],
  };
}

function changeShares(
  state: SandboxState,
  muxId: string,
  usd: number
): SandboxState {
  return {
    ...state,
    accounts: state.accounts.map((a) =>
      a.muxId === muxId
        ? {
            ...a,
            shares: Math.max(0, a.shares + usd / state.sharePrice),
            netDeposits: a.netDeposits + usd,
          }
        : a
    ),
  };
}

const autoSweep = (state: SandboxState): SandboxState =>
  state.tripReason ? state : { ...state, deployedUsd: state.deployedUsd + sweepableAmount(state) };

export function deposit(
  state: SandboxState,
  muxId: string,
  usd: number,
  type: 'deposit' | 'bridge' = 'deposit'
): SandboxState {
  const account = state.accounts.find((a) => a.muxId === muxId);
  if (!account || !(usd > 0)) return state;
  return withBalancePoint(
    withEvent(autoSweep(changeShares(state, muxId, usd)), {
      type,
      title: `${type === 'bridge' ? 'Bridged to' : 'Deposit to'} ${account.label}`,
      muxId,
      amountUsd: usd,
    })
  );
}

/** Works whether or not the breaker is tripped, like the contract. */
export function withdraw(state: SandboxState, muxId: string, usd: number): SandboxState {
  const account = state.accounts.find((a) => a.muxId === muxId);
  if (!account || !(usd > 0) || usd > round(accountValue(state, account)) + 0.005) return state;
  const amount = Math.min(usd, accountValue(state, account));
  const fromYield = Math.max(0, amount - idleBalance(state));
  return withBalancePoint(
    withEvent(
      { ...changeShares(state, muxId, -amount), deployedUsd: state.deployedUsd - fromYield },
      { type: 'withdraw', title: `Withdrawal from ${account.label}`, muxId, amountUsd: amount }
    )
  );
}

export function sweep(state: SandboxState): SandboxState {
  if (state.tripReason) {
    return withEvent(state, {
      type: 'sweep',
      title: 'Sweep refused by the safety check',
      blocked: true,
    });
  }
  const amount = sweepableAmount(state);
  if (amount < 0.01) return state;
  return withEvent(
    { ...state, deployedUsd: state.deployedUsd + amount },
    { type: 'sweep', title: 'Idle cash moved to yield', amountUsd: amount }
  );
}

export function harvest(state: SandboxState): SandboxState {
  const earned = oneDayYield(state);
  const total = totalBalance(state);
  if (earned <= 0 || total <= 0) return state;
  return withBalancePoint(
    withEvent(
      {
        ...state,
        sharePrice: state.sharePrice * (1 + earned / total),
        deployedUsd: state.deployedUsd + earned,
      },
      { type: 'harvest', title: 'One day of sample yield added', amountUsd: earned }
    )
  );
}

export function attack(state: SandboxState, scenario: AttackScenario): SandboxState {
  const { feeds, title } = ATTACKS[scenario];
  return withEvent(
    { ...state, feeds, tripReason: evaluateFeeds(feeds).reason },
    { type: 'oracle_trip', title: `${title}: sweeps stopped`, blocked: true }
  );
}

export function resetFeeds(state: SandboxState): SandboxState {
  return withEvent(
    { ...state, feeds: HEALTHY_FEEDS, tripReason: null },
    { type: 'oracle_reset', title: 'Prices restored, sweeps allowed' }
  );
}

export function createAccounts(
  state: SandboxState,
  count: number,
  label: string,
  asset: AssetSymbol
): SandboxState {
  const highest = state.accounts.reduce((max, a) => {
    const id = BigInt(a.muxId);
    return id > max ? id : max;
  }, 0n);
  const created = Array.from({ length: count }, (_, i): SandboxAccount => {
    const muxId = (highest + BigInt(i + 1)).toString();
    return {
      muxId,
      wAddress: encodeMuxedContractAddress(VAULT_ID, muxId),
      label: count > 1 ? `${label} ${i + 1}` : label,
      customerRef: `SAMPLE-${muxId}`,
      asset,
      shares: 0,
      netDeposits: 0,
      createdAt: new Date().toISOString(),
    };
  });
  return withEvent(
    { ...state, accounts: [...created, ...state.accounts] },
    {
      type: 'spawn',
      title: count === 1 ? `Account created: ${label}` : `${count} accounts created`,
    }
  );
}

export const STAGES: CctpStage[] = ['burn', 'attestation', 'forwarder', 'credited'];

export function startTransfer(
  state: SandboxState,
  id: string,
  sourceChain: SourceChain,
  recipientMuxId: string,
  amountUsd: number
): SandboxState {
  const recipient = state.accounts.find((a) => a.muxId === recipientMuxId);
  if (!recipient || !(amountUsd > 0)) return state;
  const transfer: SimulatedTransfer = {
    id,
    sourceChain,
    recipientMuxId,
    recipientLabel: recipient.label,
    amountUsd,
    stage: 'burn',
    createdAt: new Date().toISOString(),
  };
  return { ...state, transfers: [transfer, ...state.transfers].slice(0, 20) };
}

/** Moves a transfer to its next stage and credits the account at the last one. */
export function advanceTransfer(state: SandboxState, id: string): SandboxState {
  const transfer = state.transfers.find((t) => t.id === id);
  if (!transfer || transfer.stage === 'credited') return state;
  const stage = STAGES[STAGES.indexOf(transfer.stage) + 1];
  const next = {
    ...state,
    transfers: state.transfers.map((t) => (t.id === id ? { ...t, stage } : t)),
  };
  return stage === 'credited'
    ? deposit(next, transfer.recipientMuxId, transfer.amountUsd, 'bridge')
    : next;
}

const SEED: [string, string, string, AssetSymbol, number][] = [
  ['100001', 'Northstar Payroll', 'INV-8841', 'USDC', 482_500],
  ['100002', 'Meridian Freight', 'CUST-019', 'USDC', 315_000],
  ['100003', 'Helios Cloud', 'INV-8894', 'YLDS', 274_800],
  ['100004', 'Kestrel Remittance', 'CUST-402', 'USDT0', 198_400],
  ['100005', 'Harbor Billing', 'INV-9012', 'USDC', 162_000],
  ['100006', 'Atlas Commodities', 'CUST-077', 'MGUSD', 129_500],
  ['100007', 'Solstice Vendors', 'INV-9088', 'USDC', 84_250],
  ['100008', 'Cinder API Usage', 'CUST-310', 'USDC', 0],
];

export function createSandbox(): SandboxState {
  const sharePrice = 1.0125;
  const createdAt = new Date().toISOString();
  const accounts = SEED.map(([muxId, label, customerRef, asset, usd]): SandboxAccount => ({
    muxId,
    wAddress: encodeMuxedContractAddress(VAULT_ID, muxId),
    label,
    customerRef,
    asset,
    shares: usd,
    netDeposits: usd,
    createdAt,
  }));
  const state: SandboxState = {
    accounts,
    sharePrice,
    deployedUsd: 0,
    feeds: HEALTHY_FEEDS,
    tripReason: null,
    transfers: [],
    events: [],
    history: [],
  };
  const total = totalBalance(state);
  const growth = [0.54, 0.6, 0.66, 0.72, 0.79, 0.86, 0.93];
  return {
    ...state,
    deployedUsd: total * (1 - IDLE_BUFFER),
    history: [
      ...growth.map((share, i) => ({ label: `Week ${i + 1}`, balanceUsd: total * share })),
      { label: 'Now', balanceUsd: total },
    ],
  };
}
