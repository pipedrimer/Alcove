import { Keypair, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import deployments from '../../../../config/deployments.json';
import { env, errorText, json, readContract, sendContractCall } from '../lib/stellar.mts';

/**
 * Publishes USDC/USD to the Testnet OracleGuard from two independent sources:
 *   primary   = Reflector's external-price oracle on Stellar Testnet
 *   secondary = Bitstamp's public USDC/USD ticker
 *
 * If either source fails, nothing is published. The feeds then go stale and the vault stops
 * sweeping, while withdrawals stay open. Unusual prices are published as they are, because
 * judging them is the job of the contract.
 *
 * After that it harvests the interest earned in Blend. Anyone can call that function.
 */

const RPC_URL = deployments.rpcUrl;
const VAULT_ID = deployments.contracts.omnibusVault.contractId;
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
  const guardianSecret = env('GUARDIAN_SECRET_KEY') || env('GUARDIAN_SECRET');
  if (!guardianSecret) {
    console.warn('[oracle-keeper] GUARDIAN_SECRET_KEY is not configured; skipping.');
    return json({ skipped: true, reason: 'missing_guardian_secret' });
  }

  const server = new rpc.Server(RPC_URL);

  let primary: PriceQuote;
  let secondary: PriceQuote;
  try {
    [primary, secondary] = await Promise.all([fetchReflectorQuote(server), fetchBitstampQuote()]);
  } catch (err) {
    const reason = errorText(err);
    console.error(`[oracle-keeper] Price source failed, nothing published: ${reason}`);
    return json({ ok: false, published: false, reason }, 502);
  }

  const keypair = Keypair.fromSecret(guardianSecret);
  const txHash = await sendContractCall(
    server,
    keypair,
    ORACLE_GUARD_ID,
    'set_demo_feeds',
    nativeToScVal(primary.price, { type: 'i128' }),
    nativeToScVal(primary.timestamp, { type: 'u64' }),
    nativeToScVal(secondary.price, { type: 'i128' }),
    nativeToScVal(secondary.timestamp, { type: 'u64' })
  );

  // The prices are already published, so a failed harvest is only reported.
  const harvest = await sendContractCall(server, keypair, VAULT_ID, 'harvest_yield').catch(
    (err: unknown) => `failed: ${errorText(err)}`
  );

  const summary = {
    ok: true,
    published: true,
    txHash,
    harvest,
    reflector: { price7d: primary.price.toString(), timestamp: primary.timestamp.toString() },
    bitstamp: { price7d: secondary.price.toString(), timestamp: secondary.timestamp.toString() },
  };
  console.log(`[oracle-keeper] ${JSON.stringify(summary)}`);
  return json(summary);
}

export const config = {
  schedule: '*/30 * * * *',
};
