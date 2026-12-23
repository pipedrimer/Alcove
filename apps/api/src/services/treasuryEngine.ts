import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  encodeMuxedContractAddress,
  normalizeMuxedId,
} from '../lib/muxedAddress.js';
import type {
  AccountCategory,
  AssetSleeve,
  AssetSleeveSymbol,
  CctpStage,
  CctpTransfer,
  DepositRail,
  OracleAttackType,
  OracleStatus,
  TreasuryEvent,
  VirtualAccount,
  YieldHistoryPoint,
} from '../types.js';
import { CctpService, type CctpSourceChainKey } from './cctpService.js';
import { StellarService } from './stellarService.js';

interface SleeveInternal {
  symbol: AssetSleeveSymbol;
  name: string;
  protocol: string;
  baseApy: number;
  liveApy: number;
  sharePrice: number;
  idleBalance: number;
  sweptBalance: number;
  riskTier: 'Core' | 'Institutional' | 'RWA';
  color: string;
}

interface AccountRecord {
  id: string;
  muxedId: string;
  label: string;
  category: AccountCategory;
  sleeve: AssetSleeveSymbol;
  wAddress: string;
  vaultContractId: string;
  principal: number;
  shares: number;
  createdAt: string;
  lastActivityAt: string;
  depositCount: number;
  withdrawalCount: number;
  status: 'active' | 'sweeping';
}

const MAX_EVENTS = 150;
const MAX_HISTORY_POINTS = 60;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/** Limits of the OracleGuard contract deployed on Testnet. */
const ORACLE_LIMITS = { divergenceBps: 25, depegBps: 50, stalenessSeconds: 3600 };

const bps = (diff: number, base: number): number =>
  Math.floor((Math.abs(Math.round(diff * 1e7)) * 10_000) / Math.round(base * 1e7));

/** Same formulas and order as the contract, applied to simulated prices. */
function evaluateFeeds(
  primary: number,
  secondary: number,
  ageSeconds: number,
  activeAttack: OracleAttackType | null
): OracleStatus {
  const now = new Date().toISOString();
  const divergenceBps = bps(primary - secondary, primary);
  const depegBps = Math.max(bps(primary - 1, 1), bps(secondary - 1, 1));
  const stale = ageSeconds > ORACLE_LIMITS.stalenessSeconds;
  let reason: string | null = null;
  if (stale) reason = `STALE: prices are ${ageSeconds}s old, the limit is ${ORACLE_LIMITS.stalenessSeconds}s.`;
  else if (divergenceBps > ORACLE_LIMITS.divergenceBps)
    reason = `DIVERGE: the feeds differ by ${divergenceBps} bps, the limit is ${ORACLE_LIMITS.divergenceBps} bps.`;
  else if (depegBps > ORACLE_LIMITS.depegBps)
    reason = `DEPEG: a price is ${depegBps} bps from $1.00, the limit is ${ORACLE_LIMITS.depegBps} bps.`;

  const feed = (name: string, price: number) => ({
    name,
    price,
    depegBps: bps(price - 1, 1),
    ageSeconds,
  });
  return {
    healthy: reason === null,
    circuitBreakerTripped: reason !== null,
    sweepsBlocked: reason !== null,
    withdrawalsOpen: true,
    activeAttack,
    reason: reason ?? 'Both simulated feeds are recent and agree.',
    trippedAt: reason ? now : null,
    divergenceBps,
    maxDivergenceBps: ORACLE_LIMITS.divergenceBps,
    depegBps,
    maxDepegBps: ORACLE_LIMITS.depegBps,
    stalenessSeconds: ageSeconds,
    maxStalenessSeconds: ORACLE_LIMITS.stalenessSeconds,
    feeds: [feed('Simulated feed 1', primary), feed('Simulated feed 2', secondary)],
    lastCheckedAt: now,
  };
}

const HEALTHY_FEEDS = [0.9999, 1.0001, 240] as const;
const ATTACK_FEEDS: Record<OracleAttackType, readonly [number, number, number]> = {
  yieldblox_vwap: [1.184, 1, 30],
  depeg: [0.982, 0.982, 30],
  stale: [1, 1, 7200],
};

export class TreasuryEngine extends EventEmitter {
  private readonly stellar: StellarService;
  private readonly cctp: CctpService;
  private readonly sleeves = new Map<AssetSleeveSymbol, SleeveInternal>();
  private readonly accounts = new Map<string, AccountRecord>(); // keyed by muxedId decimal string
  private readonly events: TreasuryEvent[] = [];
  private readonly yieldHistory: YieldHistoryPoint[] = [];

