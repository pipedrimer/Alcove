export type NavViewId =
  | 'overview'
  | 'factory'
  | 'cctp'
  | 'yield'
  | 'oracle'
  | 'inspector';

export type NetworkMode = 'sandbox' | 'testnet';

export type WalletProvider = 'varial' | 'testnet-burner' | 'metamask-stellar' | 'demo';

export type AssetSymbol = 'USDC' | 'USDT0' | 'YLDS' | 'MGUSD';

export interface WalletState {
  connected: boolean;
  provider: WalletProvider | null;
  publicKey: string | null;
  network: string;
  networkPassphrase: string;
  xlmBalance: number;
  usdcBalance: number;
  varialDetected: boolean;
  connecting: boolean;
  error: string | null;
}

export interface VirtualAccount {
  id: string;
  /** Unsigned 64-bit mux identifier as decimal string */
  muxId: string;
  /** Real CAP-0084 69-char W... StrKey muxed contract address */
  wAddress: string;
  /** Underlying Omnibus Vault Contract ID (C...) */
  contractId: string;
  label: string;
  customerRef: string;
  asset: AssetSymbol;
  principalUsdc: number;
  /** Vault shares owned in Omnibus share-index accounting */
  shares: number;
  accruedYieldUsdc: number;
  totalValueUsdc: number;
  createdAt: string;
  lastActivityAt: string;
  status: 'active' | 'sweeping' | 'idle';
  depositCount: number;
  sourceChannel: 'native-stellar' | 'cctp-base' | 'batch-factory';
  deployCostUsd: number;
}

export type CctpStage = 'burn' | 'attestation' | 'forwarder' | 'swept';

export interface CctpTransfer {
  id: string;
  sourceChain: 'Base Sepolia' | 'Ethereum Sepolia' | 'Arbitrum Sepolia';
  sourceDomain: number;
  destDomain: number;
  txHashBase: string;
  irisAttestationId: string;
  stellarTxHash: string | null;
  recipientMuxId: string;
  recipientWAddress: string;
  recipientLabel: string;
  amountUsdc: number;
  stage: CctpStage;
  progress: number;
  createdAt: string;
  completedAt: string | null;
  feeUsd: number;
  hookPayloadHex: string;
}

export interface YieldSleeve {
  id: string;
  symbol: AssetSymbol;
  name: string;
  protocol: string;
  apyBps: number;
  allocationPct: number;
  deployedUsdc: number;
  liquidityBufferUsdc: number;
  shareIndex: number;
  riskTier: 'Institutional Grade A' | 'Sovereign T-Bill' | 'Overcollateralized Pool' | 'Omnichain Reserve';
  contractId: string;
  utilizationPct: number;
}

export interface OracleFeed {
  id: string;
  provider: 'Reflector' | 'RedStone' | 'Pyth';
  pair: string;
  priceUsd: number;
  referenceUsd: number;
  deviationBps: number;
  updatedAt: string;
  stalenessSec: number;
  status: 'healthy' | 'warning' | 'tripped';
  weightPct: number;
  contractAddress: string;
}

export interface OracleTelemetryPoint {
  time: string;
  reflector: number;
  redstone: number;
  pyth: number;
  deviationBps: number;
}

export interface OracleState {
  circuitBreakerTripped: boolean;
  maxDeviationBps: number;
  currentDeviationBps: number;
  feeds: OracleFeed[];
  attackActive: boolean;
  attackScenario: string | null;
  trippedAt: string | null;
  sweepsHalted: boolean;
  withdrawalsOpen: boolean;
  lastCheckAt: string;
  protectedCapitalUsdc: number;
  telemetry: OracleTelemetryPoint[];
}

export type SettlementEventType =
  | 'spawn'
  | 'deposit'
  | 'withdraw'
  | 'cctp_inbound'
  | 'sweep'
  | 'harvest'
  | 'oracle_trip'
  | 'oracle_reset';

export interface SettlementEvent {
  id: string;
  timestamp: string;
  type: SettlementEventType;
  title: string;
  subtitle: string;
  amountUsdc?: number;
  wAddress?: string;
  muxId?: string;
  txHash: string;
  network: NetworkMode;
  status: 'finalized' | 'pending' | 'blocked';
}

export interface YieldHistoryPoint {
  label: string;
  timestamp: string;
  tvlUsdc: number;
  deployedUsdc: number;
  yieldAccruedUsdc: number;
  shareIndex: number;
  apyPct: number;
}

export interface ProtocolConfig {
  network: NetworkMode;
  rpcUrl: string;
  horizonUrl: string;
  apiBaseUrl: string;
  protocolVersion: number;
  omnibusVaultId: string;
  cctpForwarderId: string;
  cctpTokenMessengerMinterId: string;
  cctpMessageTransmitterId: string;
  yieldAdapterId: string;
  blendTestnetPoolId: string;
  oracleGuardId: string;
  reflectorExternalOracleId: string;
  reflectorDexOracleId: string;
  usdcAssetId: string;
  xlmAssetId: string;
  baseSepoliaTokenMessengerV2: string;
  baseSepoliaUsdc: string;
  stellarExpertBase: string;
  baseSepoliaDomain: number;
  stellarDomain: number;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'cyan' | 'emerald' | 'gold' | 'crimson';
}

export interface MuxedAddressBreakdown {
  wAddress: string;
  valid: boolean;
  contractId: string;
  versionByteHex: string;
  versionByteDecimal: number;
  versionChar: string;
  contractHashHex: string;
  muxIdDecimal: string;
  muxIdHex: string;
  crc16Hex: string;
  crc16Valid: boolean;
  rawBytesLength: number;
  rawHex: string;
}
