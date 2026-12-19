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
} from '@stellar/stellar-sdk';
import type { WalletState } from '../types/treasury';
import { fetchHorizonXlmBalance, getStoredBurnerSecret, signTreasuryXdr } from './wallet';

const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export { fetchHorizonXlmBalance as fetchAccountXlmBalance };
const EXPLORER_TX_BASE = 'https://stellar.expert/explorer/testnet/tx';
const SIM_SOURCE_ACCOUNT = 'GBY5Z3LDONXR3WST6ORWFY4FE6YME7SI5PQRWUBIRG5QJZZZMTMXTJQN';

export interface LiveVaultMetrics {
  totalManagedStroops: string;
  totalManagedXlm: number;
  deployedXlm: number;
  idleXlm: number;
  totalShares: string;
  sharePrice: number;
  activeSubAccounts: number;
  oracleHealthy: boolean;
  paused: boolean;
  totalYieldHarvestedStroops: number;
  fetchedAt: string;
}

export interface LiveOracleReport {
  isSafe: boolean;
  primaryPriceUsd: number;
  secondaryPriceUsd: number;
  divergenceBps: number;
  depegBps: number;
  isStale: boolean;
  reasonCode: string;
  fetchedAt: string;
}

export interface LiveTxResult {
  txHash: string;
  explorerUrl: string;
  ledger?: number;
}

function toBigIntSafe(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (typeof val === 'string' && val.length > 0) return BigInt(val);
  return 0n;
}

function stroopsToXlm(stroops: bigint): number {
  return Number(stroops) / 1e7;
}

