export type NavViewId = 'overview' | 'factory' | 'cctp' | 'yield' | 'oracle' | 'inspector';

/** `testnet` shows and signs real Stellar Testnet state. `sandbox` is a local simulation. */
export type NetworkMode = 'sandbox' | 'testnet';

export type WalletProvider = 'varial' | 'testnet-burner';

export type AssetSymbol = 'USDC' | 'USDT0' | 'YLDS' | 'MGUSD';

export interface WalletState {
  connected: boolean;
  provider: WalletProvider | null;
  publicKey: string | null;
  /** null while the balance is unknown. */
  xlmBalance: number | null;
  varialDetected: boolean;
  connecting: boolean;
  error: string | null;
}

/** A Testnet account created in this browser. Its balance and owner are read from the vault. */
export interface TestnetAccount {
  /** Unsigned 64-bit ID as a decimal string. */
  muxId: string;
  wAddress: string;
  label: string;
  createdAt: string | null;
}

/** A sample account of the simulation. */
export interface SandboxAccount {
  muxId: string;
  wAddress: string;
  label: string;
  customerRef: string;
  asset: AssetSymbol;
  shares: number;
  /** Deposits minus withdrawals, in USD. */
  netDeposits: number;
  createdAt: string;
}

export type SourceChain = 'Base Sepolia' | 'Ethereum Sepolia' | 'Arbitrum Sepolia';
export type CctpStage = 'burn' | 'attestation' | 'forwarder' | 'credited';

/** A simulated transfer. It has no transaction hashes because nothing is sent. */
export interface SimulatedTransfer {
  id: string;
  sourceChain: SourceChain;
  recipientMuxId: string;
  recipientLabel: string;
  amountUsd: number;
  stage: CctpStage;
  createdAt: string;
}

export interface YieldSleeve {
  symbol: AssetSymbol;
  title: string;
  description: string;
  apyPct: number;
  weightPct: number;
}

export type SettlementEventType =
  | 'deposit'
  | 'claim'
  | 'transfer'
  | 'hold'
  | 'collect'
  | 'release'
  | 'withdraw'
  | 'fund'
  | 'spawn'
  | 'bridge'
  | 'sweep'
  | 'harvest'
  | 'oracle_trip'
  | 'oracle_reset';

interface EventBase {
  id: string;
  timestamp: string;
  type: SettlementEventType;
  title: string;
  muxId?: string;
}

/** Only created after Stellar Testnet confirmed the transaction. */
export interface LiveEvent extends EventBase {
  txHash: string;
  ledger: number;
  amountXlm?: number;
}

/** Has no hash, so the interface cannot link it to an explorer. */
export interface SandboxEvent extends EventBase {
  amountUsd?: number;
  blocked?: boolean;
}

export interface ProtocolConfig {
  rpcUrl: string;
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
