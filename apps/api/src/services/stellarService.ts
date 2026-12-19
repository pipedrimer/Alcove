import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrKey, xdr, scValToNative } from '@stellar/stellar-sdk';
import { deterministicContractIdFromSeed } from '../lib/muxedAddress.js';
import type { StellarNetworkState } from '../types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_RPC_URL = process.env.STELLAR_RPC_URL || 'https://soroban-testnet.stellar.org';
const DEFAULT_PASSPHRASE =
  process.env.STELLAR_NETWORK_PASSPHRASE || 'Test SDF Network ; September 2015';
const DEFAULT_CCTP_FORWARDER =
  process.env.CCTP_FORWARDER_CONTRACT ||
  'CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ';
const DEFAULT_USDC_SAC =
  process.env.TESTNET_USDC_SAC ||
  'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

// Spec-valid deterministic Soroban C... contract IDs used when config/deployments.json
// does not yet contain live deployed Testnet contract IDs.
const FALLBACK_VAULT_CONTRACT_ID = deterministicContractIdFromSeed('muxsweep-omnibus-vault-v1');
const FALLBACK_ORACLE_CONTRACT_ID = deterministicContractIdFromSeed('muxsweep-sep40-oracle-guard-v1');

interface RawDeploymentsFile {
  network?: string;
  rpcUrl?: string;
  networkPassphrase?: string;
  deployedAt?: string | null;
  status?: string;
  externalContracts?: {
    usdcSac?: string | null;
    nativeXlmSac?: string | null;
    cctpForwarder?: string | null;
  };
  contracts?: {
    oracleGuard?: { contractId?: string | null } | string | null;
    yieldAdapter?: { contractId?: string | null } | string | null;
    omnibusVault?: { contractId?: string | null } | string | null;
  };
  vaultContractId?: string | null;
  oracleGuardContractId?: string | null;
  cctpForwarderContractId?: string | null;
  usdcSacContractId?: string | null;
}

export interface OnChainMuxedTransfer {
  txHash: string;
  ledger: number;
  contractId: string;
  from: string;
  to: string;
  toMuxedId: string | null;
  amountUsdc: number;
  timestamp: string;
}

type OnChainEventListener = (event: OnChainMuxedTransfer) => void;
type VaultContractChangedListener = (newVaultContractId: string) => void;

function extractContractId(
  entry: { contractId?: string | null } | string | null | undefined
): string | null {
  if (!entry) return null;
  const candidate = typeof entry === 'string' ? entry : entry.contractId;
  if (candidate && StrKey.isValidContract(candidate)) {
    return candidate;
  }
  return null;
}

export class StellarService {
  private deploymentsPath: string;
  private lastDeploymentsMtime = 0;
  private state: StellarNetworkState;
  private pollTimer: NodeJS.Timeout | null = null;
  private lastEventLedger: number | null = null;
  private seenEventIds = new Set<string>();
  private eventListeners = new Set<OnChainEventListener>();
  private contractChangeListeners = new Set<VaultContractChangedListener>();
  private onChainUsdcBalance: number | null = null;
  private inFlightPoll: Promise<StellarNetworkState> | null = null;

  constructor() {
    this.deploymentsPath =
      process.env.DEPLOYMENTS_PATH ||
      path.resolve(__dirname, '../../../../config/deployments.json');

    this.state = {
      connected: false,
      mode: 'hybrid-sandbox',
      rpcUrl: DEFAULT_RPC_URL,
      networkPassphrase: DEFAULT_PASSPHRASE,
      latestLedger: null,
      protocolVersion: null,
      rpcLatencyMs: null,
      lastPolledAt: null,
      deploymentsLoaded: false,
      vaultContractId: FALLBACK_VAULT_CONTRACT_ID,
      oracleGuardContractId: FALLBACK_ORACLE_CONTRACT_ID,
      cctpForwarderContractId: DEFAULT_CCTP_FORWARDER,
      usdcSacContractId: DEFAULT_USDC_SAC,
      onChainEventsObserved: 0,
    };

    this.loadDeploymentsIfUpdated();
  }