  private nextAutoMuxedId = 7001n;
  private totalYieldDistributed = 0;
  private sweepCount = 0;
  private harvestCount = 0;
  private lastSweepAt: string | null = null;
  private lastHarvestAt: string | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private tickCounter = 0;

  private oracle: OracleStatus;

  constructor(stellar: StellarService, cctp: CctpService) {
    super();
    this.stellar = stellar;
    this.cctp = cctp;

    this.oracle = evaluateFeeds(...HEALTHY_FEEDS, null);
    this.initSleeves();
    this.seedSampleAccounts();
    this.appendHistoryPoint();

    // Re-encode the W... addresses if config/deployments.json gets a new vault.
    this.stellar.onVaultContractChanged((newVaultContractId) => {
      for (const acc of this.accounts.values()) {
        acc.vaultContractId = newVaultContractId;
        acc.wAddress = encodeMuxedContractAddress(newVaultContractId, acc.muxedId);
      }
    });

    // Real transfers to the deployed vault. They are listed only, not added to simulated balances.
    this.stellar.onMuxedTransfer((tx) => {
      this.recordEvent({
        type: 'stellar_event',
        simulated: false,
        title: `Transfer to the Testnet vault (ledger ${tx.ledger})`,
        description: `${tx.amountXlm.toLocaleString()} XLM${tx.toMuxedId ? ` for account #${tx.toMuxedId}` : ''}.`,
        muxedId: tx.toMuxedId ?? undefined,
        txHash: tx.txHash,
        severity: 'info',
        meta: { ledger: tx.ledger, from: tx.from, to: tx.to },
      });
    });
  }

  private initSleeves(): void {
    const initial: SleeveInternal[] = [
      {
        symbol: 'USDC',
        name: 'Sample USDC lending',
        protocol: 'Sample lending pool',
        baseApy: 7.42,
        liveApy: 7.42,
        sharePrice: 1.041825,
        idleBalance: 88_500,
        sweptBalance: 0,
        riskTier: 'Core',
        color: '#22D3EE',
      },
      {
        symbol: 'USDT0',
        name: 'Sample USDT0 lending',
        protocol: 'Sample lending pool',
        baseApy: 8.18,
        liveApy: 8.18,
        sharePrice: 1.03641,
        idleBalance: 34_000,
        sweptBalance: 0,
        riskTier: 'Institutional',
        color: '#34D399',
      },
      {
        symbol: 'YLDS',
        name: 'Sample YLDS treasury bills',
        protocol: 'Sample T-bill sleeve',
        baseApy: 5.25,
        liveApy: 5.25,
        sharePrice: 1.02895,
        idleBalance: 12_000,
        sweptBalance: 0,
        riskTier: 'RWA',
        color: '#A78BFA',
      },
      {
        symbol: 'MGUSD',
        name: 'Sample MGUSD reserve',
        protocol: 'Sample reserve sleeve',
        baseApy: 5.88,
        liveApy: 5.88,
        sharePrice: 1.03124,
        idleBalance: 18_000,
        sweptBalance: 0,
        riskTier: 'RWA',
        color: '#FBBF24',
      },
    ];

    for (const sleeve of initial) {
      this.sleeves.set(sleeve.symbol, sleeve);
    }
  }

