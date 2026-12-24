import { keypairSigner, type Signer } from '@alcove/kit';
import { Keypair, Networks } from '@stellar/stellar-sdk';
import type { WalletProvider, WalletState } from '../types/alcove';

/**
 * The browser wallet holds free Testnet XLM only. Its key is kept in localStorage so that the
 * owner of an account can still withdraw after closing the tab.
 */
const BROWSER_WALLET_KEY = 'alcove_testnet_burner_secret_v1';
const DEMO_SHOP_KEY = 'alcove_testnet_demo_shop_secret_v1';
const LAST_PROVIDER_KEY = 'alcove_last_wallet_v1';
const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

export const DISCONNECTED_WALLET: WalletState = {
  connected: false,
  provider: null,
  publicKey: null,
  xlmBalance: null,
  varialDetected: false,
  connecting: false,
  error: null,
};

function readStorage(key: string): string | null {
  try {
    // Earlier versions kept the key in sessionStorage.
    return window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function loadBrowserKeypair(storageKey = BROWSER_WALLET_KEY): Keypair | null {
  const secret = readStorage(storageKey);
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return null;
  }
}

/** XLM balance, 0 if the account does not exist, or null if Horizon could not be reached. */
export async function fetchXlmBalance(publicKey: string): Promise<number | null> {
  try {
    const res = await fetch(`${HORIZON_TESTNET}/accounts/${encodeURIComponent(publicKey)}`);
    if (res.status === 404) return 0;
    if (!res.ok) return null;
    const data = (await res.json()) as {
      balances?: Array<{ asset_type: string; balance: string }>;
    };
    return Number(data.balances?.find((b) => b.asset_type === 'native')?.balance ?? 0);
  } catch {
    return null;
  }
}

interface VarialSdk {
  isConnected: () => Promise<{ isConnected: boolean; error?: unknown }>;
  requestAccess: () => Promise<{ address: string; error?: unknown }>;
  getNetwork: () => Promise<{ networkPassphrase?: string; error?: unknown }>;
  signTransaction: (
    xdr: string,
    opts: { networkPassphrase: string; address: string }
  ) => Promise<{ signedTxXdr: string; error?: unknown }>;
}

async function loadVarialSdk(): Promise<VarialSdk> {
  const mod = (await import('@stellar/varial-sdk')) as unknown as Record<string, unknown>;
  return (mod.default ?? mod) as VarialSdk;
}

function errorText(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error) return error;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message ? message : fallback;
}

export async function detectVarialExtension(): Promise<boolean> {
  try {
    const sdk = await loadVarialSdk();
    const result = await Promise.race([
      sdk.isConnected(),
      new Promise<{ isConnected: boolean }>((resolve) =>
        window.setTimeout(() => resolve({ isConnected: false }), 900)
      ),
    ]);
    return result.isConnected;
  } catch {
    return false;
  }
}

async function fundWithFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    throw new Error(`Friendbot could not fund the wallet (HTTP ${res.status}). Try again shortly.`);
  }
}

async function connectBrowserWallet(): Promise<Partial<WalletState>> {
  let keypair = loadBrowserKeypair();
  if (!keypair) {
    keypair = Keypair.random();
    if (!writeStorage(BROWSER_WALLET_KEY, keypair.secret())) {
      throw new Error('This browser blocks local storage, so the wallet key could not be saved.');
    }
  }
  const publicKey = keypair.publicKey();
  let xlmBalance = await fetchXlmBalance(publicKey);
  if (xlmBalance === 0) {
    await fundWithFriendbot(publicKey);
    xlmBalance = await fetchXlmBalance(publicKey);
  }
  return { connected: true, provider: 'testnet-burner', publicKey, xlmBalance };
}

async function connectVarial(): Promise<Partial<WalletState>> {
  if (!(await detectVarialExtension())) {
    throw new Error('The Varial extension was not found in this browser.');
  }
  const sdk = await loadVarialSdk();
  const access = await sdk.requestAccess();
  if (access.error || !access.address) {
    throw new Error(errorText(access.error, 'Varial did not share an address.'));
  }
  const network = await sdk.getNetwork();
  if (network.networkPassphrase !== Networks.TESTNET) {
    throw new Error('Varial is on another network. Switch it to Stellar Testnet and try again.');
  }
  return {
    connected: true,
    provider: 'varial',
    publicKey: access.address,
    xlmBalance: await fetchXlmBalance(access.address),
    varialDetected: true,
  };
}

export async function connectWalletProvider(
  provider: WalletProvider
): Promise<Partial<WalletState>> {
  const next = await (provider === 'varial' ? connectVarial() : connectBrowserWallet());
  writeStorage(LAST_PROVIDER_KEY, provider);
  return { ...next, connecting: false, error: null };
}

/** Reconnects the browser wallet after a page reload. Varial always asks the user again. */
export async function restoreBrowserWallet(): Promise<Partial<WalletState> | null> {
  if (readStorage(LAST_PROVIDER_KEY) !== 'testnet-burner') return null;
  const keypair = loadBrowserKeypair();
  if (!keypair) return null;
  const publicKey = keypair.publicKey();
  return {
    connected: true,
    provider: 'testnet-burner',
    publicKey,
    xlmBalance: await fetchXlmBalance(publicKey),
  };
}

/** Forgets the connection but keeps the browser wallet's key, so its deposits stay reachable. */
export function forgetWalletConnection(): void {
  writeStorage(LAST_PROVIDER_KEY, null);
}

export async function signTransactionXdr(xdr: string, wallet: WalletState): Promise<string> {
  if (wallet.provider !== 'varial' || !wallet.publicKey) {
    throw new Error('Connect a Testnet wallet first.');
  }
  const sdk = await loadVarialSdk();
  const { signedTxXdr, error } = await sdk.signTransaction(xdr, {
    networkPassphrase: Networks.TESTNET,
    address: wallet.publicKey,
  });
  if (error || !signedTxXdr) {
    throw new Error(errorText(error, 'Varial did not sign the transaction.'));
  }
  return signedTxXdr;
}

export function getBrowserWalletKeypair(): Keypair {
  const keypair = loadBrowserKeypair();
  if (!keypair) throw new Error('The browser wallet key is missing. Connect the wallet again.');
  return keypair;
}

/** The connected wallet, in the form the Alcove kit expects. */
export function walletSigner(wallet: WalletState): Signer {
  if (!wallet.connected || !wallet.publicKey) throw new Error('Connect a Testnet wallet first.');
  if (wallet.provider === 'testnet-burner') return keypairSigner(getBrowserWalletKeypair());
  return { address: wallet.publicKey, sign: (xdr) => signTransactionXdr(xdr, wallet) };
}

/** Address of this browser's demo shop, or null if the visitor has not placed an order yet. */
export function demoShopAddress(): string | null {
  return loadBrowserKeypair(DEMO_SHOP_KEY)?.publicKey() ?? null;
}

/**
 * The demo shop is a second Testnet wallet in this browser, so that one visitor can play both
 * the customer and the platform. It is funded because it pays its own network fees.
 */
export async function getDemoShop(): Promise<Keypair> {
  let shop = loadBrowserKeypair(DEMO_SHOP_KEY);
  if (!shop) {
    shop = Keypair.random();
    if (!writeStorage(DEMO_SHOP_KEY, shop.secret())) {
      throw new Error('This browser blocks local storage, so the demo shop could not be created.');
    }
  }
  if ((await fetchXlmBalance(shop.publicKey())) === 0) await fundWithFriendbot(shop.publicKey());
  return shop;
}
