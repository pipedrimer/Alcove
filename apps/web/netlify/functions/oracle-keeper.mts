import {
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import deployments from '../../../../config/deployments.json';

/**
 * Publishes USDC/USD to the Testnet OracleGuard from two independent sources:
 *   primary   = Reflector's external-price oracle on Stellar Testnet
 *   secondary = Bitstamp's public USDC/USD ticker
 *
 * If either source fails, nothing is published. The feeds then go stale and the vault stops
 * sweeping, while withdrawals stay open. Unusual prices are published as they are, because
 * judging them is the job of the contract.
 */

const RPC_URL = deployments.rpcUrl;
const ORACLE_GUARD_ID = deployments.contracts.oracleGuard.contractId;
const REFLECTOR_EXTERNAL_ORACLE_ID = deployments.externalContracts.reflectorExternalOracle;
const BITSTAMP_TICKER_URL = 'https://www.bitstamp.net/api/v2/ticker/usdcusd/';
const GUARD_DECIMALS = 7;

interface PriceQuote {
  /** Price with 7 decimals, the scale used by OracleGuard. */
  price: bigint;
  /** Unix time in seconds reported by the source. */
  timestamp: bigint;
}

declare const Netlify: {
  env: {
    get(key: string): string | undefined;
  };
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function readContract(
  server: rpc.Server,
  contractId: string,
  method: string,
  ...args: xdr.ScVal[]
): Promise<unknown> {
  // Read-only simulation: the source account does not need to be real or funded.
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

export async function fetchReflectorQuote(server: rpc.Server): Promise<PriceQuote> {
  const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('USDC')]);
  const [decimals, last] = await Promise.all([
    readContract(server, REFLECTOR_EXTERNAL_ORACLE_ID, 'decimals'),
    readContract(server, REFLECTOR_EXTERNAL_ORACLE_ID, 'lastprice', asset),
  ]);
  const quote = last as { price?: bigint; timestamp?: bigint } | null;
  if (!quote?.price || !quote.timestamp) throw new Error('Reflector has no USDC price');
  const shift = Number(decimals) - GUARD_DECIMALS;
  const raw = BigInt(quote.price);
  return {
    price: shift >= 0 ? raw / 10n ** BigInt(shift) : raw * 10n ** BigInt(-shift),
    timestamp: BigInt(quote.timestamp),
  };
}

export async function fetchBitstampQuote(): Promise<PriceQuote> {
  const res = await fetch(BITSTAMP_TICKER_URL, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`Bitstamp returned HTTP ${res.status}`);
  const body = (await res.json()) as { last?: string; timestamp?: string };
  const price = Number(body.last);
  const timestamp = Number(body.timestamp);
  if (!(price > 0) || !(timestamp > 0)) throw new Error('Bitstamp returned no usable price');
  return {
    price: BigInt(Math.round(price * 10 ** GUARD_DECIMALS)),
    timestamp: BigInt(Math.floor(timestamp)),
  };
}

export default async function handler(_req: Request): Promise<Response> {
  const env = (key: string) =>
    (typeof Netlify !== 'undefined' ? Netlify.env.get(key) : undefined) || process.env[key];
  const guardianSecret = env('GUARDIAN_SECRET_KEY') || env('GUARDIAN_SECRET');
  if (!guardianSecret) {
    console.warn('[oracle-keeper] GUARDIAN_SECRET is not configured; skipping.');
    return json({ skipped: true, reason: 'missing_guardian_secret' });
  }

  const server = new rpc.Server(RPC_URL);

  let primary: PriceQuote;
  let secondary: PriceQuote;
  try {
    [primary, secondary] = await Promise.all([fetchReflectorQuote(server), fetchBitstampQuote()]);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`[oracle-keeper] Price source failed, nothing published: ${reason}`);
    return json({ ok: false, published: false, reason }, 502);
  }

  const keypair = Keypair.fromSecret(guardianSecret);
  const account = await server.getAccount(keypair.publicKey());
  const built = new TransactionBuilder(account, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      new Contract(ORACLE_GUARD_ID).call(
        'set_demo_feeds',
        nativeToScVal(primary.price, { type: 'i128' }),
        nativeToScVal(primary.timestamp, { type: 'u64' }),
        nativeToScVal(secondary.price, { type: 'i128' }),
        nativeToScVal(secondary.timestamp, { type: 'u64' })
      )
    )
    .setTimeout(30)
    .build();

  const prepared = await server.prepareTransaction(built);
  prepared.sign(keypair);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === 'ERROR') {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sent.errorResult)}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 15 });
  if (result.status !== 'SUCCESS') {
    throw new Error(`set_demo_feeds ${sent.hash} ended with status ${result.status}`);
  }

  const summary = {
    ok: true,
    published: true,
    txHash: sent.hash,
    reflector: { price7d: primary.price.toString(), timestamp: primary.timestamp.toString() },
    bitstamp: { price7d: secondary.price.toString(), timestamp: secondary.timestamp.toString() },
  };
  console.log(`[oracle-keeper] ${JSON.stringify(summary)}`);
  return json(summary);
}

export const config = {
  schedule: '*/30 * * * *',
};
