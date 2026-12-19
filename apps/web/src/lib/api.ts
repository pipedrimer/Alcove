import type { NetworkMode, ProtocolConfig } from '../types/treasury';
import { DEFAULT_CONTRACT_IDS } from './muxedAddress';

const IS_LOCAL_HOST =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

const CONFIGURED_API_BASE = (
  import.meta.env.VITE_API_BASE_URL as string | undefined
)?.replace(/\/$/, '');

const API_BASE = CONFIGURED_API_BASE || (IS_LOCAL_HOST ? 'http://localhost:4001/api' : '');

const SOROBAN_TESTNET_RPC =
  (import.meta.env.VITE_STELLAR_RPC_URL as string | undefined) ||
  'https://soroban-testnet.stellar.org';

const HORIZON_TESTNET =
  (import.meta.env.VITE_STELLAR_HORIZON_URL as string | undefined) ||
  'https://horizon-testnet.stellar.org';

export function getDefaultProtocolConfig(mode: NetworkMode): ProtocolConfig {
  return {
    network: mode,
    rpcUrl: SOROBAN_TESTNET_RPC,
    horizonUrl: HORIZON_TESTNET,
    apiBaseUrl: API_BASE,
    protocolVersion: 30,
    omnibusVaultId:
      (import.meta.env.VITE_OMNIBUS_VAULT_ID as string | undefined) ||
      DEFAULT_CONTRACT_IDS.omnibusVault,
    cctpForwarderId:
      (import.meta.env.VITE_CCTP_FORWARDER_ID as string | undefined) ||
      DEFAULT_CONTRACT_IDS.cctpForwarder,
    cctpTokenMessengerMinterId: DEFAULT_CONTRACT_IDS.cctpTokenMessengerMinter,
    cctpMessageTransmitterId: DEFAULT_CONTRACT_IDS.cctpMessageTransmitter,
    yieldAdapterId:
      (import.meta.env.VITE_YIELD_ADAPTER_ID as string | undefined) ||
      DEFAULT_CONTRACT_IDS.yieldAdapter,
    blendTestnetPoolId: DEFAULT_CONTRACT_IDS.blendTestnetPool,
    oracleGuardId:
      (import.meta.env.VITE_ORACLE_GUARD_ID as string | undefined) ||
      DEFAULT_CONTRACT_IDS.oracleGuard,
    reflectorExternalOracleId: DEFAULT_CONTRACT_IDS.reflectorExternalOracle,
    reflectorDexOracleId: DEFAULT_CONTRACT_IDS.reflectorDexOracle,
    usdcAssetId:
      (import.meta.env.VITE_USDC_ASSET_ID as string | undefined) ||
      DEFAULT_CONTRACT_IDS.usdcAsset,
    xlmAssetId: DEFAULT_CONTRACT_IDS.xlmAsset,
    baseSepoliaTokenMessengerV2: DEFAULT_CONTRACT_IDS.baseSepoliaTokenMessengerV2,
    baseSepoliaUsdc: DEFAULT_CONTRACT_IDS.baseSepoliaUsdc,
    stellarExpertBase: 'https://stellar.expert/explorer/testnet',
    baseSepoliaDomain: 6,
    stellarDomain: 27,
  };
}

