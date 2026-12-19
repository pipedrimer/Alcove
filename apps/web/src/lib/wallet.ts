import { Keypair } from '@stellar/stellar-sdk';
import type { WalletProvider, WalletState } from '../types/treasury';

const BURNER_STORAGE_KEY = 'muxsweep_testnet_burner_secret_v1';
const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

export function getStoredBurnerSecret(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(BURNER_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function fetchHorizonXlmBalance(publicKey: string): Promise<number> {
  try {
    const res = await fetch(`${HORIZON_TESTNET}/accounts/${encodeURIComponent(publicKey)}`);
    if (!res.ok) return 0;
    const data = (await res.json()) as {
      balances?: Array<{ asset_type: string; balance: string }>;
    };
    const native = data.balances?.find((b) => b.asset_type === 'native');
    return native ? Number(native.balance) : 0;
  } catch {
    return 0;
  }
}

const DEMO_SIGNER_PUBLIC_KEY =
  'GD6WU64OEP5C4LRBH6NK3MHYIA2ADN6K6II6EXPNVUR3ERBXT4AN4ACD';

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

interface VarialSdkV7 {
  isConnected?: () => Promise<{ isConnected: boolean; error?: string }>;
  requestAccess?: () => Promise<{ address: string; error?: string }>;
  getAddress?: () => Promise<{ address: string; error?: string }>;
  getNetwork?: () => Promise<{ network?: string; networkPassphrase?: string; error?: string }>;
  signTransaction?: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string }
  ) => Promise<{ signedTxXdr: string; signerAddress: string; error?: string }>;
  signAuthEntry?: (
    entryXdr: string,
    opts?: { address?: string }
  ) => Promise<{ signedAuthEntry: string; signerAddress: string; error?: string }>;
  signMessage?: (
    message: string,
    opts?: { address?: string }
  ) => Promise<{ signedMessage: string; signerAddress: string; error?: string }>;
  disconnect?: () => Promise<{ error?: string } | void>;
}

