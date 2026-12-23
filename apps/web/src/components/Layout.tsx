import React, { useEffect, useState } from 'react';
import type { NavViewId, NetworkMode, WalletProvider } from '../types/treasury';
import { useTreasury } from '../store/treasuryStore';
import { formatAddress, formatCompactUsd, formatNumber } from '../lib/format';
import { Badge, Button, HoverHint, Modal, ToastStack } from './ui/Primitives';

interface NavItemConfig {
  id: NavViewId;
  label: string;
  hintTitle: string;
  hint: string;
}

const NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'overview',
    label: 'Overview',
    hintTitle: 'Treasury Overview',
    hint: 'Live omnibus balance, yield growth, money flow map, and recent settlement activity.',
  },
  {
    id: 'factory',
    label: 'Accounts',
    hintTitle: 'Virtual Accounts (W...)',
    hint: 'Create unlimited free CAP-0084 customer deposit addresses backed by one shared vault.',
  },
  {
    id: 'cctp',
    label: 'Bridge',
    hintTitle: 'Cross-Chain Bridge',
    hint: 'Bring USDC from Base, Ethereum, or Arbitrum straight to Stellar with 0 XLM or trustlines.',
  },
  {
    id: 'yield',
    label: 'Yield',
    hintTitle: 'Yield & RWA Sleeves',
    hint: 'Inspect Blend v2.1 and tokenized T-Bill allocations, share index, and sweep thresholds.',
  },
  {
    id: 'oracle',
    label: 'Safety',
    hintTitle: 'SEP-40 Safety Shield',
    hint: 'Test the multi-oracle circuit breaker that halts sweeps on price anomalies while withdrawals stay open.',
  },
  {
    id: 'inspector',
    label: 'Proofs',
    hintTitle: 'Live Testnet Proofs',
    hint: 'Verify live Stellar Protocol 30 contracts and inspect CAP-0084 W... byte structure & CRC16.',
  },
];

function MuxSweepMark() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="28" height="28" rx="7" fill="#111111" />
      <path
        d="M7.5 18.5V9.5L11.75 15L16 9.5V18.5"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="20.25" cy="10.25" r="1.75" fill="#FFFFFF" />
      <path
        d="M18.75 18.5H21.75"
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChevronRightGlyph({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M6 3.5L10.5 8L6 12.5" />
    </svg>
  );
}

function MenuGlyph({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      {open ? (
        <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
      ) : (
        <>
          <path d="M3 5.5h12" />
          <path d="M3 9h12" />
          <path d="M3 12.5h12" />
        </>
      )}
    </svg>
  );
}

