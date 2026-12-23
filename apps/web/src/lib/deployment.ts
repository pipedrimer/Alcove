import manifest from '../../../../config/deployments.json';
import type { ActivityType } from '../types/alcove';

/**
 * Everything the app knows about the live deployment comes from `config/deployments.json`, which
 * `scripts/deploy-testnet.mjs` writes and `scripts/verify-testnet.mjs` checks on-chain. Do not
 * hard-code IDs or hashes elsewhere.
 */

export const REPO_URL = 'https://github.com/pipedrimer/muxsweep';
export const RPC_URL = manifest.rpcUrl;
export const EXPLORER_BASE = manifest.explorerBaseUrl;
export const explorerTxUrl = (hash: string) => `${EXPLORER_BASE}/tx/${hash}`;
export const explorerContractUrl = (id: string) => `${EXPLORER_BASE}/contract/${id}`;

export const VAULT_ID = manifest.vault.contractId;
export const VAULT_WASM_HASH = manifest.vault.wasmHash;
export const XLM_CONTRACT_ID = manifest.asset.contractId;

/** The account of the recorded order flow. Visitors can read it but do not own it. */
export const PROOF_ACCOUNT_ID = manifest.proofAccounts.main.id;
export const PROOF_ADDRESS = manifest.proofAccounts.main.address;

/** Any existing Testnet account works as the source of a read-only simulation. */
export const SIMULATION_SOURCE = manifest.accounts.admin;

export interface ProofTransaction {
  name: string;
  type: ActivityType;
  title: string;
  result: string;
  hash: string;
  ledger: number;
  timestamp: string;
  amountXlm?: number;
}

const MAIN = `#${PROOF_ACCOUNT_ID}`;
const SECOND = `#${manifest.proofAccounts.claimed.id}`;

const PROOF_COPY: Record<string, Pick<ProofTransaction, 'type' | 'title' | 'result'>> = {
  deploy: {
    type: 'admin',
    title: 'The vault was deployed and set up',
    result: 'Both happened in this one transaction, so nobody could step in between.',
  },
  claim: {
    type: 'claim',
    title: `The customer claimed account ${MAIN}`,
    result: 'Their wallet is now its owner. The contract has no way to change that.',
  },
  deposit: {
    type: 'deposit',
    title: `The customer deposited 100 XLM to ${MAIN}`,
    result: 'It went to the vault, not to the shop.',
  },
  place_hold: {
    type: 'hold',
    title: 'The customer approved up to 30 XLM for one order',
    result: 'Those 30 XLM were locked for the shop. The other 70 stayed free to withdraw.',
  },
  collect_hold: {
    type: 'collect',
    title: 'The shop collected 20 of the 30 XLM',
    result: 'It took what the order came to. The other 10 XLM became free again.',
  },
  place_expiring_hold: {
    type: 'hold',
    title: 'The customer approved 10 XLM for a second order, for 90 seconds',
    result: 'The shop never collected this one.',
  },
  pause: {
    type: 'admin',
    title: 'The admin paused new deposits',
    result: 'The admin can do this and replace our crediting service. It cannot move money.',
  },
  withdraw_while_paused: {
    type: 'withdraw',
    title: 'The customer withdrew 25 XLM during the pause',
    result: 'A pause does not stop withdrawals. Only the customer signed.',
  },
  resume: {
    type: 'admin',
    title: 'The admin allowed new deposits again',
    result: 'Nothing else changed.',
  },
  withdraw_after_expiry: {
    type: 'withdraw',
    title: 'The customer withdrew 50 of the remaining 55 XLM',
    result: 'With the second order still open, only 45 were free. It had ended by itself.',
  },
  claim_second: {
    type: 'claim',
    title: `The customer claimed account ${SECOND}`,
    result: 'Nobody had paid into it yet.',
  },
  plain_transfer: {
    type: 'transfer',
    title: `Another wallet paid ${SECOND} with an ordinary XLM transfer`,
    result: 'It sent 20 XLM to the W... address and never called the vault.',
  },
  credit_transfer: {
    type: 'deposit',
    title: `That payment was credited to ${SECOND}`,
    result: "Our service reported the transfer, and the vault added it to the owner's account.",
  },
};

export const PROOF_TRANSACTIONS: ProofTransaction[] = manifest.transactions.map((tx) => ({
  ...PROOF_COPY[tx.name],
  ...tx,
}));

/** Calls that try to take the customer's money. The contract must refuse each one. */
export const REFUSALS = manifest.refusals;