export interface ApiHealthResult {
  online: boolean;
  latencyMs: number;
  contracts?: Partial<{
    omnibusVaultId: string;
    cctpForwarderId: string;
    yieldAdapterId: string;
    oracleGuardId: string;
    usdcAssetId: string;
  }>;
  latestLedger?: number;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = 2400
): Promise<T | null> {
  if (!url || url.startsWith('/')) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export const treasuryApi = {
  baseUrl: API_BASE,

  async checkHealth(): Promise<ApiHealthResult> {
    if (!API_BASE) {
      return { online: false, latencyMs: 0 };
    }
    const start = performance.now();
    const data = await fetchJsonWithTimeout<Record<string, unknown>>(
      `${API_BASE}/health`,
      { method: 'GET' },
      2000
    );
    const latencyMs = Math.round(performance.now() - start);

    if (!data) {
      return { online: false, latencyMs };
    }

    const contractsRaw = (data.contracts ?? {}) as Record<string, string | undefined>;
    return {
      online: true,
      latencyMs,
      latestLedger: typeof data.latestLedger === 'number' ? data.latestLedger : undefined,
      contracts: {
        omnibusVaultId: contractsRaw.omnibusVaultId || contractsRaw.omnibusVault,
        cctpForwarderId: contractsRaw.cctpForwarderId || contractsRaw.cctpForwarder,
        yieldAdapterId: contractsRaw.yieldAdapterId || contractsRaw.yieldAdapter,
        oracleGuardId: contractsRaw.oracleGuardId || contractsRaw.oracleGuard,
        usdcAssetId: contractsRaw.usdcAssetId || contractsRaw.usdcAsset,
      },
    };
  },

  async probeStellarTestnetLedger(): Promise<{ reachable: boolean; sequence?: number }> {
    const res = await fetchJsonWithTimeout<{
      result?: { sequence?: number; protocolVersion?: number };
    }>(
      SOROBAN_TESTNET_RPC,
      {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getLatestLedger',
        }),
      },
      3000
    );
    if (res?.result?.sequence) {
      return { reachable: true, sequence: res.result.sequence };
    }
    return { reachable: false };
  },

  async syncSpawn(payload: {
    count: number;
    prefix: string;
    asset: string;
    accounts: Array<{ muxId: string; wAddress: string; label: string }>;
  }): Promise<boolean> {
    const res = await fetchJsonWithTimeout<unknown>(`${API_BASE}/accounts/spawn`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res !== null;
  },

  async syncDeposit(payload: {
    muxId: string;
    wAddress: string;
    amountUsdc: number;
    source: string;
  }): Promise<{ txHash?: string } | null> {
    return fetchJsonWithTimeout<{ txHash?: string }>(
      `${API_BASE}/accounts/${encodeURIComponent(payload.muxId)}/deposit`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount: payload.amountUsdc,
          rail: payload.source === 'cctp' ? 'cctp_base' : 'native_w',
        }),
      }
    );
  },

  async syncWithdraw(payload: {
    muxId: string;
    wAddress: string;
    amountUsdc: number;
  }): Promise<{ txHash?: string } | null> {
    return fetchJsonWithTimeout<{ txHash?: string }>(
      `${API_BASE}/accounts/${encodeURIComponent(payload.muxId)}/withdraw`,
      {
        method: 'POST',
        body: JSON.stringify({
          amount: payload.amountUsdc,
          destination: payload.wAddress,
        }),
      }
    );
  },

  async syncSweep(payload: {
    amountUsdc: number;
    targetAllocationPct: number;
  }): Promise<{ txHash?: string } | null> {
    return fetchJsonWithTimeout<{ txHash?: string }>(`${API_BASE}/sweep`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async syncCctp(payload: {
    recipientMuxId: string;
    recipientWAddress: string;
    amountUsdc: number;
    sourceChain: string;
  }): Promise<{ txHash?: string; attestationId?: string } | null> {
    const chainMap: Record<string, string> = {
      'Base Sepolia': 'base_sepolia',
      'Ethereum Sepolia': 'ethereum_sepolia',
      'Arbitrum Sepolia': 'arbitrum_sepolia',
    };
    return fetchJsonWithTimeout<{ txHash?: string; attestationId?: string }>(
      `${API_BASE}/cctp/initiate`,
      {
        method: 'POST',
        body: JSON.stringify({
          sourceChain: chainMap[payload.sourceChain] ?? 'base_sepolia',
          muxedId: Number(payload.recipientMuxId),
          amount: payload.amountUsdc,
        }),
      }
    );
  },

  async syncOracleAction(
    action: 'simulate-attack' | 'reset',
    payload?: Record<string, unknown>
  ): Promise<boolean> {
    const body =
      action === 'simulate-attack'
        ? { type: 'yieldblox_vwap', ...(payload ?? {}) }
        : (payload ?? {});
    const res = await fetchJsonWithTimeout<unknown>(`${API_BASE}/oracle/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return res !== null;
  },
};
