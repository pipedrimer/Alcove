import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import type { NavViewId, NetworkMode } from '../types/treasury';
import { explorerContractUrl, VAULT_ID } from '../lib/deployment';
import { formatAddress, formatXlm } from '../lib/format';
import { describeReason } from '../lib/safety';
import { pathForView, ROUTES } from '../store/routes';
import { useTreasury } from '../store/treasuryStore';
import { Badge, Button, CopyChip, Modal, ToastStack } from './ui/Primitives';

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

/** A real link: it can be opened in a new tab, and a plain click stays in the app. */
export function ViewLink({
  view,
  className,
  children,
  onNavigate,
  ...rest
}: {
  view: NavViewId;
  className?: string;
  children: ReactNode;
  onNavigate?: () => void;
  'aria-label'?: string;
}) {
  const { activeView, setActiveView } = useTreasury();
  const handleClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setActiveView(view);
    onNavigate?.();
  };
  return (
    <a
      href={pathForView(view)}
      onClick={handleClick}
      aria-current={activeView === view ? 'page' : undefined}
      className={className}
      {...rest}
    >
      {children}
    </a>
  );
}

function NetworkModeToggle({
  networkMode,
  onChange,
}: {
  networkMode: NetworkMode;
  onChange: (mode: NetworkMode) => void;
}) {
  const options: { mode: NetworkMode; label: string; active: string; dot: string }[] = [
    { mode: 'testnet', label: 'Live Testnet', active: 'text-[#065F46]', dot: 'bg-[#059669]' },
    { mode: 'sandbox', label: 'Simulation', active: 'text-[#92400E]', dot: 'bg-[#D97706]' },
  ];
  return (
    <div
      role="group"
      aria-label="Data source"
      className="inline-flex items-center rounded-lg border border-[#E6E5DF] bg-[#F3F2EE] p-0.5"
    >
      {options.map(({ mode, label, active, dot }) => {
        const selected = networkMode === mode;
        return (
          <button
            key={mode}
            type="button"
            onClick={() => onChange(mode)}
            aria-pressed={selected}
            className={`pressable inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs cursor-pointer ${
              selected
                ? `bg-white shadow-xs font-semibold ${active}`
                : 'font-medium text-[#5C5C58] hover:text-[#111111]'
            }`}
          >
            {selected && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />}
            {label}
          </button>
        );
      })}
    </div>
  );
}

function WalletButton() {
  const { wallet, setWalletModalOpen } = useTreasury();
  if (!wallet.connected || !wallet.publicKey) {
    return (
      <Button variant="primary" size="sm" onClick={() => setWalletModalOpen(true)}>
        Connect wallet
      </Button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setWalletModalOpen(true)}
      aria-label={`Manage wallet ${formatAddress(wallet.publicKey, 4, 4)}`}
      className="pressable inline-flex h-8 items-center gap-2 rounded-lg border border-[#DCDCD6] bg-white px-3 text-xs font-medium text-[#111111] hover:bg-[#F5F4F0] cursor-pointer"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
      <span className="font-mono text-[11.5px]">{formatAddress(wallet.publicKey, 4, 4)}</span>
    </button>
  );
}