  private seedSampleAccounts(): void {
    const vaultId = this.stellar.getVaultContractId();
    const seeds: Array<{
      muxedId: string;
      label: string;
      category: AccountCategory;
      sleeve: AssetSleeveSymbol;
      principal: number;
      ageHours: number;
      deposits: number;
      withdrawals: number;
    }> = [
      {
        muxedId: '1001',
        label: 'Acme Payroll #1001',
        category: 'Payroll',
        sleeve: 'USDC',
        principal: 485_000,
        ageHours: 240,
        deposits: 14,
        withdrawals: 6,
      },
      {
        muxedId: '1002',
        label: 'LatAm Remittance Corridor #1002',
        category: 'Remittance',
        sleeve: 'USDC',
        principal: 312_500,
        ageHours: 196,
        deposits: 28,
        withdrawals: 19,
      },
      {
        muxedId: '1003',
        label: 'Invoice #INV-2026-884',
        category: 'Escrow',
        sleeve: 'USDC',
        principal: 194_200,
        ageHours: 72,
        deposits: 3,
        withdrawals: 0,
      },
      {
        muxedId: '4020',
        label: 'AI Agent Treasury #4020',
        category: 'AI Agent',
        sleeve: 'YLDS',
        principal: 128_450,
        ageHours: 148,
        deposits: 41,
        withdrawals: 17,
      },
      {
        muxedId: '2048',
        label: 'EuroBridge FX Sleeve #2048',
        category: 'FX Corridor',
        sleeve: 'USDT0',
        principal: 265_000,
        ageHours: 185,
        deposits: 16,
        withdrawals: 9,
      },
      {
        muxedId: '3011',
        label: 'Apex Merchant Settlement #3011',
        category: 'Settlement',
        sleeve: 'USDC',
        principal: 410_800,
        ageHours: 312,
        deposits: 52,
        withdrawals: 24,
      },
      {
        muxedId: '5090',
        label: 'Meridian T-Bill Reserve #5090',
        category: 'RWA Reserve',
        sleeve: 'MGUSD',
        principal: 520_000,
        ageHours: 410,
        deposits: 6,
        withdrawals: 1,
      },
      {
        muxedId: '6104',
        label: 'Kora Africa Payout Pool #6104',
        category: 'Remittance',
        sleeve: 'USDT0',
        principal: 178_600,
        ageHours: 130,
        deposits: 22,
        withdrawals: 14,
      },
    ];

    for (const s of seeds) {
      const sleeve = this.sleeves.get(s.sleeve)!;
      // Grant realistic accrued yield already embedded via slightly lower entry share price
      const entrySharePrice = Math.max(1.0, sleeve.sharePrice - 0.018);
      const shares = s.principal / entrySharePrice;
      const createdAt = new Date(Date.now() - s.ageHours * 3600 * 1000).toISOString();
      const lastActivityAt = new Date(
        Date.now() - Math.floor(s.ageHours / 4) * 60 * 1000
      ).toISOString();

      const wAddress = encodeMuxedContractAddress(vaultId, s.muxedId);
      const record: AccountRecord = {
        id: `acc_${s.muxedId}`,
        muxedId: s.muxedId,
        label: s.label,
        category: s.category,
        sleeve: s.sleeve,
        wAddress,
        vaultContractId: vaultId,
        principal: s.principal,
        shares,
        createdAt,
        lastActivityAt,
        depositCount: s.deposits,
        withdrawalCount: s.withdrawals,
        status: 'active',
      };
      this.accounts.set(s.muxedId, record);
    }

    this.recomputeSleeveBalances();
  }

  private recomputeSleeveBalances(): void {
    for (const sleeve of this.sleeves.values()) {
      let totalBalance = 0;
      for (const acc of this.accounts.values()) {
        if (acc.sleeve === sleeve.symbol) {
          totalBalance += acc.shares * sleeve.sharePrice;
        }
      }
      // Keep idleBalance capped at totalBalance; rest is deployed into yield strategy
      const clampedIdle = Math.min(sleeve.idleBalance, totalBalance);
      sleeve.idleBalance = round2(clampedIdle);
      sleeve.sweptBalance = round2(Math.max(0, totalBalance - clampedIdle));
    }
  }