  public onMuxedTransfer(listener: OnChainEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  public onVaultContractChanged(listener: VaultContractChangedListener): () => void {
    this.contractChangeListeners.add(listener);
    return () => this.contractChangeListeners.delete(listener);
  }

  public getState(): StellarNetworkState {
    return { ...this.state };
  }

  public getVaultContractId(): string {
    return this.state.vaultContractId;
  }

  public getCctpForwarderContractId(): string {
    return this.state.cctpForwarderContractId;
  }

  public getOnChainUsdcBalance(): number | null {
    return this.onChainUsdcBalance;
  }

  public loadDeploymentsIfUpdated(): boolean {
    try {
      if (!fs.existsSync(this.deploymentsPath)) {
        return false;
      }
      const stat = fs.statSync(this.deploymentsPath);
      if (stat.mtimeMs === this.lastDeploymentsMtime) {
        return false;
      }
      this.lastDeploymentsMtime = stat.mtimeMs;

      const raw = JSON.parse(
        fs.readFileSync(this.deploymentsPath, 'utf8')
      ) as RawDeploymentsFile;

      const prevVault = this.state.vaultContractId;
      const liveVault =
        extractContractId(raw.contracts?.omnibusVault) ||
        extractContractId(raw.vaultContractId);
      const liveOracle =
        extractContractId(raw.contracts?.oracleGuard) ||
        extractContractId(raw.oracleGuardContractId);
      const liveForwarder =
        extractContractId(raw.externalContracts?.cctpForwarder) ||
        extractContractId(raw.cctpForwarderContractId);
      const liveUsdc =
        extractContractId(raw.externalContracts?.usdcSac) ||
        extractContractId(raw.usdcSacContractId);

      if (raw.rpcUrl) this.state.rpcUrl = raw.rpcUrl;
      if (raw.networkPassphrase) this.state.networkPassphrase = raw.networkPassphrase;
      if (liveForwarder) this.state.cctpForwarderContractId = liveForwarder;
      if (liveUsdc) this.state.usdcSacContractId = liveUsdc;
      if (liveOracle) this.state.oracleGuardContractId = liveOracle;

      if (liveVault) {
        this.state.vaultContractId = liveVault;
        this.state.deploymentsLoaded = true;
      } else {
        this.state.deploymentsLoaded = false;
      }

      this.updateMode();

      if (liveVault && liveVault !== prevVault) {
        for (const cb of this.contractChangeListeners) {
          cb(liveVault);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private updateMode(): void {
    this.state.mode =
      this.state.connected && this.state.deploymentsLoaded
        ? 'testnet'
        : 'hybrid-sandbox';
  }

  private async rpcCall<T>(method: string, params?: unknown): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(this.state.rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method,
          ...(params !== undefined ? { params } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`RPC HTTP ${response.status}: ${response.statusText}`);
      }
      const json = (await response.json()) as {
        result?: T;
        error?: { code: number; message: string };
      };
      if (json.error) {
        throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
      }
      if (json.result === undefined) {
        throw new Error(`RPC ${method} returned empty result`);
      }
      return json.result;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async pollOnce(): Promise<StellarNetworkState> {
    if (this.inFlightPoll) {
      return this.inFlightPoll;
    }
    this.inFlightPoll = this.executePollOnce().finally(() => {
      this.inFlightPoll = null;
    });
    return this.inFlightPoll;
  }

  private async executePollOnce(): Promise<StellarNetworkState> {
    this.loadDeploymentsIfUpdated();
    const started = Date.now();
    try {
      // getHealth + getVersionInfo are lightweight (~200B each vs >500KB for getLatestLedger metadataXdr)
      const [health, versionInfo] = await Promise.all([
        this.rpcCall<{
          status: string;
          latestLedger: number;
          oldestLedger?: number;
        }>('getHealth'),
        this.state.protocolVersion === null
          ? this.rpcCall<{ protocolVersion: number }>('getVersionInfo').catch(() => null)
          : Promise.resolve(null),
      ]);

      this.state.connected = health.status === 'healthy' || typeof health.latestLedger === 'number';
      this.state.latestLedger = health.latestLedger;
      if (versionInfo && typeof versionInfo.protocolVersion === 'number') {
        this.state.protocolVersion = versionInfo.protocolVersion;
      }
      this.state.rpcLatencyMs = Date.now() - started;
      this.state.lastPolledAt = new Date().toISOString();
      this.state.error = undefined;
      this.updateMode();

      // Poll SAC transfer events when live vault contract is deployed
      if (this.state.deploymentsLoaded && health.latestLedger > 10) {
        await this.pollSacMuxedTransferEvents(health.latestLedger);
      }
    } catch (err) {
      this.state.connected = false;
      this.state.rpcLatencyMs = Date.now() - started;
      this.state.lastPolledAt = new Date().toISOString();
      this.state.error = err instanceof Error ? err.message : 'Testnet RPC unreachable';
      this.updateMode();
    }
    return this.getState();
  }

  /**
   * Polls Soroban RPC getEvents for Testnet USDC SAC transfer events carrying `to_muxed_id`.
   */
  private async pollSacMuxedTransferEvents(latestLedger: number): Promise<void> {
    try {
      const startLedger =
        this.lastEventLedger !== null
          ? Math.max(this.lastEventLedger, latestLedger - 100)
          : Math.max(1, latestLedger - 50);

      const transferTopicXdr = xdr.ScVal.scvSymbol('transfer').toXDR('base64');

      const res = await this.rpcCall<{
        events?: Array<{
          id: string;
          ledger: number;
          ledgerClosedAt: string;
          contractId: string;
          txHash: string;
          topic: string[];
          value: string;
        }>;
      }>('getEvents', {
        startLedger,
        filters: [
          {
            type: 'contract',
            contractIds: [this.state.usdcSacContractId],
            topics: [[transferTopicXdr, '*', '*', '*']],
          },
        ],
        pagination: { limit: 25 },
      });

      this.lastEventLedger = latestLedger;
      if (!res.events || res.events.length === 0) return;

      for (const ev of res.events) {
        if (this.seenEventIds.has(ev.id)) continue;
        this.seenEventIds.add(ev.id);

        try {
          const decodedTopics = ev.topic.map((t) =>
            scValToNative(xdr.ScVal.fromXDR(t, 'base64'))
          );
          const decodedValue = scValToNative(xdr.ScVal.fromXDR(ev.value, 'base64'));

          const fromAddr = String(decodedTopics[1] ?? '');
          const toAddr = String(decodedTopics[2] ?? '');

          // Check if transfer targets our deployed vault contract or includes to_muxed_id map field
          let amountRaw = 0n;
          let toMuxedId: string | null = null;

          if (typeof decodedValue === 'bigint' || typeof decodedValue === 'number') {
            amountRaw = BigInt(decodedValue);
          } else if (decodedValue && typeof decodedValue === 'object') {
            const valObj = decodedValue as Record<string, unknown>;
            if (valObj.amount !== undefined) {
              amountRaw = BigInt(String(valObj.amount));
            }
            if (valObj.to_muxed_id !== undefined && valObj.to_muxed_id !== null) {
              toMuxedId = String(valObj.to_muxed_id);
            }
          }

          if (toAddr === this.state.vaultContractId || toMuxedId !== null) {
            this.state.onChainEventsObserved += 1;
            const parsed: OnChainMuxedTransfer = {
              txHash: ev.txHash,
              ledger: ev.ledger,
              contractId: ev.contractId,
              from: fromAddr,
              to: toAddr,
              toMuxedId,
              amountUsdc: Number(amountRaw) / 1e7, // Stellar SAC USDC uses 7 decimals
              timestamp: ev.ledgerClosedAt || new Date().toISOString(),
            };
            for (const listener of this.eventListeners) {
              listener(parsed);
            }
          }
        } catch {
          // Ignore non-matching XDR payload formats
        }
      }
    } catch {
      // Non-fatal: event polling retries next interval
    }
  }

  public startPolling(intervalMs = 12_000): void {
    if (this.pollTimer) return;
    void this.pollOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, intervalMs);
    this.pollTimer.unref();
  }

  public stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