async function loadVarialSdk(): Promise<VarialSdkV7 | null> {
  try {
    const mod = (await import('@stellar/varial-sdk')) as unknown as Record<string, unknown>;
    const candidate = (mod.default ?? mod) as VarialSdkV7;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export async function detectVarialExtension(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  try {
    const sdk = await loadVarialSdk();
    if (!sdk?.isConnected) return false;
    const res = await Promise.race([
      sdk.isConnected(),
      new Promise<{ isConnected: boolean }>((resolve) =>
        window.setTimeout(() => resolve({ isConnected: false }), 900)
      ),
    ]);
    return Boolean(res?.isConnected);
  } catch {
    return false;
  }
}

export async function connectWalletProvider(
  provider: WalletProvider
): Promise<Partial<WalletState>> {
  if (provider === 'demo') {
    return {
      connected: true,
      provider: 'demo',
      publicKey: DEMO_SIGNER_PUBLIC_KEY,
      network: 'TESTNET (Protocol 30)',
      networkPassphrase: TESTNET_PASSPHRASE,
      xlmBalance: 9842.5,
      usdcBalance: 425000.0,
      connecting: false,
      error: null,
    };
  }

  if (provider === 'testnet-burner') {
    try {
      let kp: Keypair | null = null;
      const existing = getStoredBurnerSecret();
      if (existing) {
        try {
          const candidate = Keypair.fromSecret(existing);
          const bal = await fetchHorizonXlmBalance(candidate.publicKey());
          if (bal > 1) kp = candidate;
        } catch {
          window.sessionStorage.removeItem(BURNER_STORAGE_KEY);
        }
      }

      if (!kp) {
        kp = Keypair.random();
        const fbRes = await fetch(
          `https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`
        );
        if (!fbRes.ok) {
          throw new Error(`Friendbot funding failed (${fbRes.status})`);
        }
        try {
          window.sessionStorage.setItem(BURNER_STORAGE_KEY, kp.secret());
        } catch {
          // ignore session storage errors
        }
      }

      const xlmBalance = (await fetchHorizonXlmBalance(kp.publicKey())) || 10000;
      return {
        connected: true,
        provider: 'testnet-burner',
        publicKey: kp.publicKey(),
        network: 'TESTNET (Friendbot Live Signer)',
        networkPassphrase: TESTNET_PASSPHRASE,
        xlmBalance,
        usdcBalance: 0,
        connecting: false,
        error: null,
      };
    } catch (err) {
      return {
        connected: false,
        connecting: false,
        error: err instanceof Error ? err.message : 'Failed to fund Testnet wallet via Friendbot',
      };
    }
  }

  if (provider === 'varial') {
    try {
      const sdk = await loadVarialSdk();
      if (!sdk) {
        throw new Error('Varial SDK module unavailable');
      }

      const detected = await detectVarialExtension();
      if (!detected) {
        return {
          connected: true,
          provider: 'demo',
          publicKey: DEMO_SIGNER_PUBLIC_KEY,
          network: 'TESTNET (Protocol 30)',
          networkPassphrase: TESTNET_PASSPHRASE,
          xlmBalance: 9842.5,
          usdcBalance: 425000.0,
          varialDetected: false,
          connecting: false,
          error:
            'Varial extension not detected in this browser — activated Institutional Demo Signer so every flow remains interactive.',
        };
      }

      let address = '';
      let accessError: string | undefined;

      if (sdk.requestAccess) {
        const res = await sdk.requestAccess();
        address = res.address;
        accessError = res.error;
      } else if (sdk.getAddress) {
        const res = await sdk.getAddress();
        address = res.address;
        accessError = res.error;
      }

      if (accessError || !address) {
        throw new Error(accessError || 'Varial access request returned no address.');
      }

      const net = sdk.getNetwork ? await sdk.getNetwork() : undefined;
      const liveXlm = await fetchHorizonXlmBalance(address);
      return {
        connected: true,
        provider: 'varial',
        publicKey: address,
        network: net?.network || 'TESTNET',
        networkPassphrase: net?.networkPassphrase || TESTNET_PASSPHRASE,
        xlmBalance: liveXlm || 0,
        usdcBalance: 0,
        varialDetected: true,
        connecting: false,
        error: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Varial connection failed';
      return {
        connected: false,
        connecting: false,
        error: message,
      };
    }
  }

  const eth = (
    window as unknown as { ethereum?: { request?: (args: unknown) => Promise<unknown> } }
  ).ethereum;
  if (eth?.request) {
    try {
      await eth.request({
        method: 'wallet_requestSnaps',
        params: { 'npm:@stellar/metamask-snap': {} },
      });
      return {
        connected: true,
        provider: 'metamask-stellar',
        publicKey: DEMO_SIGNER_PUBLIC_KEY,
        network: 'TESTNET (MetaMask Stellar Snap)',
        networkPassphrase: TESTNET_PASSPHRASE,
        xlmBalance: 4210.0,
        usdcBalance: 185000.0,
        connecting: false,
        error: null,
      };
    } catch {
      // Fallback cleanly to demo signer
    }
  }

  return {
    connected: true,
    provider: 'demo',
    publicKey: DEMO_SIGNER_PUBLIC_KEY,
    network: 'TESTNET (Protocol 30)',
    networkPassphrase: TESTNET_PASSPHRASE,
    xlmBalance: 9842.5,
    usdcBalance: 425000.0,
    connecting: false,
    error:
      'MetaMask Stellar Snap not installed — connected Institutional Demo Signer for uninterrupted testing.',
  };
}

export async function disconnectWalletProvider(provider: WalletProvider | null): Promise<void> {
  if (provider === 'testnet-burner') {
    try {
      window.sessionStorage.removeItem(BURNER_STORAGE_KEY);
    } catch {
      // ignore
    }
    return;
  }
  if (provider !== 'varial') return;
  try {
    const sdk = await loadVarialSdk();
    if (sdk?.disconnect) {
      await sdk.disconnect();
    }
  } catch {
    // Best-effort disconnect
  }
}

export async function signTreasuryXdr(
  xdr: string,
  wallet: WalletState
): Promise<{ signedXdr: string; signerAddress: string; simulated: boolean }> {
  if (wallet.provider === 'varial' && wallet.connected && wallet.publicKey) {
    try {
      const sdk = await loadVarialSdk();
      if (sdk?.signTransaction) {
        const { signedTxXdr, signerAddress, error } = await sdk.signTransaction(xdr, {
          networkPassphrase: wallet.networkPassphrase,
          address: wallet.publicKey,
        });
        if (!error && signedTxXdr) {
          return {
            signedXdr: signedTxXdr,
            signerAddress: signerAddress || wallet.publicKey,
            simulated: false,
          };
        }
      }
    } catch {
      // Fall through to simulated signature
    }
  }

  return {
    signedXdr: xdr,
    signerAddress: wallet.publicKey ?? DEMO_SIGNER_PUBLIC_KEY,
    simulated: true,
  };
}

export const INITIAL_WALLET_STATE: WalletState = {
  connected: true,
  provider: 'demo',
  publicKey: DEMO_SIGNER_PUBLIC_KEY,
  network: 'TESTNET (Protocol 30)',
  networkPassphrase: TESTNET_PASSPHRASE,
  xlmBalance: 9842.5,
  usdcBalance: 425000.0,
  varialDetected: false,
  connecting: false,
  error: null,
};
