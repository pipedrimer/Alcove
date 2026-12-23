import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import process from 'node:process';
import deployments from '../../../../config/deployments.json';

/** Helpers shared by the scheduled functions. Testnet only. */

declare const Netlify: { env: { get(key: string): string | undefined } };

export function env(key: string): string | undefined {
  return (typeof Netlify !== 'undefined' ? Netlify.env.get(key) : undefined) || process.env[key];
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export const errorText = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).split('\n')[0].slice(0, 200);

/** Read-only simulation. The source account does not need to be real or funded. */
export async function readContract(
  server: rpc.Server,
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<unknown> {
  const source = new Account(deployments.accounts.guardian, '0');
  const tx = new TransactionBuilder(source, { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error(`${method}() simulation failed on ${contractId}`);
  }
  return scValToNative(sim.result.retval);
}

/**
 * Interest accrues every ledger, so a call can cost slightly more when it runs than when it was
 * simulated. Without this margin such a call fails with ResourceLimitExceeded.
 */
const INSTRUCTION_MARGIN = { cpuInstructions: 2_000_000 };

/** Signs and sends one contract call, then waits until Testnet confirms it. */
export async function sendContractCall(
  server: rpc.Server,
  keypair: Keypair,
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<string> {
  const account = await server.getAccount(keypair.publicKey());
  const built = new TransactionBuilder(account, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(built, INSTRUCTION_MARGIN, undefined, true);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}() failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(built, sim).build();
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
    throw new Error(`${method}() was not accepted: ${sent.status}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 15 });
  if (result.status !== 'SUCCESS') {
    throw new Error(`${method}() ${sent.hash} ended with status ${result.status}`);
  }
  return sent.hash;
}