function NetworkModeToggle({
  networkMode,
  onChange,
  fullWidth = false,
}: {
  networkMode: NetworkMode;
  onChange: (mode: NetworkMode) => void;
  fullWidth?: boolean;
}) {
  const isTestnet = networkMode === 'testnet';
  const isSandbox = networkMode === 'sandbox';

  return (
    <div
      role="group"
      aria-label="Network mode"
      className={`inline-flex items-center rounded-lg border border-[#E6E5DF] bg-[#F3F2EE] p-0.5 ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => onChange('testnet')}
        aria-pressed={isTestnet}
        className={`pressable inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
          fullWidth ? 'flex-1' : ''
        } ${
          isTestnet
            ? 'bg-white text-[#065F46] shadow-xs font-semibold'
            : 'font-medium text-[#6B6B68] hover:text-[#111111]'
        }`}
      >
        {isTestnet && (
          <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
        )}
        <span>Testnet</span>
      </button>
      <button
        type="button"
        onClick={() => onChange('sandbox')}
        aria-pressed={isSandbox}
        className={`pressable inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer ${
          fullWidth ? 'flex-1' : ''
        } ${
          isSandbox
            ? 'bg-white text-[#92400E] shadow-xs font-semibold'
            : 'font-medium text-[#6B6B68] hover:text-[#111111]'
        }`}
      >
        {isSandbox && (
          <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" aria-hidden="true" />
        )}
        <span>Sandbox</span>
      </button>
    </div>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    activeView,
    setActiveView,
    networkMode,
    setNetworkMode,
    apiConnected,
    testnetLedger,
    protocolConfig,
    wallet,
    connectWallet,
    disconnectWallet,
    oracle,
    toasts,
    dismissToast,
  } = useTreasury();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  const handleSelectView = (view: NavViewId) => {
    setActiveView(view);
    setMobileNavOpen(false);
  };

  const handleConnect = async (provider: WalletProvider) => {
    await connectWallet(provider);
    setWalletModalOpen(false);
  };

  const vaultShortId = formatAddress(protocolConfig.omnibusVaultId, 4, 4);
  const isLiveSigner =
    wallet.provider === 'varial' || wallet.provider === 'testnet-burner';
  const showConnectedWalletPill =
    wallet.connected &&
    Boolean(wallet.publicKey) &&
    (networkMode === 'sandbox' || isLiveSigner);
  const showConnectSignerPill =
    networkMode === 'testnet' &&
    wallet.connected &&
    Boolean(wallet.publicKey) &&
    !isLiveSigner;

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#F7F6F3] text-[#111111] overflow-x-clip">
      {/* Accessible Skip Link — strictly sr-only until keyboard focused */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#111111] focus:px-4 focus:py-2 focus:text-white focus:text-sm focus:font-medium"
      >
        Skip to main content
      </a>

      {/* Sticky 64px Pure White Editorial Header */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-[#E6E5DF]">
        <div className="h-16 max-w-[1160px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-2 sm:gap-6">
          {/* Left: Brand Mark & Wordmark */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectView('overview')}
              className="pressable inline-flex items-center gap-2.5 text-left cursor-pointer rounded-lg py-1"
              aria-label="MuxSweep home"
            >
              <MuxSweepMark />
              <span className="text-[15px] font-semibold tracking-[-0.015em] text-[#111111]">
                MuxSweep
              </span>
            </button>
          </div>

          {/* Center: 6 Clean Single-Word Nav Items */}
          <nav
            aria-label="Primary treasury navigation"
            className="hidden md:flex items-center gap-1"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              const showTrippedDot = item.id === 'oracle' && oracle.circuitBreakerTripped;

              return (
                <HoverHint
                  key={item.id}
                  position="bottom"
                  align="center"
                  title={item.hintTitle}
                  hint={item.hint}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectView(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`pressable relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13.5px] cursor-pointer ${
                      isActive
                        ? 'bg-[#F2F1EC] text-[#111111] font-semibold'
                        : 'text-[#5C5C58] font-medium hover:text-[#111111] hover:bg-[#F7F6F3]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showTrippedDot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[#DC2626]"
                        aria-label="Safety shield active"
                      />
                    )}
                  </button>
                </HoverHint>
              );
            })}
          </nav>

          {/* Right: Environment Toggle + Wallet Pill + Mobile Menu */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <HoverHint
              position="bottom"
              align="right"
              title="Testnet vs. Sandbox"
              hint="Live Testnet reads and signs against real Stellar Soroban Protocol 30 RPC. Sandbox runs the pre-mainnet multi-dollar simulator."
              className="hidden md:inline-flex"
            >
              <NetworkModeToggle
                networkMode={networkMode}
                onChange={setNetworkMode}
              />
            </HoverHint>

            {showConnectedWalletPill && wallet.publicKey ? (
              <HoverHint
                position="bottom"
                align="right"
                title={
                  networkMode === 'testnet'
                    ? 'Connected Live Testnet Signer'
                    : 'Connected Stellar Signer'
                }
                hint="Inspect balances, switch between Varial / Friendbot Testnet Wallet / MetaMask Stellar Snap / Demo signer, or disconnect."
              >
                <button
                  type="button"
                  onClick={() => setWalletModalOpen(true)}
                  aria-label="Manage connected Stellar wallet"
                  className="pressable inline-flex items-center gap-1.5 sm:gap-2 h-8 rounded-lg border border-[#DCDCD6] bg-white px-2.5 sm:px-3 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                  <span className="font-mono text-[11.5px] tabular-nums">
                    {formatAddress(wallet.publicKey, 4, 4)}
                  </span>
                </button>
              </HoverHint>
            ) : showConnectSignerPill ? (
              <HoverHint
                position="bottom"
                align="right"
                title="Live Testnet Signer Required"
                hint="Demo Signer is sandbox-only. Connect Varial Wallet or create a 1-click Friendbot Testnet Wallet to sign live Soroban transactions."
              >
                <button
                  type="button"
                  onClick={() => setWalletModalOpen(true)}
                  aria-label="Connect live Testnet signer"
                  className="pressable inline-flex items-center gap-1.5 sm:gap-2 h-8 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 sm:px-3 text-xs font-medium text-[#92400E] hover:border-[#FCD34D] hover:bg-[#FEF3C7]/70 cursor-pointer"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D97706]" aria-hidden="true" />
                  <span className="sm:hidden">Signer</span>
                  <span className="hidden sm:inline">Connect Signer</span>
                </button>
              </HoverHint>
            ) : (
              <HoverHint
                position="bottom"
                align="right"
                title="Connect Stellar Wallet"
                hint="Sign in with Varial Wallet, a 1-click Friendbot Testnet Wallet, MetaMask Stellar Snap, or the demo signer."
              >
                <Button
                  variant="primary"
                  size="sm"
                  className="!px-2.5 sm:!px-3"
                  onClick={() => setWalletModalOpen(true)}
                >
                  <span className="sm:hidden">Signer</span>
                  <span className="hidden sm:inline">Connect Wallet</span>
                </Button>
              </HoverHint>
            )}

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileNavOpen}
              className="pressable inline-flex md:hidden h-8 w-8 items-center justify-center rounded-lg border border-[#E6E5DF] bg-white text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
            >
              <MenuGlyph open={mobileNavOpen} />
            </button>
          </div>
        </div>

        {/* Mobile Compact Control Strip (Network Toggle + Scrollable 6-Tab Pill Bar) */}
        <div className="md:hidden border-t border-[#EFECE6] bg-[#FAF9F6]">
          <div className="px-4 py-2 flex items-center justify-between gap-2">
            <div className="shrink-0">
              <NetworkModeToggle
                networkMode={networkMode}
                onChange={setNetworkMode}
              />
            </div>
            <nav
              aria-label="Quick mobile treasury navigation"
              className="min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {NAV_ITEMS.map((item) => {
                const isActive = activeView === item.id;
                const showTrippedDot = item.id === 'oracle' && oracle.circuitBreakerTripped;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectView(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#111111] text-white font-semibold'
                        : 'text-[#5C5C58] font-medium hover:bg-[#EFECE6] hover:text-[#111111]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showTrippedDot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[#DC2626]"
                        aria-label="Safety shield active"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        {/* Mobile Navigation Menu */}
        {mobileNavOpen && (
          <nav
            aria-label="Mobile treasury navigation"
            className="md:hidden border-t border-[#E6E5DF] bg-white px-4 sm:px-6 py-3 space-y-3"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#8A8A84]">
                Network
              </span>
              <NetworkModeToggle
                networkMode={networkMode}
                onChange={setNetworkMode}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {NAV_ITEMS.map((item) => {
                const isActive = activeView === item.id;
                const showTrippedDot = item.id === 'oracle' && oracle.circuitBreakerTripped;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectView(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`pressable flex items-center justify-between rounded-lg px-3 py-2 text-sm text-left cursor-pointer ${
                      isActive
                        ? 'bg-[#F2F1EC] text-[#111111] font-semibold'
                        : 'text-[#5C5C58] font-medium hover:bg-[#F7F6F3] hover:text-[#111111]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {showTrippedDot && (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-[#DC2626]"
                        aria-label="Safety shield active"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}
      </header>

      {/* Circuit Breaker Alert Strip (only when tripped) */}
      {oracle.circuitBreakerTripped && (
        <div
          role="alert"
          aria-live="assertive"
          className="bg-[#FEF2F2] border-b border-[#FECACA] text-[#991B1B]"
        >
          <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <p className="m-0 leading-snug">
              Safety Shield active — automatic yield sweeps are paused while oracle prices diverge.
              Your withdrawals remain 100% open.
            </p>
            <button
              type="button"
              onClick={() => handleSelectView('oracle')}
              className="pressable inline-flex items-center gap-1 font-semibold text-[#B91C1C] underline underline-offset-4 hover:text-[#7F1D1D] cursor-pointer shrink-0"
            >
              <span>Inspect Shield</span>
              <ChevronRightGlyph className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main
        id="main-content"
        tabIndex={-1}
        className="max-w-[1160px] w-full flex-1 mx-auto px-4 sm:px-6 py-6 sm:py-10 focus:outline-none"
      >
        {children}
      </main>

      {/* Minimal 1-Line Clean Editorial Footer */}
      <footer className="border-t border-[#E6E5DF] bg-[#F7F6F3]">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-6 flex flex-wrap items-center justify-between gap-2 text-xs text-[#8A8A84]">
          <p className="m-0">
            MuxSweep · Built on Stellar Protocol 30 (CAP-0084) · Live Testnet Vault{' '}
            <span className="font-mono text-[#5C5C58]">{vaultShortId}</span>
          </p>

          <p
            className={`m-0 inline-flex items-center gap-1.5 tabular-nums ${
              apiConnected || testnetLedger !== null ? 'text-[#065F46]' : 'text-[#92400E]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                apiConnected || testnetLedger !== null ? 'bg-[#059669]' : 'bg-[#D97706]'
              }`}
              aria-hidden="true"
            />
            {apiConnected ? (
              <span>
                API live :4001
                {testnetLedger !== null
                  ? ` · Testnet ledger #${testnetLedger.toLocaleString('en-US')}`
                  : ''}
              </span>
            ) : testnetLedger !== null ? (
              <span>
                Live Soroban Testnet RPC · Ledger #{testnetLedger.toLocaleString('en-US')}
              </span>
            ) : (
              <span>Connecting to Stellar Testnet RPC…</span>
            )}
          </p>
        </div>
      </footer>

      {/* Clean Editorial Wallet Connection Modal */}
      <Modal
        open={walletModalOpen}
        onClose={() => setWalletModalOpen(false)}
        title="Stellar Treasury Signer"
        subtitle="Connect Varial (formerly Freighter), MetaMask Stellar Snap, or use the built-in institutional signer."
      >
        <div className="space-y-3">
          {wallet.connected && wallet.publicKey && (
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#065F46]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                    <span>Connected ({wallet.provider})</span>
                  </div>
                  <p className="mt-1 truncate font-mono text-xs text-[#111111]">
                    {wallet.publicKey}
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#5C5C58] tabular-nums">
                    {wallet.network} · {formatNumber(wallet.xlmBalance, 1)} XLM ·{' '}
                    {formatCompactUsd(wallet.usdcBalance)} USDC
                  </p>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    disconnectWallet();
                    setWalletModalOpen(false);
                  }}
                >
                  Disconnect
                </Button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleConnect('varial')}
            disabled={wallet.connecting}
            className="pressable flex w-full items-center justify-between gap-4 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4 text-left hover:border-[#CFCFC8] hover:bg-[#F2F1EC] cursor-pointer disabled:opacity-50"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#111111]">Varial Wallet</span>
                <Badge tone={wallet.varialDetected ? 'emerald' : 'cyan'}>
                  {wallet.varialDetected ? 'Detected' : '@stellar/varial-sdk v7'}
                </Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                Official Stellar Soroban browser wallet. Signs real live Testnet transactions directly.
              </p>
            </div>
            <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#8A8A84]" />
          </button>

          <button
            type="button"
            onClick={() => void handleConnect('testnet-burner')}
            disabled={wallet.connecting}
            className="pressable flex w-full items-center justify-between gap-4 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-left hover:border-[#6EE7B7] hover:bg-[#D1FAE5]/60 cursor-pointer disabled:opacity-50"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#065F46]">
                  Create &amp; Fund Live Testnet Wallet (Friendbot)
                </span>
                <Badge tone="emerald">Real On-Chain · 10,000 XLM</Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#065F46]/85">
                No extension needed. Generates a session Testnet keypair funded live via Stellar Friendbot so you can sign real Soroban transactions right now.
              </p>
            </div>
            <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#065F46]" />
          </button>

          <button
            type="button"
            onClick={() => void handleConnect('metamask-stellar')}
            disabled={wallet.connecting}
            className="pressable flex w-full items-center justify-between gap-4 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4 text-left hover:border-[#CFCFC8] hover:bg-[#F2F1EC] cursor-pointer disabled:opacity-50"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#111111]">
                  MetaMask Stellar Snap
                </span>
                <Badge tone="neutral">Cross-Chain EVM + XLM</Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                Sign Base Sepolia CCTP burns and Stellar receive hooks from one wallet.
              </p>
            </div>
            <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#8A8A84]" />
          </button>

          <button
            type="button"
            onClick={() => void handleConnect('demo')}
            disabled={wallet.connecting}
            className="pressable flex w-full items-center justify-between gap-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-left hover:border-[#FCD34D] hover:bg-[#FEF3C7]/60 cursor-pointer disabled:opacity-50"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#111111]">
                  Institutional Demo Signer
                </span>
                <Badge tone="gold">Instant Demo</Badge>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#5C5C58]">
                Pre-funded Testnet treasury keypair for immediate full-stack demonstrations.
              </p>
            </div>
            <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#92400E]" />
          </button>
        </div>
      </Modal>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
