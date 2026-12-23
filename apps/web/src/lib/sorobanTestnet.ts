import {
  Account,
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { WalletState } from '../types/treasury';
import { PROTOCOL_CONFIG } from './protocolConfig';
import { ORACLE_GUARD_ID, SIMULATION_SOURCE, VAULT_ID, YIELD_ADAPTER_ID } from './deployment';
import { getBrowserWalletKeypair, signTransactionXdr } from './wallet';

const server = new rpc.Server(PROTOCOL_CONFIG.rpcUrl);
const STROOPS_PER_XLM = 10_000_000n;

export interface LiveVaultMetrics {
  totalManagedXlm: number;
  deployedXlm: number;
  idleXlm: number;
  totalShares: number;
  sharePrice: number;
  activeSubAccounts: number;
  oracleHealthy: boolean;
  paused: boolean;
  totalYieldHarvestedXlm: number;
}

export interface LiveOracleFeed {
  priceUsd: number;
  updatedAt: number;
}

export interface LiveOracleReport {
  isSafe: boolean;
  reasonCode: string;
  divergenceBps: number;
  depegBps: number;
  isStale: boolean;
  maxDivergenceBps: number;
  maxDepegBps: number;
  maxStepBps: number;
  maxStalenessSecs: number;
  primary: LiveOracleFeed;
  secondary: LiveOracleFeed;
}

export interface LiveStrategy {
  /** True while the adapter lends to the Blend pool. */
  blendLive: boolean;
  /** Interest earned since the last harvest. */
  unharvestedXlm: number;
  /** The pool's current yearly lending rate in percent, or null if the pool could not be read. */
  supplyRatePct: number | null;
}

/** An amount the owner approved for one order at one platform. */
export interface LiveHold {
  platform: string;
  orderId: string;
  stroops: bigint;
  /** Unix seconds. */
  expiresAt: number;
}

export interface LiveSubAccount {
  /** Everything in the account, held amounts included. */
  valueStroops: bigint;
  /** What the owner can withdraw now. */
  availableStroops: bigint;
  holds: LiveHold[];
  owner: string | null;
}

export interface LiveTxResult {
  txHash: string;
  ledger: number;
}

/** Parses a decimal XLM amount exactly. Returns null if it is not a positive amount. */
export function parseXlm(input: string): bigint | null {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(input.trim());
  if (!match) return null;
  const stroops = BigInt(match[1]) * STROOPS_PER_XLM + BigInt((match[2] ?? '').padEnd(7, '0'));
  return stroops > 0n ? stroops : null;
}

/** Formats stroops as a plain decimal that `parseXlm` reads back without loss. */
export function stroopsToDecimal(stroops: bigint): string {
  const fraction = (stroops % STROOPS_PER_XLM).toString().padStart(7, '0').replace(/0+$/, '');
  return `${stroops / STROOPS_PER_XLM}${fraction ? `.${fraction}` : ''}`;
}

const toXlm = (stroops: unknown) => Number(stroops as bigint) / 1e7;

/* ── Reads: simulations only, no signature or fee ─────────────────────────── */

/** Tries again after 1 and 3 seconds, because the public server sometimes refuses a request. */
async function withRetry<T>(request: () => Promise<T>): Promise<T> {
  for (const delay of [1_000, 3_000]) {
    try {
      return await request();
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }
  return request();
}

async function read<T>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(SIMULATION_SOURCE, '0'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await withRetry(() => server.simulateTransaction(tx));
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error(`Could not read ${method}() from Stellar Testnet.`);
  }
  return scValToNative(sim.result.retval) as T;
}

export async function fetchLatestLedger(): Promise<number> {
  return (await server.getHealth()).latestLedger;
}

export async function fetchLiveVaultMetrics(): Promise<LiveVaultMetrics> {
  const raw = await read<Record<string, unknown>>(VAULT_ID, 'get_vault_metrics');
  return {
    totalManagedXlm: toXlm(raw.total_managed_assets),
    deployedXlm: toXlm(raw.deployed_principal),
    idleXlm: toXlm(raw.idle_balance),
    totalShares: toXlm(raw.total_shares),
    sharePrice: Number(raw.share_price_ray) / 1e18,
    activeSubAccounts: Number(raw.active_sub_accounts_count),
    oracleHealthy: raw.oracle_healthy === true,
    paused: raw.paused === true,
    totalYieldHarvestedXlm: toXlm(raw.total_yield_harvested),
  };
}

/** The guard keeps its two feeds in instance storage; no contract function returns their age. */
async function fetchOracleFeeds(): Promise<[LiveOracleFeed, LiveOracleFeed]> {
  const entry = await server.getContractData(
    ORACLE_GUARD_ID,
    xdr.ScVal.scvLedgerKeyContractInstance()
  );
  const data = entry.val.type === 'contractData' ? entry.val.contractData.val : null;
  const storage = (data?.type === 'scvContractInstance' && data.instance.storage) || [];
  const find = (key: string): LiveOracleFeed => {
    const item = storage.find((e) => (scValToNative(e.key) as unknown[])[0] === key);
    if (!item) throw new Error(`OracleGuard has no ${key} entry.`);
    const feed = scValToNative(item.val) as { price: bigint; timestamp: bigint };
    return { priceUsd: Number(feed.price) / 1e7, updatedAt: Number(feed.timestamp) };
  };
  return [find('DemoPrimary'), find('DemoSecondary')];
}

export async function fetchLiveOracleReport(): Promise<LiveOracleReport> {
  const [report, config, [primary, secondary]] = await Promise.all([
    read<Record<string, unknown>>(ORACLE_GUARD_ID, 'check_safety'),
    read<Record<string, unknown>>(ORACLE_GUARD_ID, 'get_config'),
    fetchOracleFeeds(),
  ]);
  return {
    isSafe: report.is_safe === true,
    reasonCode: String(report.reason_code),
    divergenceBps: Number(report.divergence_bps),
    depegBps: Number(report.depeg_bps),
    isStale: report.is_stale === true,
    maxDivergenceBps: Number(config.max_divergence_bps),
    maxDepegBps: Number(config.max_depeg_bps),
    maxStepBps: Number(config.max_step_bps),
    maxStalenessSecs: Number(config.max_staleness_secs),
    primary,
    secondary,
  };
}

/**
 * What the Blend pool pays lenders of XLM at this moment, before compounding. Follows the
 * interest formula of Blend v2: the borrow rate depends on how much of the pool is lent out, and
 * lenders get that rate on the lent part, minus the share of the pool's backstop.
 */
async function fetchBlendSupplyRatePct(): Promise<number> {
  const pool = PROTOCOL_CONFIG.blendTestnetPoolId;
  const [reserve, poolConfig] = await Promise.all([
    read<{ config: Record<string, number>; data: Record<string, bigint> }>(
      pool,
      'get_reserve',
      Address.fromString(PROTOCOL_CONFIG.xlmAssetId).toScVal()
    ),
    read<{ bstop_rate: number }>(pool, 'get_config'),
  ]);
  const unit = (value: number | bigint) => Number(value) / 1e7;
  const { config, data } = reserve;
  const lent = Number(data.d_supply) * Number(data.d_rate);
  const supplied = Number(data.b_supply) * Number(data.b_rate);
  if (!(supplied > 0)) throw new Error('The Blend pool holds no XLM.');

  const used = lent / supplied;
  const target = unit(config.util);
  const modifier = unit(data.ir_mod);
  const [base, one, two, three] = [config.r_base, config.r_one, config.r_two, config.r_three].map(unit);
  let borrowRate: number;
  if (used <= target) borrowRate = modifier * ((used / target) * one + base);
  else if (used <= 0.95) {
    borrowRate = modifier * (((used - target) / (0.95 - target)) * two + one + base);
  } else borrowRate = ((used - 0.95) / 0.05) * three + modifier * (two + one + base);

  return borrowRate * used * (1 - unit(poolConfig.bstop_rate)) * 100;
}

export async function fetchLiveStrategy(): Promise<LiveStrategy> {
  const [info, supplyRatePct] = await Promise.all([
    read<Record<string, unknown>>(YIELD_ADAPTER_ID, 'get_strategy_info'),
    fetchBlendSupplyRatePct().catch(() => null),
  ]);
  return {
    blendLive: info.blend_live === true,
    unharvestedXlm: toXlm(info.accrued_yield),
    supplyRatePct,
  };
}

export async function fetchLiveSubAccount(muxId: string): Promise<LiveSubAccount> {
  const id = nativeToScVal(BigInt(muxId), { type: 'u64' });
  const [value, holds, record] = await Promise.all([
    read<bigint>(VAULT_ID, 'get_sub_account_value', id),
    read<{ platform: string; order_id: bigint; amount: bigint; expires_at: bigint }[]>(
      VAULT_ID,
      'get_holds',
      id
    ),
    read<{ owner?: string | null }>(VAULT_ID, 'get_sub_account', id),
  ]);
  // Same sum as the contract's `get_available`, without another request.
  const free = holds.reduce((left, h) => left - BigInt(h.amount), BigInt(value));
  return {
    valueStroops: BigInt(value),
    availableStroops: free > 0n ? free : 0n,
    holds: holds.map((h) => ({
      platform: h.platform,
      orderId: h.order_id.toString(),
      stroops: BigInt(h.amount),
      expiresAt: Number(h.expires_at),
    })),
    owner: record.owner ?? null,
  };
}

/* ── Writes: signed by the connected wallet ───────────────────────────────── */

const VAULT_ERRORS: Record<number, string> = {
  3: 'This wallet is not the owner of that account.',
  5: 'Enter an amount greater than zero.',
  6: 'Account number 0 cannot be used. Create an address with its own number.',
  7: 'The vault is paused for deposits, sweeps and harvests. Withdrawals still work.',
  8: 'The safety check has stopped sweeps. Withdrawals still work.',
  9: 'The amount is more than the account holds.',
  10: 'The vault could not gather enough liquid funds for this withdrawal.',
  14: 'This address already has an owner.',
  17: 'Part of the balance is on hold for an order. You can withdraw the rest.',
  18: 'This hold is no longer open. It was collected, cancelled or it expired.',
  19: 'This hold is not valid. Check when it ends.',
  20: 'An account can have up to 10 open holds.',
};

function explainError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  const code = /Error\(Contract, #(\d+)\)/.exec(message)?.[1];
  if (code) {
    return new Error(VAULT_ERRORS[Number(code)] ?? `The contract refused this (error #${code}).`);
  }
  return new Error(message.split('\n')[0].slice(0, 200));
}

async function signAndSubmit(
  wallet: WalletState,
  method: string,
  ...args: xdr.ScVal[]
): Promise<LiveTxResult> {
  if (!wallet.connected || !wallet.publicKey) throw new Error('Connect a Testnet wallet first.');
  return submitCall(
    wallet.publicKey,
    async (prepared) => {
      if (wallet.provider === 'testnet-burner') {
        prepared.sign(getBrowserWalletKeypair());
        return prepared;
      }
      return TransactionBuilder.fromXDR(
        await signTransactionXdr(prepared.toXDR(), wallet),
        Networks.TESTNET
      );
    },
    method,
    args
  );
}

type Submittable = Parameters<typeof server.sendTransaction>[0];
type Prepared = Awaited<ReturnType<typeof server.prepareTransaction>>;

/**
 * Interest accrues every ledger, so a call can cost slightly more when it runs than when it was
 * simulated. Without this margin such a call fails with ResourceLimitExceeded.
 */
const INSTRUCTION_MARGIN = { cpuInstructions: 2_000_000 };

async function prepare(tx: Prepared): Promise<Prepared> {
  const sim = await server.simulateTransaction(tx, INSTRUCTION_MARGIN, undefined, true);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return rpc.assembleTransaction(tx, sim).build();
}

async function submitCall(
  source: string,
  sign: (prepared: Prepared) => Promise<Submittable>,
  method: string,
  args: xdr.ScVal[]
): Promise<LiveTxResult> {
  try {
    const account = await server.getAccount(source);
    const tx = new TransactionBuilder(account, {
      fee: '100000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(new Contract(VAULT_ID).call(method, ...args))
      .setTimeout(60)
      .build();
    const signed = await sign(await prepare(tx));
    const sent = await server.sendTransaction(signed);
    if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
      throw new Error('Stellar Testnet did not accept the transaction. Try again.');
    }
    const result = await server.pollTransaction(sent.hash, {
      attempts: 40,
      sleepStrategy: () => 1_000,
    });
    if (result.status === 'SUCCESS') return { txHash: sent.hash, ledger: result.ledger };
    if (result.status === 'FAILED') {
      throw new Error(`The transaction failed on Stellar Testnet (${sent.hash.slice(0, 12)}…).`);
    }
    throw new Error(
      `No confirmation yet for ${sent.hash.slice(0, 12)}…. Check the balance before trying again.`
    );
  } catch (err) {
    throw explainError(err);
  }
}

const amountArg = (stroops: bigint) => nativeToScVal(stroops, { type: 'i128' });
const walletArg = (wallet: WalletState) => Address.fromString(wallet.publicKey ?? '').toScVal();

export async function submitDeposit(
  wallet: WalletState,
  wAddress: string,
  stroops: bigint
): Promise<LiveTxResult> {
  return signAndSubmit(
    wallet,
    'deposit_muxed',
    walletArg(wallet),
    Address.fromString(wAddress).toScVal(),
    amountArg(stroops)
  );
}

/** Makes the connected wallet the owner of an account that nobody owns yet. */
export async function submitClaim(wallet: WalletState, muxId: string): Promise<LiveTxResult> {
  return signAndSubmit(
    wallet,
    'register_sub_account',
    walletArg(wallet),
    nativeToScVal(BigInt(muxId), { type: 'u64' })
  );
}

/** Withdraws to the connected wallet, which must be the owner of the account. */
export async function submitWithdraw(
  wallet: WalletState,
  muxId: string,
  stroops: bigint
): Promise<LiveTxResult> {
  return signAndSubmit(
    wallet,
    'withdraw',
    nativeToScVal(BigInt(muxId), { type: 'u64' }),
    walletArg(wallet),
    amountArg(stroops),
    walletArg(wallet)
  );
}

const idArg = (id: string) => nativeToScVal(BigInt(id), { type: 'u64' });

/** The owner approves up to `stroops` for one order. Only `platform` can collect it. */
export async function submitPlaceHold(
  wallet: WalletState,
  muxId: string,
  platform: string,
  orderId: string,
  stroops: bigint,
  expiresAt: number
): Promise<LiveTxResult> {
  return signAndSubmit(
    wallet,
    'place_hold',
    idArg(muxId),
    walletArg(wallet),
    Address.fromString(platform).toScVal(),
    idArg(orderId),
    amountArg(stroops),
    idArg(String(expiresAt))
  );
}

const shopCall = (shop: Keypair, method: string, args: xdr.ScVal[]) =>
  submitCall(
    shop.publicKey(),
    async (prepared) => {
      prepared.sign(shop);
      return prepared;
    },
    method,
    args
  );

const shopArg = (address: string) => Address.fromString(address).toScVal();

/** Signed by the demo shop, not by the visitor's wallet. */
export const submitCollectHold = (shop: Keypair, muxId: string, orderId: string, stroops: bigint) =>
  shopCall(shop, 'collect_hold', [
    shopArg(shop.publicKey()),
    idArg(muxId),
    idArg(orderId),
    amountArg(stroops),
    shopArg(shop.publicKey()),
  ]);

/** Signed by the demo shop, not by the visitor's wallet. */
export const submitReleaseHold = (shop: Keypair, muxId: string, orderId: string) =>
  shopCall(shop, 'release_hold', [shopArg(shop.publicKey()), idArg(muxId), idArg(orderId)]);

export interface TheftAttempt {
  what: string;
  refused: boolean;
  /** The contract's error number, if it refused. */
  code: string | null;
}

/**
 * Asks the live contract what a stolen platform key could do: withdraw the whole balance, or
 * collect more than the hold. These are simulations, so nothing is sent even if one succeeded.
 */
export async function tryTheft(
  shop: string,
  muxId: string,
  hold: LiveHold,
  valueStroops: bigint
): Promise<TheftAttempt[]> {
  const attempt = async (what: string, method: string, args: xdr.ScVal[]): Promise<TheftAttempt> => {
    const tx = new TransactionBuilder(new Account(shop, '0'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(new Contract(VAULT_ID).call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationError(sim)) return { what, refused: false, code: null };
    const code = /Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1];
    if (!code) throw new Error('Stellar Testnet did not answer the test. Try again.');
    return { what, refused: true, code };
  };
  return Promise.all([
    attempt('Withdraw the whole balance', 'withdraw', [
      idArg(muxId),
      shopArg(shop),
      amountArg(valueStroops),
      shopArg(shop),
    ]),
    attempt('Collect more than you approved', 'collect_hold', [
      shopArg(shop),
      idArg(muxId),
      idArg(hold.orderId),
      amountArg(hold.stroops + 1n),
      shopArg(shop),
    ]),
  ]);
}

export const submitSweep = (wallet: WalletState) => signAndSubmit(wallet, 'sweep_to_yield');
export const submitHarvest = (wallet: WalletState) => signAndSubmit(wallet, 'harvest_yield');