function WalletModal() {
  const { wallet, walletModalOpen, setWalletModalOpen, connectWallet, disconnectWallet } =
    useTreasury();
  const optionClass =
    'pressable flex w-full items-center justify-between gap-4 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4 text-left hover:border-[#CFCFC8] hover:bg-[#F2F1EC] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <Modal
      open={walletModalOpen}
      onClose={() => setWalletModalOpen(false)}
      title="Testnet wallet"
      subtitle="Transactions are real but use Stellar Testnet XLM, which has no money value."
    >
      <div className="space-y-3">
        {wallet.connected && wallet.publicKey ? (
          <>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4">
              <p className="text-xs font-semibold text-[#065F46]">
                Connected with {wallet.provider === 'varial' ? 'Varial' : 'the browser wallet'}
              </p>
              <div className="mt-2">
                <CopyChip value={wallet.publicKey} display={formatAddress(wallet.publicKey, 12, 12)} />
              </div>
              <p className="mt-2 text-xs tabular-nums text-[#5C5C58]">
                {wallet.xlmBalance === null
                  ? 'Balance could not be read'
                  : `${formatXlm(wallet.xlmBalance, 2)} available`}
              </p>
            </div>
            {wallet.provider === 'testnet-burner' && (
              <p className="text-xs leading-relaxed text-[#5C5C58]">
                The key is stored only in this browser. If you clear the site data, you can no longer
                withdraw from accounts this wallet owns. Disconnecting keeps the key.
              </p>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                disconnectWallet();
                setWalletModalOpen(false);
              }}
            >
              Disconnect
            </Button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void connectWallet('testnet-burner')}
              disabled={wallet.connecting}
              className={optionClass}
            >
              <span>
                <span className="block text-sm font-semibold text-[#111111]">
                  Create a free browser wallet
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-[#5C5C58]">
                  No extension needed. Stellar&apos;s Friendbot funds it with Testnet XLM. The key is
                  stored in this browser, so never send real funds to it.
                </span>
              </span>
              <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#6B6B66]" />
            </button>
            <button
              type="button"
              onClick={() => void connectWallet('varial')}
              disabled={wallet.connecting}
              className={optionClass}
            >
              <span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[#111111]">Varial extension</span>
                  <Badge tone={wallet.varialDetected ? 'emerald' : 'neutral'}>
                    {wallet.varialDetected ? 'Detected' : 'Not detected'}
                  </Badge>
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-[#5C5C58]">
                  Stellar browser wallet, formerly Freighter. Set it to Testnet first.
                </span>
              </span>
              <ChevronRightGlyph className="h-4 w-4 shrink-0 text-[#6B6B66]" />
            </button>
          </>
        )}
        <div aria-live="polite">
          {wallet.connecting && (
            <p className="text-xs text-[#5C5C58]">Connecting… funding a new wallet takes a few seconds.</p>
          )}
          {wallet.error && (
            <p className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {wallet.error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { activeView, networkMode, setNetworkMode, live, sandbox, toasts, dismissToast } =
    useTreasury();
  const [menuOpen, setMenuOpen] = useState(false);
  const isTestnet = networkMode === 'testnet';
  const tripReason = isTestnet
    ? live.oracle && !live.oracle.isSafe
      ? live.oracle.reasonCode
      : null
    : sandbox.tripReason;

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const navLinks = (linkClass: string) =>
    ROUTES.map((route) => (
      <ViewLink
        key={route.id}
        view={route.id}
        onNavigate={() => setMenuOpen(false)}
        className={`pressable inline-flex items-center gap-1.5 rounded-lg ${linkClass} ${
          activeView === route.id
            ? 'bg-[#F2F1EC] text-[#111111] font-semibold'
            : 'text-[#5C5C58] font-medium hover:text-[#111111] hover:bg-[#F7F6F3]'
        }`}
      >
        {route.label}
        {route.id === 'oracle' && tripReason && (
          <>
            <span className="h-1.5 w-1.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
            <span className="sr-only">(sweeps stopped)</span>
          </>
        )}
      </ViewLink>
    ));

  return (
    <div className="flex min-h-[100dvh] flex-col overflow-x-clip bg-[#F7F6F3] text-[#111111]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#111111] focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 border-b border-[#E6E5DF] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-3 px-4 sm:px-6">
          <ViewLink
            view="overview"
            aria-label="MuxSweep home"
            onNavigate={() => setMenuOpen(false)}
            className="pressable inline-flex shrink-0 items-center gap-2.5 rounded-lg py-1"
          >
            <MuxSweepMark />
            <span className="text-[15px] font-semibold tracking-[-0.015em]">MuxSweep</span>
          </ViewLink>

          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            {navLinks('px-3 py-1.5 text-[13.5px]')}
          </nav>

          <div className="flex shrink-0 items-center gap-2.5">
            <div className="hidden sm:block">
              <NetworkModeToggle networkMode={networkMode} onChange={setNetworkMode} />
            </div>
            <WalletButton />
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6E5DF] bg-white hover:bg-[#F5F4F0] cursor-pointer lg:hidden"
            >
              <MenuGlyph open={menuOpen} />
            </button>
          </div>
        </div>

        <div className="flex justify-center border-t border-[#EFECE6] bg-[#FAF9F6] px-4 py-2 sm:hidden">
          <NetworkModeToggle networkMode={networkMode} onChange={setNetworkMode} />
        </div>

        {menuOpen && (
          <nav
            id="mobile-menu"
            aria-label="Main"
            className="grid grid-cols-2 gap-1.5 border-t border-[#E6E5DF] bg-white px-4 py-3 sm:px-6 lg:hidden"
          >
            {navLinks('px-3 py-2.5 text-sm')}
          </nav>
        )}
      </header>

      {!isTestnet && (
        <div className="border-b border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]">
          <p className="mx-auto max-w-[1160px] px-4 py-2 text-[13px] sm:px-6">
            Simulation: sample customers and amounts. Nothing here is on a blockchain.
          </p>
        </div>
      )}

      {tripReason && (
        <div role="alert" className="border-b border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]">
          <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-[13px] sm:px-6">
            <p>
              Sweeps are stopped. {describeReason(tripReason)} Withdrawals still work.
            </p>
            <ViewLink
              view="oracle"
              className="shrink-0 font-semibold text-[#B91C1C] underline underline-offset-4 hover:text-[#7F1D1D]"
            >
              See the safety check
            </ViewLink>
          </div>
        </div>
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1160px] flex-1 px-4 py-6 focus:outline-none sm:px-6 sm:py-10"
      >
        {children}
      </main>

      <footer className="border-t border-[#E6E5DF]">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-2 px-4 py-6 text-xs text-[#6B6B66] sm:px-6">
          <p>
            MuxSweep is a hackathon project on Stellar Testnet. Vault{' '}
            <a
              href={explorerContractUrl(VAULT_ID)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-[#1D4ED8] hover:underline"
            >
              {formatAddress(VAULT_ID, 4, 4)} ↗
            </a>
          </p>
          <p className="tabular-nums">
            {!isTestnet
              ? 'Simulation'
              : live.status === 'error'
                ? 'Stellar Testnet could not be read. Retrying.'
                : live.ledger === null
                  ? 'Reading Stellar Testnet…'
                  : `Stellar Testnet ledger ${live.ledger.toLocaleString('en-US')}`}
          </p>
        </div>
      </footer>

      <WalletModal />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
