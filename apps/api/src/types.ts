export type AssetSleeveSymbol = 'USDC' | 'USDT0' | 'YLDS' | 'MGUSD';

export type AccountCategory =
  | 'Payroll'
  | 'Remittance'
  | 'Escrow'
  | 'AI Agent'
  | 'FX Corridor'
  | 'Settlement'
  | 'RWA Reserve'
  | 'Treasury';

export type DepositRail = 'native_w' | 'cctp_base' | 'cctp_eth';

export type OracleAttackType = 'yieldblox_vwap' | 'depeg' | 'stale';

export type CctpStage =
  | 'burn_confirmed'
  | 'iris_attested'
  | 'stellar_minted'
  | 'swept';

export interface DeploymentsConfig {
  network?: string;
  rpcUrl?: string;
  vaultContractId?: string;
  oracleGuardContractId?: string;
  cctpForwarderContractId?: string;
  usdcSacContractId?: string;
  deployedAt?: string;
}

export interface MuxedAddressBreakdown {
  valid: boolean;
  error?: string;
  wAddress: string;
  addressType: 'SC_ADDRESS_TYPE_MUXED_CONTRACT' | 'UNKNOWN';
  prefix: string;
  rawLengthBytes: number;
  encodedLengthChars: number;
  contractId: string;
  muxedId: string;
  versionByte: number;
  versionByteHex: string;
  versionByteBinary: string;
  contractHashHex: string;
  muxedIdHex: string;
  checksumHex: string;
  checksumValid: boolean;
  nativeSdkSupported: boolean;
  specReference: string;
}

export interface VirtualAccount {
  id: string;
  muxedId: string;
  label: string;
  category: AccountCategory;
  sleeve: AssetSleeveSymbol;
  wAddress: string;
  vaultContractId: string;
  principal: number;
  shares: number;
  balance: number;
  yieldEarned: number;
  apy: number;
  createdAt: string;
  lastActivityAt: string;
  depositCount: number;
  withdrawalCount: number;
  status: 'active' | 'sweeping';
}

export interface AssetSleeve {
  symbol: AssetSleeveSymbol;
  name: string;
  protocol: string;
  apy: number;
  tvl: number;
  idleBalance: number;
  sweptBalance: number;
  sharePrice: number;
  accountCount: number;
  allocationPct: number;
  riskTier: 'Core' | 'Institutional' | 'RWA';
  color: string;
}

export interface OracleFeedTelemetry {
  name: string;
  price: number;
  depegBps: number;
  ageSeconds: number;
}

export interface OracleStatus {
  healthy: boolean;
  circuitBreakerTripped: boolean;
  sweepsBlocked: boolean;
  withdrawalsOpen: true;
  activeAttack: OracleAttackType | null;
  reason: string;
  trippedAt: string | null;
  divergenceBps: number;
  maxDivergenceBps: number;
  depegBps: number;
  maxDepegBps: number;
  stalenessSeconds: number;
  maxStalenessSeconds: number;
  feeds: OracleFeedTelemetry[];
  lastCheckedAt: string;
}

export interface CctpTransfer {
  id: string;
  simulated: true;
  sourceChain: 'base_sepolia' | 'ethereum_sepolia' | 'arbitrum_sepolia';
  sourceDomain: number;
  destinationChain: 'stellar_testnet';
  destinationDomain: 27;
  muxedId: string;
  accountLabel: string;
  wAddress: string;
  amount: number;
  amountU64Micro: string;
  amountStellarStroops: string;
  cctpForwarder: string;
  mintRecipientBytes32: string;
  destinationCallerBytes32: string;
  hookDataHex: string;
  /** Only set when the caller passed the hash of a real burn. */
  sourceTxHash: string | null;
  irisStatus: 'pending' | 'complete' | 'simulated';
  attestationHex: string | null;
  stage: CctpStage;
  stages: Array<{
    stage: CctpStage;
    label: string;
    status: 'pending' | 'active' | 'completed' | 'blocked';
    timestamp: string | null;
    detail: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface TreasuryEvent {
  id: string;
  type:
    | 'account_spawned'
    | 'deposit'
    | 'withdraw'
    | 'sweep'
    | 'harvest'
    | 'cctp_initiated'
    | 'cctp_stage'
    | 'oracle_tripped'
    | 'oracle_reset'
    | 'stellar_event';
  timestamp: string;
  title: string;
  description: string;
  /** False only for transfers observed on Stellar Testnet. */
  simulated: boolean;
  amount?: number;
  asset?: AssetSleeveSymbol;
  muxedId?: string;
  wAddress?: string;
  /** Never set on simulated events. */
  txHash?: string;
  severity: 'info' | 'success' | 'warning' | 'danger';
  meta?: Record<string, unknown>;
}

export interface YieldHistoryPoint {
  timestamp: string;
  label: string;
  tvl: number;
  sharePrice: number;
  apy: number;
  cumulativeYield: number;
}

export interface StellarNetworkState {
  connected: boolean;
  /** Balances and actions are always simulated; only the ledger and transfer events are read live. */
  mode: 'simulation';
  rpcUrl: string;
  networkPassphrase: string;
  latestLedger: number | null;
  protocolVersion: number | null;
  rpcLatencyMs: number | null;
  lastPolledAt: string | null;
  deploymentsLoaded: boolean;
  vaultContractId: string;
  oracleGuardContractId: string;
  cctpForwarderContractId: string;
  usdcSacContractId: string;
  xlmSacContractId: string;
  onChainEventsObserved: number;
  error?: string;
}
