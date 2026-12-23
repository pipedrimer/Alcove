import manifest from '../../../../config/deployments.json';
import type { SettlementEventType } from '../types/treasury';

/**
 * Everything the app knows about the live Testnet deployment comes from
 * `config/deployments.json`, which `scripts/deploy-testnet.mjs` writes and
 * `scripts/verify-testnet.mjs` checks on-chain. Do not hard-code IDs or hashes elsewhere.
 */

export const EXPLORER_BASE = manifest.explorerBaseUrl;
export const explorerTxUrl = (hash: string) => `${EXPLORER_BASE}/tx/${hash}`;
export const explorerContractUrl = (id: string) => `${EXPLORER_BASE}/contract/${id}`;

export const VAULT_ID = manifest.contracts.omnibusVault.contractId;
export const ORACLE_GUARD_ID = manifest.contracts.oracleGuard.contractId;
export const YIELD_ADAPTER_ID = manifest.contracts.yieldAdapter.contractId;

/** The account used by the recorded proof transactions. Owned by the deploy script's depositor. */
export const DEMO_MUX_ID = String(manifest.muxedDemo.subAccountId);
export const DEMO_W_ADDRESS = manifest.muxedDemo.muxedAddress;

/** Any existing Testnet account works as the source of a read-only simulation. */
export const SIMULATION_SOURCE = manifest.accounts.deployer;

interface ManifestTransaction {
  name: string;
  hash: string | null;
  ledger: number | null;
  timestamp: string;
  amountXlm?: number;
}

export interface ProofTransaction {
  name: string;
  type: SettlementEventType;
  title: string;
  result: string;
  hash: string;
  ledger: number;
  timestamp: string;
  amountXlm?: number;
  muxId?: string;
}

const PROOF_COPY: Record<
  string,
  Pick<ProofTransaction, 'type' | 'title' | 'result'> & { muxId?: string }
> = {
  deposit_muxed: {
    type: 'deposit',
    title: `Deposit to the W... address of account #${DEMO_MUX_ID}`,
    result: 'The depositor sent 100 XLM and became the owner. The vault kept 10% liquid and swept the rest.',
    muxId: DEMO_MUX_ID,
  },
  fund_yield_reserve: {
    type: 'fund',
    title: 'Yield reserve funded',
    result: 'The team put 50 XLM into the reserve that pays Testnet yield.',
  },
  harvest_yield: {
    type: 'harvest',
    title: 'Yield harvested',
    result: 'One update to the share price credited every account.',
  },
  oracle_inject_divergence: {
    type: 'oracle_trip',
    title: 'Test price spike written to one feed',
    result: 'Feed 1 set to $1.184 while feed 2 stayed at $1.000.',
  },
  oracle_trip: {
    type: 'oracle_trip',
    title: 'Safety check tripped the breaker',
    result: 'check_safety() found the difference and stopped sweeps (reason: DIVERGE).',
  },
  withdraw_under_breaker: {
    type: 'withdraw',
    title: `Withdrawal from #${DEMO_MUX_ID} while tripped`,
    result: 'The account owner withdrew 25 XLM with sweeps stopped. No admin was involved.',
    muxId: DEMO_MUX_ID,
  },
  oracle_reset: {
    type: 'oracle_reset',
    title: 'Breaker reset',
    result: 'The guardian restored normal test prices and reset the breaker.',
  },
};

export const PROOF_TRANSACTIONS: ProofTransaction[] = (
  manifest.transactions as ManifestTransaction[]
).flatMap((tx) => {
  const copy = PROOF_COPY[tx.name];
  if (!copy || !tx.hash || !tx.ledger) return [];
  return [
    {
      ...copy,
      name: tx.name,
      hash: tx.hash,
      ledger: tx.ledger,
      timestamp: tx.timestamp,
      amountXlm: tx.amountXlm,
    },
  ];
});
