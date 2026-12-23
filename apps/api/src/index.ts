import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { z } from 'zod';
import {
  decodeMuxedBreakdown,
  encodeMuxedContractAddress,
  hasNativeSdkMuxedContractSupport,
} from './lib/muxedAddress.js';
import { StellarService } from './services/stellarService.js';
import {
  CctpService,
  CCTP_SOURCE_CHAINS,
  STELLAR_CCTP_DOMAIN,
  STELLAR_TESTNET_CCTP_CONTRACTS,
  type CctpSourceChainKey,
} from './services/cctpService.js';
import { TreasuryEngine } from './services/treasuryEngine.js';

const PORT = Number(process.env.PORT || 4001);
const ALLOWED_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://localhost:3000',
  ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : []),
]);

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, true); // Allow local hackathon demo origins cleanly
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

// Initialize core services
const stellarService = new StellarService();
const cctpService = new CctpService();
const engine = new TreasuryEngine(stellarService, cctpService);

stellarService.startPolling(12_000);
engine.startTickLoop();

// Zod validation schemas
const sleeveSchema = z.enum(['USDC', 'USDT0', 'YLDS', 'MGUSD']);
const categorySchema = z.enum([
  'Payroll',
  'Remittance',
  'Escrow',
  'AI Agent',
  'FX Corridor',
  'Settlement',
  'RWA Reserve',
  'Treasury',
]);

const spawnAccountsSchema = z.object({
  count: z.coerce.number().int().min(1).max(50).default(1),
  prefix: z.string().trim().min(1).max(64).optional(),
  category: categorySchema.optional(),
  sleeve: sleeveSchema.optional(),
});

const depositSchema = z.object({
  amount: z.coerce.number().positive().max(100_000_000),
  rail: z.enum(['native_w', 'cctp_base', 'cctp_eth']).default('native_w'),
  autoSweep: z.boolean().optional(),
});

const withdrawSchema = z.object({
  amount: z.coerce.number().positive().max(100_000_000),
  destination: z.string().trim().min(4).max(128),
});

const sourceChainInputSchema = z
  .string()
  .trim()
  .transform((val): CctpSourceChainKey => {
    const normalized = val.toLowerCase().replace(/[\s-]+/g, '_');
    if (normalized === 'base' || normalized === 'base_sepolia') return 'base_sepolia';
    if (
      normalized === 'eth' ||
      normalized === 'ethereum' ||
      normalized === 'ethereum_sepolia' ||
      normalized === 'sepolia'
    ) {
      return 'ethereum_sepolia';
    }
    if (
      normalized === 'arb' ||
      normalized === 'arbitrum' ||
      normalized === 'arbitrum_sepolia'
    ) {
      return 'arbitrum_sepolia';
    }
    return val as CctpSourceChainKey;
  })
  .refine(
    (val): val is CctpSourceChainKey =>
      val === 'base_sepolia' ||
      val === 'ethereum_sepolia' ||
      val === 'arbitrum_sepolia',
    {
      message:
        'sourceChain must be one of base_sepolia, ethereum_sepolia, arbitrum_sepolia (or aliases base/ethereum/arbitrum)',
    }
  );

const cctpInitiateSchema = z.object({
  sourceChain: sourceChainInputSchema.default('base_sepolia'),
  muxedId: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  amount: z.coerce.number().positive().max(50_000_000),
  sourceTxHash: z.string().trim().min(10).max(128).optional(),
});

const oracleAttackSchema = z.object({
  type: z.enum(['yieldblox_vwap', 'depeg', 'stale']),
});

const encodeInspectSchema = z.object({
  contractId: z.string().trim().optional(),
  muxedId: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
});

function formatZodError(err: z.ZodError) {
  return {
    error: 'Validation failed',
    code: 'VALIDATION_ERROR',
    details: err.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    })),
  };
}

// ---------------------------------------------------------------------------
// Health & Overview
// ---------------------------------------------------------------------------

