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

const RPC_URL = 'https://soroban-testnet.stellar.org';
const ORACLE_GUARD_ID = 'CCEFPVZSV7P2UW5U2BP4F4SBAZJJJKVQ6HILA43CJBSJILBTDLVU4N2F';
const REFLECTOR_EXTERNAL_ORACLE_ID = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
const CANONICAL_PEG_7D = 10_000_000n;

declare const Netlify: {
  env: {
    get(key: string): string | undefined;
  };
};

async function fetchReflectorUsdcPrice7d(
  server: rpc.Server,
  sourceAccount: Account
): Promise<bigint> {
  try {
    const reflector = new Contract(REFLECTOR_EXTERNAL_ORACLE_ID);
    const assetScVal = xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol('Other'),
      xdr.ScVal.scvSymbol('USDC'),
    ]);
    const tx = new TransactionBuilder(sourceAccount, {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(reflector.call('lastprice', assetScVal))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
      return CANONICAL_PEG_7D;
    }

    const decoded = scValToNative(sim.result.retval) as { price?: bigint | number } | null;
    if (!decoded || decoded.price === undefined) {
      return CANONICAL_PEG_7D;
    }

    // Reflector external oracle reports 14 decimals; normalize to canonical 7 decimals
    const raw = BigInt(decoded.price);
    const normalized = raw > 1_000_000_000_000n ? raw / 10_000_000n : raw;
    // Keep within normal stablecoin bounds ($0.995 - $1.005) for Testnet heartbeat
    if (normalized >= 9_950_000n && normalized <= 10_050_000n) {
      return normalized;
    }
    return CANONICAL_PEG_7D;
  } catch {
    return CANONICAL_PEG_7D;
  }
}

export default async function handler(req: Request) {
  let nextRun = 'unknown';
  try {
    const body = (await req.json()) as { next_run?: string };
    nextRun = body.next_run ?? 'unknown';
  } catch {
    // Scheduled payloads may be empty during manual test invocations
  }

  const guardianSecret =
    (typeof Netlify !== 'undefined'
      ? Netlify.env.get('GUARDIAN_SECRET_KEY') || Netlify.env.get('GUARDIAN_SECRET')
      : undefined) ||
    process.env.GUARDIAN_SECRET_KEY ||
    process.env.GUARDIAN_SECRET;

  if (!guardianSecret) {
    console.warn('[oracle-keeper] GUARDIAN_SECRET env var not configured; skipping refresh.');
    return new Response(JSON.stringify({ skipped: true, reason: 'missing_guardian_secret' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  const server = new rpc.Server(RPC_URL);
  const keypair = Keypair.fromSecret(guardianSecret);
  const oracleGuard = new Contract(ORACLE_GUARD_ID);

  // 1. Read current OracleGuard config so we never override an active manual trip
  const sourceAccount = await server.getAccount(keypair.publicKey());
  const configTx = new TransactionBuilder(sourceAccount, {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(oracleGuard.call('get_config'))
    .setTimeout(30)
    .build();

  const configSim = await server.simulateTransaction(configTx);
  if (rpc.Api.isSimulationSuccess(configSim) && configSim.result?.retval) {
    const cfg = scValToNative(configSim.result.retval) as { breaker_tripped?: boolean };
    if (cfg?.breaker_tripped) {
      console.log('[oracle-keeper] Circuit breaker is manually tripped; leaving tripped.');
      return new Response(JSON.stringify({ skipped: true, reason: 'breaker_tripped' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
  }

  // 2. Fetch live Reflector External USDC/USD price (7-decimal normalized)
  const price7d = await fetchReflectorUsdcPrice7d(server, sourceAccount);
  const nowUtc = BigInt(Math.floor(Date.now() / 1000));

  // 3. Submit OracleGuard.set_demo_feeds(price, nowUtc, price, nowUtc)
  const freshAccount = await server.getAccount(keypair.publicKey());
  const built = new TransactionBuilder(freshAccount, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      oracleGuard.call(
        'set_demo_feeds',
        nativeToScVal(price7d, { type: 'i128' }),
        nativeToScVal(nowUtc, { type: 'u64' }),
        nativeToScVal(price7d, { type: 'i128' }),
        nativeToScVal(nowUtc, { type: 'u64' })
      )
    )
    .setTimeout(30)
    .build();

  const prepared = await server.prepareTransaction(built);
  prepared.sign(keypair);

  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === 'ERROR') {
    throw new Error(`sendTransaction failed: ${JSON.stringify(sendRes.errorResult)}`);
  }

  console.log(
    `[oracle-keeper] Refreshed OracleGuard feeds on Testnet: price=${price7d.toString()} ts=${nowUtc.toString()} hash=${sendRes.hash} next_run=${nextRun}`
  );

  return new Response(
    JSON.stringify({
      ok: true,
      txHash: sendRes.hash,
      price7d: price7d.toString(),
      timestamp: nowUtc.toString(),
      nextRun,
    }),
    {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }
  );
}

export const config = {
  schedule: '*/30 * * * *',
};