export async function fetchLiveVaultMetrics(
  vaultContractId: string,
  rpcUrl: string = DEFAULT_RPC_URL
): Promise<LiveVaultMetrics | null> {
  try {
    const server = new rpc.Server(rpcUrl);
    const contract = new Contract(vaultContractId);
    const dummySource = new Account(SIM_SOURCE_ACCOUNT, '0');

    const tx = new TransactionBuilder(dummySource, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call('get_vault_metrics'))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return null;
    }

    const raw = scValToNative(sim.result.retval) as Record<string, unknown>;
    const totalManaged = toBigIntSafe(raw.total_managed_assets);
    const deployed = toBigIntSafe(raw.deployed_principal);
    const idle = toBigIntSafe(raw.idle_balance);
    const totalShares = toBigIntSafe(raw.total_shares);
    const sharePriceRay = toBigIntSafe(raw.share_price_ray);
    const harvested = toBigIntSafe(raw.total_yield_harvested);

    return {
      totalManagedStroops: totalManaged.toString(),
      totalManagedXlm: stroopsToXlm(totalManaged),
      deployedXlm: stroopsToXlm(deployed),
      idleXlm: stroopsToXlm(idle),
      totalShares: totalShares.toString(),
      sharePrice: sharePriceRay > 0n ? Number(sharePriceRay) / 1e18 : 1,
      activeSubAccounts: Number(raw.active_sub_accounts_count ?? 0),
      oracleHealthy: Boolean(raw.oracle_healthy ?? true),
      paused: Boolean(raw.paused ?? false),
      totalYieldHarvestedStroops: Number(harvested),
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function fetchLiveOracleReport(
  oracleGuardId: string,
  rpcUrl: string = DEFAULT_RPC_URL
): Promise<LiveOracleReport | null> {
  try {
    const server = new rpc.Server(rpcUrl);
    const contract = new Contract(oracleGuardId);
    const dummySource = new Account(SIM_SOURCE_ACCOUNT, '0');

    const tx = new TransactionBuilder(dummySource, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call('check_safety'))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return null;
    }

    const raw = scValToNative(sim.result.retval) as Record<string, unknown>;
    const primaryRaw = toBigIntSafe(raw.primary_price);
    const secondaryRaw = toBigIntSafe(raw.secondary_price);

    return {
      isSafe: Boolean(raw.is_safe ?? false),
      primaryPriceUsd: Number(primaryRaw) / 1e7,
      secondaryPriceUsd: Number(secondaryRaw) / 1e7,
      divergenceBps: Number(raw.divergence_bps ?? 0),
      depegBps: Number(raw.depeg_bps ?? 0),
      isStale: Boolean(raw.is_stale ?? false),
      reasonCode: String(raw.reason_code ?? 'ok'),
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function fetchLiveSubAccountValues(
  vaultContractId: string,
  muxIds: string[],
  rpcUrl: string = DEFAULT_RPC_URL
): Promise<Record<string, number>> {
  const uniqueIds = Array.from(new Set(muxIds.filter((id) => /^\d+$/.test(id))));
  if (uniqueIds.length === 0) return {};

  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(vaultContractId);

  const entries = await Promise.all(
    uniqueIds.map(async (muxId): Promise<[string, number]> => {
      try {
        const dummySource = new Account(SIM_SOURCE_ACCOUNT, '0');
        const tx = new TransactionBuilder(dummySource, {
          fee: '100',
          networkPassphrase: Networks.TESTNET,
        })
          .addOperation(
            contract.call('get_sub_account_value', nativeToScVal(BigInt(muxId), { type: 'u64' }))
          )
          .setTimeout(30)
          .build();

        const sim = await server.simulateTransaction(tx);
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
          return [muxId, 0];
        }

        const stroops = toBigIntSafe(scValToNative(sim.result.retval));
        return [muxId, stroopsToXlm(stroops)];
      } catch {
        return [muxId, 0];
      }
    })
  );

  return Object.fromEntries(entries);
}

async function signAndSubmitSorobanTx(params: {
  wallet: WalletState;
  operation: ReturnType<Contract['call']>;
  rpcUrl?: string;
}): Promise<LiveTxResult> {
  if (!params.wallet.connected || !params.wallet.publicKey) {
    throw new Error('Connect Varial or a 1-click Friendbot Testnet Wallet first.');
  }

  const rpcUrl = params.rpcUrl || DEFAULT_RPC_URL;
  const server = new rpc.Server(rpcUrl);
  const account = await server.getAccount(params.wallet.publicKey);

  const builtTx = new TransactionBuilder(account, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(params.operation)
    .setTimeout(60)
    .build();

  const preparedTx = await server.prepareTransaction(builtTx);
  let signedTx: ReturnType<typeof TransactionBuilder.fromXDR> = preparedTx;

  if (params.wallet.provider === 'testnet-burner') {
    const secret = getStoredBurnerSecret();
    if (!secret) {
      throw new Error('Testnet burner key not found in session. Please reconnect the Testnet wallet.');
    }
    const kp = Keypair.fromSecret(secret);
    preparedTx.sign(kp);
    signedTx = preparedTx;
  } else if (params.wallet.provider === 'varial') {
    const signed = await signTreasuryXdr(preparedTx.toXDR(), params.wallet);
    if (signed.simulated || !signed.signedXdr) {
      throw new Error('Varial wallet declined or failed to sign the transaction.');
    }
    signedTx = TransactionBuilder.fromXDR(signed.signedXdr, Networks.TESTNET);
  } else {
    throw new Error(
      'Demo Signer cannot sign live Testnet transactions. Connect Varial or create a 1-click Friendbot Testnet Wallet.'
    );
  }

  const sendResp = await server.sendTransaction(signedTx);
  if (sendResp.status === 'ERROR') {
    throw new Error(
      `Stellar Testnet rejected transaction: ${JSON.stringify(sendResp.errorResult ?? sendResp)}`
    );
  }

  const txHash = sendResp.hash;
  for (let attempt = 0; attempt < 25; attempt++) {
    await new Promise((r) => window.setTimeout(r, 1200));
    const txResp = await server.getTransaction(txHash);
    if (txResp.status === 'SUCCESS') {
      return {
        txHash,
        explorerUrl: `${EXPLORER_TX_BASE}/${txHash}`,
        ledger: txResp.ledger,
      };
    }
    if (txResp.status === 'FAILED') {
      throw new Error(`Transaction failed on Stellar Testnet (${txHash}).`);
    }
  }

  return {
    txHash,
    explorerUrl: `${EXPLORER_TX_BASE}/${txHash}`,
  };
}

export async function submitLiveDepositMuxed(params: {
  vaultContractId: string;
  toWAddress: string;
  amountXlm: number;
  wallet: WalletState;
  rpcUrl?: string;
}): Promise<LiveTxResult> {
  if (!params.wallet.publicKey) {
    throw new Error('Wallet public key is missing.');
  }
  const stroops = BigInt(Math.max(1, Math.round(params.amountXlm * 1e7)));
  const contract = new Contract(params.vaultContractId);
  const op = contract.call(
    'deposit_muxed',
    Address.fromString(params.wallet.publicKey).toScVal(),
    Address.fromString(params.toWAddress).toScVal(),
    nativeToScVal(stroops, { type: 'i128' })
  );

  return signAndSubmitSorobanTx({
    wallet: params.wallet,
    operation: op,
    rpcUrl: params.rpcUrl,
  });
}

export async function submitLiveHarvestYield(params: {
  vaultContractId: string;
  wallet: WalletState;
  rpcUrl?: string;
}): Promise<LiveTxResult> {
  const contract = new Contract(params.vaultContractId);
  return signAndSubmitSorobanTx({
    wallet: params.wallet,
    operation: contract.call('harvest_yield'),
    rpcUrl: params.rpcUrl,
  });
}

export async function submitLiveSweep(params: {
  vaultContractId: string;
  wallet: WalletState;
  rpcUrl?: string;
}): Promise<LiveTxResult> {
  const contract = new Contract(params.vaultContractId);
  return signAndSubmitSorobanTx({
    wallet: params.wallet,
    operation: contract.call('sweep_to_yield'),
    rpcUrl: params.rpcUrl,
  });
}