app.get('/api/health', async (_req: Request, res: Response) => {
  const state = stellarService.getState();
  // If we haven't completed our first RPC poll yet, wait once quickly
  const latestState = state.lastPolledAt ? state : await stellarService.pollOnce();

  res.json({
    ok: true,
    service: 'muxsweep-api',
    version: '1.0.0',
    mode: latestState.mode,
    notice:
      'Accounts, balances, bridge transfers and prices from this API are simulated. The web app reads Stellar Testnet directly.',
    stellar: {
      connected: latestState.connected,
      rpcUrl: latestState.rpcUrl,
      latestLedger: latestState.latestLedger,
      protocolVersion: latestState.protocolVersion,
      rpcLatencyMs: latestState.rpcLatencyMs,
      lastPolledAt: latestState.lastPolledAt,
      deploymentsLoaded: latestState.deploymentsLoaded,
      vaultContractId: latestState.vaultContractId,
      oracleGuardContractId: latestState.oracleGuardContractId,
      cctpForwarderContractId: latestState.cctpForwarderContractId,
      usdcSacContractId: latestState.usdcSacContractId,
      xlmSacContractId: latestState.xlmSacContractId,
      blendTestnetV2Pool: 'CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF',
      reflectorExternalOracle: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
      reflectorDexOracle: 'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP',
      onChainEventsObserved: latestState.onChainEventsObserved,
      error: latestState.error,
    },
    cap0084: {
      prefix: 'W',
      versionByteHex: '0xB0',
      nativeSdkSupported: hasNativeSdkMuxedContractSupport(),
      codec: hasNativeSdkMuxedContractSupport()
        ? 'stellar-sdk-17.5-native+spec-verified'
        : 'spec-verified-cap0084-fallback',
    },
    cctp: {
      destinationDomain: STELLAR_CCTP_DOMAIN,
      forwarderContract: latestState.cctpForwarderContractId,
      stellarContracts: STELLAR_TESTNET_CCTP_CONTRACTS,
      supportedSources: Object.keys(CCTP_SOURCE_CHAINS),
    },
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/overview', (_req: Request, res: Response) => {
  res.json(engine.getOverview());
});

// ---------------------------------------------------------------------------
// Virtual CAP-0084 W... Accounts
// ---------------------------------------------------------------------------

app.get('/api/accounts', (_req: Request, res: Response) => {
  const accounts = engine.getAccounts();
  res.json({
    count: accounts.length,
    vaultContractId: stellarService.getVaultContractId(),
    accounts,
  });
});

app.get('/api/accounts/:muxedId', (req: Request, res: Response, next: NextFunction) => {
  try {
    const account = engine.getAccountByMuxedId(String(req.params.muxedId));
    if (!account) {
      res.status(404).json({
        error: `Virtual account #${req.params.muxedId} not found`,
        code: 'ACCOUNT_NOT_FOUND',
      });
      return;
    }
    res.json({
      account,
      breakdown: decodeMuxedBreakdown(account.wAddress),
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/accounts/spawn', (req: Request, res: Response) => {
  const parsed = spawnAccountsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  const result = engine.spawnAccounts(parsed.data);
  res.status(201).json(result);
});

app.post('/api/accounts/:muxedId/deposit', (req: Request, res: Response, next: NextFunction) => {
  const parsed = depositSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  try {
    const result = engine.deposit({
      muxedId: String(req.params.muxedId),
      ...parsed.data,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/accounts/:muxedId/withdraw', (req: Request, res: Response, next: NextFunction) => {
  const parsed = withdrawSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  try {
    const result = engine.withdraw({
      muxedId: String(req.params.muxedId),
      ...parsed.data,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Simulated Circle CCTP bridge
// ---------------------------------------------------------------------------

app.get('/api/cctp/transfers', (_req: Request, res: Response) => {
  res.json({
    destinationDomain: STELLAR_CCTP_DOMAIN,
    cctpForwarder: stellarService.getCctpForwarderContractId(),
    stellarContracts: STELLAR_TESTNET_CCTP_CONTRACTS,
    sourceChains: CCTP_SOURCE_CHAINS,
    transfers: cctpService.getTransfers(),
  });
});

app.post('/api/cctp/initiate', (req: Request, res: Response, next: NextFunction) => {
  const parsed = cctpInitiateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }

  try {
    const transfer = engine.initiateCctpTransfer(parsed.data);
    res.status(201).json({
      transfer,
      forwarderPayload: {
        destinationDomain: transfer.destinationDomain,
        cctpForwarder: transfer.cctpForwarder,
        mintRecipient: transfer.mintRecipientBytes32,
        destinationCaller: transfer.destinationCallerBytes32,
        hookData: transfer.hookDataHex,
        hookRecipient: stellarService.getVaultContractId(),
        targetWAddress: transfer.wAddress,
        muxedId: transfer.muxedId,
        evmAmountMicroUsdc: transfer.amountU64Micro,
        stellarAmountStroops: transfer.amountStellarStroops,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Simulated safety check
// ---------------------------------------------------------------------------

app.get('/api/oracle/status', (_req: Request, res: Response) => {
  res.json(engine.getOracleStatus());
});

app.post('/api/oracle/simulate-attack', (req: Request, res: Response) => {
  const parsed = oracleAttackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }
  const status = engine.simulateOracleAttack(parsed.data.type);
  res.json(status);
});

app.post('/api/oracle/reset', (_req: Request, res: Response) => {
  const status = engine.resetOracle();
  res.json(status);
});

// ---------------------------------------------------------------------------
// Simulated sweep and harvest
// ---------------------------------------------------------------------------

app.post('/api/sweep', (_req: Request, res: Response, next: NextFunction) => {
  try {
    const result = engine.sweep();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.post('/api/harvest', (_req: Request, res: Response) => {
  const result = engine.harvest();
  res.json(result);
});

// ---------------------------------------------------------------------------
// CAP-0084 Protocol Inspector
// ---------------------------------------------------------------------------

app.get('/api/inspect/:wAddress', (req: Request, res: Response) => {
  const wAddress = decodeURIComponent(String(req.params.wAddress));
  const breakdown = decodeMuxedBreakdown(wAddress);
  const matchingAccount =
    breakdown.valid && breakdown.muxedId
      ? engine.getAccountByMuxedId(breakdown.muxedId) ?? null
      : null;

  res.status(breakdown.valid ? 200 : 400).json({
    ...breakdown,
    registeredAccount: matchingAccount,
  });
});

app.post('/api/inspect/encode', (req: Request, res: Response, next: NextFunction) => {
  const parsed = encodeInspectSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json(formatZodError(parsed.error));
    return;
  }
  try {
    const contractId = parsed.data.contractId || stellarService.getVaultContractId();
    const wAddress = encodeMuxedContractAddress(contractId, parsed.data.muxedId);
    res.json(decodeMuxedBreakdown(wAddress));
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------------
// Activity Events & Real-Time SSE Stream
// ---------------------------------------------------------------------------

app.get('/api/events', (req: Request, res: Response) => {
  const limit = Number(req.query.limit || 50);
  res.json({
    events: engine.getEvents(Number.isFinite(limit) ? limit : 50),
  });
});

app.get('/api/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (eventName: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  // Initial snapshot so UI hydrates instantly on connect
  sendEvent('hello', {
    overview: engine.getOverview(),
    events: engine.getEvents(25),
  });

  const onEngineEvent = (payload: { event: string; data: unknown }) => {
    sendEvent(payload.event, payload.data);
  };

  engine.on('sse', onEngineEvent);

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    engine.off('sse', onEngineEvent);
    if (!res.writableEnded) {
      res.end();
    }
  });
});

// ---------------------------------------------------------------------------
// Error Handler
// ---------------------------------------------------------------------------

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as {
    statusCode?: number;
    code?: string;
    message?: string;
    oracle?: unknown;
  };
  const status = typeof e.statusCode === 'number' ? e.statusCode : 500;
  res.status(status).json({
    error: e.message || 'Internal server error',
    code: e.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    ...(e.oracle ? { oracle: e.oracle } : {}),
  });
});

const server = app.listen(PORT, () => {
  console.log(`[muxsweep-api] Listening on http://localhost:${PORT}`);
  console.log(`[muxsweep-api] Vault Contract: ${stellarService.getVaultContractId()}`);
  console.log(`[muxsweep-api] CCTP Forwarder (Domain 27): ${stellarService.getCctpForwarderContractId()}`);
});

export function shutdown(exitProcess = true): Promise<void> {
  engine.stopTickLoop();
  stellarService.stopPolling();
  cctpService.dispose();
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
      if (exitProcess) process.exit(0);
    });
  });
}

export { app, server };

process.on('SIGINT', () => void shutdown(true));
process.on('SIGTERM', () => void shutdown(true));