  private recordEvent(
    input: Omit<TreasuryEvent, 'id' | 'timestamp' | 'simulated'> & { simulated?: false }
  ): TreasuryEvent {
    const event: TreasuryEvent = {
      id: `evt_${crypto.randomBytes(5).toString('hex')}`,
      timestamp: new Date().toISOString(),
      simulated: true,
      ...input,
    };
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }
    this.emit('sse', { event: 'activity', data: event });
    return event;
  }

  private materializeAccount(rec: AccountRecord): VirtualAccount {
    const sleeve = this.sleeves.get(rec.sleeve)!;
    const balance = round2(rec.shares * sleeve.sharePrice);
    const yieldEarned = round2(Math.max(0, balance - rec.principal));
    return {
      id: rec.id,
      muxedId: rec.muxedId,
      label: rec.label,
      category: rec.category,
      sleeve: rec.sleeve,
      wAddress: rec.wAddress,
      vaultContractId: rec.vaultContractId,
      principal: round2(rec.principal),
      shares: round6(rec.shares),
      balance,
      yieldEarned,
      apy: round2(sleeve.liveApy),
      createdAt: rec.createdAt,
      lastActivityAt: rec.lastActivityAt,
      depositCount: rec.depositCount,
      withdrawalCount: rec.withdrawalCount,
      status: rec.status,
    };
  }

  public getAccounts(): VirtualAccount[] {
    return Array.from(this.accounts.values())
      .map((rec) => this.materializeAccount(rec))
      .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  }

  public getAccountByMuxedId(muxedId: string): VirtualAccount | undefined {
    const normalized = normalizeMuxedId(muxedId).toString(10);
    const rec = this.accounts.get(normalized);
    return rec ? this.materializeAccount(rec) : undefined;
  }

  public getSleeves(): AssetSleeve[] {
    this.recomputeSleeveBalances();
    const totalTvl = this.getTotalTvl();
    const counts = new Map<AssetSleeveSymbol, number>();
    for (const acc of this.accounts.values()) {
      counts.set(acc.sleeve, (counts.get(acc.sleeve) || 0) + 1);
    }

    return Array.from(this.sleeves.values()).map((s) => {
      const tvl = round2(s.idleBalance + s.sweptBalance);
      return {
        symbol: s.symbol,
        name: s.name,
        protocol: s.protocol,
        apy: round2(s.liveApy),
        tvl,
        idleBalance: round2(s.idleBalance),
        sweptBalance: round2(s.sweptBalance),
        sharePrice: round6(s.sharePrice),
        accountCount: counts.get(s.symbol) || 0,
        allocationPct: totalTvl > 0 ? round2((tvl / totalTvl) * 100) : 0,
        riskTier: s.riskTier,
        color: s.color,
      };
    });
  }

  public getTotalTvl(): number {
    let total = 0;
    for (const acc of this.accounts.values()) {
      const sleeve = this.sleeves.get(acc.sleeve)!;
      total += acc.shares * sleeve.sharePrice;
    }
    return round2(total);
  }

  public getTotalIdleBalance(): number {
    let total = 0;
    for (const s of this.sleeves.values()) {
      total += s.idleBalance;
    }
    return round2(total);
  }

  public getTotalSweptBalance(): number {
    let total = 0;
    for (const s of this.sleeves.values()) {
      total += s.sweptBalance;
    }
    return round2(total);
  }

  public getWeightedApy(): number {
    let weighted = 0;
    let totalTvl = 0;
    for (const acc of this.accounts.values()) {
      const s = this.sleeves.get(acc.sleeve)!;
      const bal = acc.shares * s.sharePrice;
      weighted += bal * s.liveApy;
      totalTvl += bal;
    }
    return totalTvl > 0 ? round2(weighted / totalTvl) : 7.42;
  }

  public getCompositeSharePrice(): number {
    const usdc = this.sleeves.get('USDC')!;
    return round6(usdc.sharePrice);
  }

  public getOracleStatus(): OracleStatus {
    return {
      ...this.oracle,
      feeds: this.oracle.feeds.map((f) => ({ ...f })),
    };
  }

  public getEvents(limit = 50): TreasuryEvent[] {
    return this.events.slice(0, Math.max(1, Math.min(limit, MAX_EVENTS)));
  }

  public getOverview() {
    const sleeves = this.getSleeves();
    const totalTvl = this.getTotalTvl();
    const totalIdle = this.getTotalIdleBalance();
    const totalSwept = this.getTotalSweptBalance();
    const activeAccounts = this.accounts.size;
    const network = this.stellar.getState();

    return {
      simulated: true,
      omnibusTvl: totalTvl,
      idleLiquidity: totalIdle,
      sweptLiquidity: totalSwept,
      utilizationPct: totalTvl > 0 ? round2((totalSwept / totalTvl) * 100) : 0,
      activeAccounts,
      sharePrice: this.getCompositeSharePrice(),
      weightedApy: this.getWeightedApy(),
      totalYieldDistributed: round2(this.totalYieldDistributed),
      cctpInflows24h: round2(this.cctp.getTotal24hInflows()),
      sweepCount: this.sweepCount,
      harvestCount: this.harvestCount,
      lastSweepAt: this.lastSweepAt,
      lastHarvestAt: this.lastHarvestAt,
      oracle: this.getOracleStatus(),
      sleeves,
      yieldHistory: [...this.yieldHistory],
      cctpTransfers: this.cctp.getTransfers().slice(0, 12),
      network,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Derives 1 to 50 CAP-0084 W... addresses. Nothing is written to Stellar.
   */
  public spawnAccounts(params: {
    count: number;
    prefix?: string;
    category?: AccountCategory;
    sleeve?: AssetSleeveSymbol;
  }): {
    spawned: VirtualAccount[];
    count: number;
    durationMs: number;
    ledgerWrites: 0;
  } {
    const started = performance.now();
    const count = Math.max(1, Math.min(50, Math.floor(params.count)));
    const prefix = (params.prefix || 'Treasury Virtual Vault').trim();
    const category: AccountCategory = params.category || 'Treasury';
    const sleeveSymbol: AssetSleeveSymbol = params.sleeve || 'USDC';
    const vaultId = this.stellar.getVaultContractId();
    const now = new Date().toISOString();

    const spawned: VirtualAccount[] = [];
    for (let i = 0; i < count; i++) {
      while (this.accounts.has(this.nextAutoMuxedId.toString(10))) {
        this.nextAutoMuxedId += 1n;
      }
      const muxedId = this.nextAutoMuxedId.toString(10);
      this.nextAutoMuxedId += 1n;

      const wAddress = encodeMuxedContractAddress(vaultId, muxedId);
      const record: AccountRecord = {
        id: `acc_${muxedId}`,
        muxedId,
        label: `${prefix} #${muxedId}`,
        category,
        sleeve: sleeveSymbol,
        wAddress,
        vaultContractId: vaultId,
        principal: 0,
        shares: 0,
        createdAt: now,
        lastActivityAt: now,
        depositCount: 0,
        withdrawalCount: 0,
        status: 'active',
      };
      this.accounts.set(muxedId, record);
      spawned.push(this.materializeAccount(record));
    }

    const durationMs = Math.max(0.1, Math.round((performance.now() - started) * 100) / 100);

    this.recordEvent({
      type: 'account_spawned',
      title:
        count === 1
          ? `Address created: ${spawned[0].label}`
          : `${count} W... addresses created`,
      description: 'Computed locally. Nothing was written to Stellar.',
      asset: sleeveSymbol,
      muxedId: spawned[0].muxedId,
      wAddress: spawned[0].wAddress,
      severity: 'success',
      meta: { count, durationMs, sleeve: sleeveSymbol },
    });

    this.emit('sse', {
      event: 'accounts_updated',
      data: { action: 'spawn', count, accounts: spawned },
    });

    return {
      spawned,
      count,
      durationMs,
      ledgerWrites: 0,
    };
  }

  /**
   * Simulated deposit.
   */
  public deposit(params: {
    muxedId: string;
    amount: number;
    rail: DepositRail;
    autoSweep?: boolean;
  }): {
    account: VirtualAccount;
    sharesMinted: number;
    sharePrice: number;
    swept: boolean;
    note: string;
  } {
    const normalizedId = normalizeMuxedId(params.muxedId).toString(10);
    const rec = this.accounts.get(normalizedId);
    if (!rec) {
      throw Object.assign(new Error(`Virtual account muxed_id #${normalizedId} not found`), {
        statusCode: 404,
      });
    }

    const sleeve = this.sleeves.get(rec.sleeve)!;
    const sharesMinted = params.amount / sleeve.sharePrice;
    const now = new Date().toISOString();

    rec.principal += params.amount;
    rec.shares += sharesMinted;
    rec.depositCount += 1;
    rec.lastActivityAt = now;

    // By default, deposit enters omnibus idle buffer unless autoSweep is requested and oracle is healthy
    const shouldAutoSweep = Boolean(params.autoSweep) && !this.oracle.circuitBreakerTripped;
    if (shouldAutoSweep) {
      sleeve.sweptBalance = round2(sleeve.sweptBalance + params.amount);
    } else {
      sleeve.idleBalance = round2(sleeve.idleBalance + params.amount);
    }
    this.recomputeSleeveBalances();

    const account = this.materializeAccount(rec);
    const railLabel =
      params.rail === 'native_w'
        ? 'Simulated Stellar deposit'
        : params.rail === 'cctp_base'
          ? 'Simulated bridge from Base Sepolia'
          : 'Simulated bridge from Ethereum Sepolia';

    const note = shouldAutoSweep
      ? `Credited ${sharesMinted.toFixed(4)} vault shares and auto-swept to ${sleeve.protocol}.`
      : this.oracle.circuitBreakerTripped
        ? `Credited ${sharesMinted.toFixed(4)} vault shares; kept liquid while the breaker is tripped.`
        : `Credited ${sharesMinted.toFixed(4)} vault shares and kept liquid until the next sweep.`;

    this.recordEvent({
      type: 'deposit',
      title: `Deposit +$${params.amount.toLocaleString()} -> ${rec.label}`,
      description: `${railLabel} credited to ${rec.wAddress.slice(0, 12)}... (${note})`,
      amount: params.amount,
      asset: rec.sleeve,
      muxedId: rec.muxedId,
      wAddress: rec.wAddress,
      severity: 'success',
      meta: { rail: params.rail, sharesMinted: round6(sharesMinted), swept: shouldAutoSweep },
    });

    this.emit('sse', {
      event: 'accounts_updated',
      data: { action: 'deposit', account },
    });

    return {
      account,
      sharesMinted: round6(sharesMinted),
      sharePrice: round6(sleeve.sharePrice),
      swept: shouldAutoSweep,
      note,
    };
  }

  /**
   * Simulated withdrawal. Like the contract, it does not check the breaker.
   */
  public withdraw(params: {
    muxedId: string;
    amount: number;
    destination: string;
  }): {
    account: VirtualAccount;
    amountWithdrawn: number;
    sharesBurned: number;
    destination: string;
    circuitBreakerActive: boolean;
  } {
    const normalizedId = normalizeMuxedId(params.muxedId).toString(10);
    const rec = this.accounts.get(normalizedId);
    if (!rec) {
      throw Object.assign(new Error(`Virtual account muxed_id #${normalizedId} not found`), {
        statusCode: 404,
      });
    }

    const sleeve = this.sleeves.get(rec.sleeve)!;
    const currentBalance = rec.shares * sleeve.sharePrice;
    if (params.amount > currentBalance + 0.005) {
      throw Object.assign(
        new Error(
          `Insufficient balance in ${rec.label}: requested $${params.amount.toLocaleString()}, available $${round2(currentBalance).toLocaleString()}`
        ),
        { statusCode: 400 }
      );
    }

    const actualWithdraw = Math.min(params.amount, currentBalance);
    const sharesBurned = actualWithdraw / sleeve.sharePrice;
    const proportion = currentBalance > 0 ? actualWithdraw / currentBalance : 1;

    rec.shares = Math.max(0, rec.shares - sharesBurned);
    rec.principal = Math.max(0, rec.principal * (1 - proportion));
    rec.withdrawalCount += 1;
    rec.lastActivityAt = new Date().toISOString();

    // Use liquid money first, then the sleeve
    if (sleeve.idleBalance >= actualWithdraw) {
      sleeve.idleBalance = round2(sleeve.idleBalance - actualWithdraw);
    } else {
      const remainder = actualWithdraw - sleeve.idleBalance;
      sleeve.idleBalance = 0;
      sleeve.sweptBalance = round2(Math.max(0, sleeve.sweptBalance - remainder));
    }
    this.recomputeSleeveBalances();

    const account = this.materializeAccount(rec);
    const circuitBreakerActive = this.oracle.circuitBreakerTripped;

    this.recordEvent({
      type: 'withdraw',
      title: circuitBreakerActive
        ? `Withdraw -$${round2(actualWithdraw).toLocaleString()} while tripped <- ${rec.label}`
        : `Withdraw -$${round2(actualWithdraw).toLocaleString()} <- ${rec.label}`,
      description: `Simulated: ${sharesBurned.toFixed(4)} shares redeemed to ${params.destination.slice(0, 14)}...`,
      amount: round2(actualWithdraw),
      asset: rec.sleeve,
      muxedId: rec.muxedId,
      wAddress: rec.wAddress,
      severity: circuitBreakerActive ? 'warning' : 'info',
      meta: {
        destination: params.destination,
        sharesBurned: round6(sharesBurned),
        circuitBreakerActive,
      },
    });

    this.emit('sse', {
      event: 'accounts_updated',
      data: { action: 'withdraw', account },
    });

    return {
      account,
      amountWithdrawn: round2(actualWithdraw),
      sharesBurned: round6(sharesBurned),
      destination: params.destination,
      circuitBreakerActive,
    };
  }

  /**
   * Simulates a CCTP transfer to a W... account.
   */
  public initiateCctpTransfer(params: {
    sourceChain: CctpSourceChainKey;
    muxedId: string;
    amount: number;
    sourceTxHash?: string;
  }): CctpTransfer {
    const normalizedId = normalizeMuxedId(params.muxedId).toString(10);
    const rec = this.accounts.get(normalizedId);
    if (!rec) {
      throw Object.assign(new Error(`Virtual account muxed_id #${normalizedId} not found`), {
        statusCode: 404,
      });
    }

    const forwarder = this.stellar.getCctpForwarderContractId();
    const transfer = this.cctp.initiateBridge({
      sourceChain: params.sourceChain,
      muxedId: rec.muxedId,
      accountLabel: rec.label,
      wAddress: rec.wAddress,
      amount: params.amount,
      cctpForwarder: forwarder,
      sourceTxHash: params.sourceTxHash,
      onStageUpdate: (updatedTransfer, stage: CctpStage, detail: string) => {
        this.recordEvent({
          type: 'cctp_stage',
          title: `Simulated bridge: ${stage.replace(/_/g, ' ')}`,
          description: `${updatedTransfer.accountLabel} ($${updatedTransfer.amount.toLocaleString()} USDC): ${detail}`,
          amount: updatedTransfer.amount,
          asset: 'USDC',
          muxedId: updatedTransfer.muxedId,
          wAddress: updatedTransfer.wAddress,
          severity:
            stage === 'swept' && this.oracle.circuitBreakerTripped
              ? 'warning'
              : 'info',
          meta: { transferId: updatedTransfer.id, stage },
        });

        this.emit('sse', {
          event: 'cctp_update',
          data: updatedTransfer,
        });
      },
      onMintedAndSweep: (t) => {
        const rail: DepositRail =
          t.sourceChain === 'ethereum_sepolia' ? 'cctp_eth' : 'cctp_base';
        const res = this.deposit({
          muxedId: t.muxedId,
          amount: t.amount,
          rail,
          autoSweep: true,
        });
        return {
          swept: res.swept,
          reason: res.swept
            ? `Simulated sweep of $${t.amount.toLocaleString()}.`
            : 'Credited and kept liquid because the simulated breaker is tripped.',
        };
      },
    });

    this.recordEvent({
      type: 'cctp_initiated',
      title: `Simulated bridge started ($${params.amount.toLocaleString()} USDC)`,
      description: `For ${rec.label} (#${rec.muxedId}). No USDC is moved.`,
      amount: params.amount,
      asset: 'USDC',
      muxedId: rec.muxedId,
      wAddress: rec.wAddress,
      severity: 'info',
      meta: {
        transferId: transfer.id,
        sourceChain: params.sourceChain,
        hookDataHex: transfer.hookDataHex,
      },
    });

    this.emit('sse', {
      event: 'cctp_update',
      data: transfer,
    });

    return transfer;
  }

  /** Replaces the simulated prices and runs the contract's checks on them. */
  public simulateOracleAttack(type: OracleAttackType): OracleStatus {
    this.oracle = evaluateFeeds(...ATTACK_FEEDS[type], type);

    this.recordEvent({
      type: 'oracle_tripped',
      title: `Simulated breaker tripped (${type})`,
      description: this.oracle.reason,
      severity: 'danger',
      meta: {
        attackType: type,
        divergenceBps: this.oracle.divergenceBps,
        stalenessSeconds: this.oracle.stalenessSeconds,
      },
    });

    this.emit('sse', { event: 'oracle_update', data: this.getOracleStatus() });
    return this.getOracleStatus();
  }

  public resetOracle(): OracleStatus {
    this.oracle = evaluateFeeds(...HEALTHY_FEEDS, null);

    this.recordEvent({
      type: 'oracle_reset',
      title: 'Simulated prices restored',
      description: this.oracle.reason,
      severity: 'success',
    });

    this.emit('sse', { event: 'oracle_update', data: this.getOracleStatus() });
    return this.getOracleStatus();
  }

  /** Simulated sweep. Refused while the breaker is tripped. */
  public sweep(): {
    sweptAmount: number;
    sleevesSwept: Array<{ symbol: AssetSleeveSymbol; amount: number; protocol: string }>;
    sweepCount: number;
  } {
    if (this.oracle.circuitBreakerTripped) {
      this.recordEvent({
        type: 'oracle_tripped',
        title: 'Simulated sweep refused',
        description: this.oracle.reason,
        severity: 'danger',
        meta: { blocked: true, attackType: this.oracle.activeAttack },
      });

      throw Object.assign(
        new Error(
          `Sweep refused. ${this.oracle.reason}`
        ),
        {
          statusCode: 423,
          code: 'ORACLE_CIRCUIT_BREAKER_TRIPPED',
          oracle: this.getOracleStatus(),
        }
      );
    }

    const sleevesSwept: Array<{
      symbol: AssetSleeveSymbol;
      amount: number;
      protocol: string;
    }> = [];
    let totalSwept = 0;

    for (const sleeve of this.sleeves.values()) {
      if (sleeve.idleBalance > 0) {
        const amt = round2(sleeve.idleBalance);
        sleeve.sweptBalance = round2(sleeve.sweptBalance + amt);
        sleeve.idleBalance = 0;
        totalSwept += amt;
        sleevesSwept.push({
          symbol: sleeve.symbol,
          amount: amt,
          protocol: sleeve.protocol,
        });
      }
    }

    totalSwept = round2(totalSwept);
    this.sweepCount += 1;
    this.lastSweepAt = new Date().toISOString();

    this.recordEvent({
      type: 'sweep',
      title:
        totalSwept > 0
          ? `Simulated sweep: $${totalSwept.toLocaleString()}`
          : 'Simulated sweep: nothing to move',
      description: 'Idle sample balances moved to the sample sleeves.',
      amount: totalSwept,
      asset: 'USDC',
      severity: 'success',
      meta: { sleevesSwept },
    });

    this.emit('sse', {
      event: 'overview_update',
      data: this.getOverview(),
    });

    return {
      sweptAmount: totalSwept,
      sleevesSwept,
      sweepCount: this.sweepCount,
    };
  }

  /** Adds six hours of sample yield by raising each sleeve's share price once. */
  public harvest(): {
    harvestedYield: number;
    accountsCredited: number;
    newSharePrice: number;
    harvestCount: number;
  } {
    let totalHarvested = 0;

    for (const sleeve of this.sleeves.values()) {
      const deployed = sleeve.sweptBalance;
      if (deployed <= 0) continue;
      const yieldAmt = (deployed * (sleeve.liveApy / 100)) * (6 / 8760);
      let totalShares = 0;
      for (const acc of this.accounts.values()) {
        if (acc.sleeve === sleeve.symbol) {
          totalShares += acc.shares;
        }
      }
      if (totalShares > 0 && yieldAmt > 0) {
        sleeve.sharePrice += yieldAmt / totalShares;
        sleeve.sweptBalance = round2(sleeve.sweptBalance + yieldAmt);
        totalHarvested += yieldAmt;
      }
    }

    totalHarvested = round2(totalHarvested);
    this.totalYieldDistributed = round2(this.totalYieldDistributed + totalHarvested);
    this.harvestCount += 1;
    this.lastHarvestAt = new Date().toISOString();

    this.appendHistoryPoint();

    this.recordEvent({
      type: 'harvest',
      title: `Simulated harvest: +$${totalHarvested.toLocaleString()}`,
      description: 'Six hours of sample yield added through the share price.',
      amount: totalHarvested,
      asset: 'USDC',
      severity: 'success',
      meta: {
        accountsCredited: this.accounts.size,
        newSharePrice: this.getCompositeSharePrice(),
      },
    });

    this.emit('sse', {
      event: 'overview_update',
      data: this.getOverview(),
    });

    return {
      harvestedYield: totalHarvested,
      accountsCredited: this.accounts.size,
      newSharePrice: this.getCompositeSharePrice(),
      harvestCount: this.harvestCount,
    };
  }

  private appendHistoryPoint(): void {
    const now = new Date();
    this.yieldHistory.push({
      timestamp: now.toISOString(),
      label: now.toISOString().slice(11, 19),
      tvl: this.getTotalTvl(),
      sharePrice: this.getCompositeSharePrice(),
      apy: this.getWeightedApy(),
      cumulativeYield: round2(this.totalYieldDistributed),
    });
    if (this.yieldHistory.length > MAX_HISTORY_POINTS) {
      this.yieldHistory.shift();
    }
  }

  /**
   * Once a second, adds one second of sample yield and sends the totals to SSE clients.
   */
  public startTickLoop(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      this.tickCounter += 1;
      const nowIso = new Date().toISOString();
      let tickYield = 0;

      for (const sleeve of this.sleeves.values()) {
        const perSecRate = sleeve.liveApy / 100 / (365 * 24 * 3600);
        if (sleeve.sweptBalance > 0) {
          const delta = sleeve.sweptBalance * perSecRate;
          let totalShares = 0;
          for (const acc of this.accounts.values()) {
            if (acc.sleeve === sleeve.symbol) {
              totalShares += acc.shares;
            }
          }
          if (totalShares > 0) {
            sleeve.sharePrice += delta / totalShares;
            sleeve.sweptBalance += delta;
            tickYield += delta;
          }
        }
      }

      if (tickYield > 0) {
        this.totalYieldDistributed += tickYield;
      }

      this.oracle.lastCheckedAt = nowIso;

      if (this.tickCounter % 15 === 0) {
        this.appendHistoryPoint();
      }

      const network = this.stellar.getState();
      this.emit('sse', {
        event: 'tick',
        data: {
          simulated: true,
          timestamp: nowIso,
          omnibusTvl: this.getTotalTvl(),
          idleLiquidity: this.getTotalIdleBalance(),
          sweptLiquidity: this.getTotalSweptBalance(),
          sharePrice: this.getCompositeSharePrice(),
          weightedApy: this.getWeightedApy(),
          totalYieldDistributed: round2(this.totalYieldDistributed),
          activeAccounts: this.accounts.size,
          oracleHealthy: this.oracle.healthy,
          circuitBreakerTripped: this.oracle.circuitBreakerTripped,
          latestLedger: network.latestLedger,
          sleeves: Array.from(this.sleeves.values()).map((s) => ({
            symbol: s.symbol,
            apy: round2(s.liveApy),
            sharePrice: round6(s.sharePrice),
            tvl: round2(s.idleBalance + s.sweptBalance),
          })),
        },
      });
    }, 1000);
    this.tickTimer.unref();
  }

  public stopTickLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }
}
