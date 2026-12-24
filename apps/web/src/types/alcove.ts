export type NavViewId = 'overview' | 'accounts' | 'statements' | 'proofs';

export type WalletProvider = 'varial' | 'testnet-burner';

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

/** An account created in this browser. Its balance and owner are read from the vault. */
export interface Account {
  /** Unsigned 64-bit ID as a decimal string. */
  muxId: string;
  wAddress: string;
  label: string;
  createdAt: string | null;
}

export type ActivityType =
  | 'claim'
  | 'deposit'
  | 'transfer'
  | 'hold'
  | 'collect'
  | 'release'
  | 'withdraw'
  | 'admin';

/** Only created after Stellar Testnet confirmed the transaction. */
export interface ActivityEvent {
  id: string;
  timestamp: string;
  type: ActivityType;
  title: string;
  muxId?: string;
  txHash: string;
  ledger: number;
  amountXlm?: number;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: 'cyan' | 'emerald' | 'gold' | 'crimson';
}
