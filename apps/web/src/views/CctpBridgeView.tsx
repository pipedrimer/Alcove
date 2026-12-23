import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { useTreasury } from '../store/treasuryStore';
import {
  bytesToHex,
  decodeContractId,
  inspectMuxedContractAddress,
} from '../lib/muxedAddress';
import { formatAddress, formatRelativeTime, formatUsd } from '../lib/format';
import { CopyChip, HoverHint, WAddressTerm } from '../components/ui/Primitives';
import type { CctpStage, CctpTransfer } from '../types/treasury';

interface SourceChainOption {
  id: CctpTransfer['sourceChain'];
  label: string;
  domain: number;
  tokenMessengerV2: string;
  usdcAddress?: string;
  explorerTxBase: string;
  explorerName: string;
  eta: string;
}

const SOURCE_CHAINS: SourceChainOption[] = [
  {
    id: 'Base Sepolia',
    label: 'Base Sepolia',
    domain: 6,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    explorerTxBase: 'https://sepolia.basescan.org/tx',
    explorerName: 'BaseScan',
    eta: '~5 sec',
  },
  {
    id: 'Ethereum Sepolia',
    label: 'Ethereum Sepolia',
    domain: 0,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdcAddress: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
    explorerTxBase: 'https://sepolia.etherscan.io/tx',
    explorerName: 'Etherscan',
    eta: '~6 sec',
  },
  {
    id: 'Arbitrum Sepolia',
    label: 'Arbitrum Sepolia',
    domain: 3,
    tokenMessengerV2: '0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA',
    usdcAddress: '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d',
    explorerTxBase: 'https://sepolia.arbiscan.io/tx',
    explorerName: 'Arbiscan',
    eta: '~5 sec',
  },
];

const AMOUNT_PRESETS = [500, 2500, 10000, 50000] as const;
const STAGE_ORDER: CctpStage[] = ['burn', 'attestation', 'forwarder', 'swept'];

function safeContractHashHex(contractId: string): string {
  try {
    return bytesToHex(decodeContractId(contractId));
  } catch {
    return '00'.repeat(32);
  }
}

function getExplorerForChain(chain: CctpTransfer['sourceChain']) {
  const found = SOURCE_CHAINS.find((c) => c.id === chain) ?? SOURCE_CHAINS[0];
  return { base: found.explorerTxBase, name: found.explorerName };
}

export function CctpBridgeView() {
  const {
    networkMode,
    accounts,
    cctpTransfers,
    initiateCctpBridge,
    oracle,
    protocolConfig,
    blendedApyPct,
    setActiveView,
  } = useTreasury();

  const isTestnet = networkMode === 'testnet';

  const [selectedChainId, setSelectedChainId] =
    useState<CctpTransfer['sourceChain']>('Base Sepolia');
  const [recipientMuxId, setRecipientMuxId] = useState<string>(
    () => accounts[0]?.muxId ?? '100001'
  );
  const [amountInput, setAmountInput] = useState<string>('2500');
  const [autoSweepEnabled, setAutoSweepEnabled] = useState<boolean>(true);
  const [inspectedTransferId, setInspectedTransferId] = useState<string | null>(null);
  const [copiedHex, setCopiedHex] = useState(false);

  const selectedChain = useMemo(
    () => SOURCE_CHAINS.find((c) => c.id === selectedChainId) ?? SOURCE_CHAINS[0],
    [selectedChainId]
  );

  const selectedSourceUsdc =
    selectedChain.id === 'Base Sepolia'
      ? protocolConfig.baseSepoliaUsdc
      : (selectedChain.usdcAddress ?? protocolConfig.baseSepoliaUsdc);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.muxId === recipientMuxId) ?? accounts[0] ?? null,
    [accounts, recipientMuxId]
  );

  const parsedAmount = useMemo(() => {
    const clean = Number(amountInput.replace(/,/g, ''));
    return Number.isFinite(clean) && clean > 0 ? clean : 0;
  }, [amountInput]);

  const effectiveAutoSweep = autoSweepEnabled && !oracle.circuitBreakerTripped;

  const activeTransfer = useMemo(() => {
    if (inspectedTransferId) {
      const match = cctpTransfers.find((t) => t.id === inspectedTransferId);
      if (match) return match;
    }
    return cctpTransfers[0] ?? null;
  }, [cctpTransfers, inspectedTransferId]);

  const hookDetails = useMemo(() => {
    const vaultHashHex = safeContractHashHex(protocolConfig.omnibusVaultId);
    const inspected = selectedAccount
      ? inspectMuxedContractAddress(selectedAccount.wAddress)
      : null;
    const muxHexRaw = inspected?.valid
      ? inspected.muxIdHex.replace(/^0x/i, '')
      : BigInt(selectedAccount?.muxId ?? '0')
          .toString(16)
          .padStart(16, '0');
    const sweepFlagHex = effectiveAutoSweep ? '01' : '00';
    return {
      muxIdHex: `0x${muxHexRaw}`,
      fullHookHex: `0x01${vaultHashHex}${muxHexRaw}${sweepFlagHex}`,
    };
  }, [effectiveAutoSweep, protocolConfig.omnibusVaultId, selectedAccount]);

  const handleBridge = () => {
    if (!selectedAccount || parsedAmount <= 0) return;
    const created = initiateCctpBridge({
      recipientMuxId: selectedAccount.muxId,
      amountUsdc: parsedAmount,
      sourceChain: selectedChain.id,
      autoSweep: effectiveAutoSweep,
    });
    if (created) {
      setInspectedTransferId(created.id);
    }
  };

  const handleCopyHex = async () => {
    try {
      await navigator.clipboard.writeText(hookDetails.fullHookHex);
      setCopiedHex(true);
      window.setTimeout(() => setCopiedHex(false), 1500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const activeStageIndex = activeTransfer ? STAGE_ORDER.indexOf(activeTransfer.stage) : -1;
  const activeExplorer = activeTransfer
    ? getExplorerForChain(activeTransfer.sourceChain)
    : { base: selectedChain.explorerTxBase, name: selectedChain.explorerName };

  const trackerSteps = [
    {
      key: 'burn' as CctpStage,
      title: '1. Burned on Source Chain',
      description: activeTransfer
        ? `USDC burned on ${activeTransfer.sourceChain} with Domain 27 routing hook.`
        : `Burns native USDC on ${selectedChain.label}.`,
      linkUrl: activeTransfer ? `${activeExplorer.base}/${activeTransfer.txHashBase}` : null,
      linkLabel: activeTransfer ? `View on ${activeExplorer.name}` : null,
    },
    {
      key: 'attestation' as CctpStage,
      title: '2. Circle Iris Attestation',
      description: activeTransfer
        ? `Attestation ${activeTransfer.irisAttestationId}`
        : 'Circle quorum signs the burn message (~5s).',
      linkUrl: null,
      linkLabel: null,
    },
    {
      key: 'forwarder' as CctpStage,
      title: '3. Minted via CctpForwarder',
      description: 'Mints native Stellar USDC directly into the vault (0 XLM, 0 trustlines).',
      linkUrl: activeTransfer?.stellarTxHash
        ? `${protocolConfig.stellarExpertBase}/tx/${activeTransfer.stellarTxHash}`
        : null,
      linkLabel: activeTransfer?.stellarTxHash ? 'View on Stellar Expert' : null,
    },
    {
      key: 'swept' as CctpStage,
      title: '4. Credited & Swept to Yield',
      description: oracle.circuitBreakerTripped
        ? 'Credited to account and held in liquid cash while Safety Shield is active.'
        : `Credited to W... account and earning +${blendedApyPct.toFixed(2)}% APY.`,
      linkUrl: null,
      linkLabel: null,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Clean Header */}
      <header>
        <h1 className="font-editorial text-3xl sm:text-4xl leading-tight text-[#111111]">
          Cross-Chain Bridge
        </h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-[#5C5C58]">
          Send USDC from Base, Ethereum, or Arbitrum straight into any Stellar <WAddressTerm />{' '}
          account—no XLM or trustlines required.
        </p>
      </header>

      {/* Subtle Testnet Transparency Banner */}
      {isTestnet && (
        <div
          role="note"
          className="flex flex-col gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF]/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3.5"
        >
          <div className="flex items-start gap-2.5 text-xs leading-relaxed text-[#1E3A8A]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <p>
              Builds real Circle CCTP V2 Domain 6 → Domain 27{' '}
              <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[11px] text-[#111111]">
                hookData
              </code>{' '}
              targeting live Stellar{' '}
              <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-[11px] text-[#111111]">
                CctpForwarder
              </code>{' '}
              (
              <CopyChip
                value={protocolConfig.cctpForwarderId}
                display={`${protocolConfig.cctpForwarderId.slice(0, 8)}…${protocolConfig.cctpForwarderId.slice(-4)}`}
                className="bg-white/90 py-0 text-[11px]"
              />
              ). Because judges may not hold Base Sepolia EVM gas, executing below runs a
              deterministic 4-stage Iris attestation preview.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-3 pl-6 sm:pl-0">
            <a
              href={`https://sepolia.basescan.org/address/${protocolConfig.baseSepoliaTokenMessengerV2}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              TokenMessengerV2
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <a
              href={`${protocolConfig.stellarExpertBase}/contract/${protocolConfig.cctpForwarderId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              CctpForwarder
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      {/* Clean 2-Column Layout */}
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        {/* Left: Bridge Form Card */}
        <section className="min-w-0 space-y-6 rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-6">
          {/* From Network */}
          <div>
            <span className="mb-2 block text-xs font-medium text-[#5C5C58]">From Network</span>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {SOURCE_CHAINS.map((chain) => {
                const selected = chain.id === selectedChain.id;
                return (
                  <button
                    key={chain.id}
                    type="button"
                    onClick={() => setSelectedChainId(chain.id)}
                    className={`pressable rounded-lg border px-3.5 py-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#111111] bg-[#111111] text-white'
                        : 'border-[#DCDCD6] bg-white text-[#111111] hover:bg-[#F5F4F0]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{chain.label}</div>
                    <div
                      className={`mt-1 text-[11px] ${
                        selected ? 'text-white/75' : 'text-[#8A8A84]'
                      }`}
                    >
                      {chain.eta} · Domain {chain.domain}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-[#8A8A84] sm:gap-x-4">
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>TokenMessengerV2</span>
                <CopyChip
                  value={protocolConfig.baseSepoliaTokenMessengerV2}
                  display={formatAddress(protocolConfig.baseSepoliaTokenMessengerV2, 6, 4)}
                />
              </span>
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>USDC</span>
                <CopyChip
                  value={selectedSourceUsdc}
                  display={formatAddress(selectedSourceUsdc, 6, 4)}
                />
              </span>
            </div>
          </div>

          {/* Destination Virtual Account */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label
                htmlFor="bridge-destination-select"
                className="text-xs font-medium text-[#5C5C58]"
              >
                Destination Virtual Account
              </label>
              <button
                type="button"
                onClick={() => setActiveView('factory')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                + New account
              </button>
            </div>

            <select
              id="bridge-destination-select"
              value={selectedAccount?.muxId ?? ''}
              onChange={(e) => setRecipientMuxId(e.target.value)}
              className="h-11 w-full rounded-lg border border-[#DCDCD6] bg-white px-3.5 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
            >
              {accounts.map((acct) => (
                <option key={acct.muxId} value={acct.muxId}>
                  {isTestnet
                    ? `#${acct.muxId} · ${acct.label}`
                    : `${acct.label} (${formatUsd(acct.totalValueUsdc, 2)})`}
                </option>
              ))}
            </select>

            {selectedAccount && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F5F4F0] px-3 py-2 text-xs sm:px-3.5">
                <CopyChip
                  value={selectedAccount.wAddress}
                  display={formatAddress(selectedAccount.wAddress, 8, 6)}
                />
                <span className="shrink-0 font-medium text-[#111111]">
                  ID #{selectedAccount.muxId}
                </span>
              </div>
            )}
          </div>

          {/* Amount (USDC) */}
          <div>
            <label
              htmlFor="bridge-amount-input"
              className="mb-2 block text-xs font-medium text-[#5C5C58]"
            >
              Amount (USDC)
            </label>

            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-mono text-lg text-[#8A8A84]">
                $
              </span>
              <input
                id="bridge-amount-input"
                type="number"
                min={1}
                step="any"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="2500"
                className="h-12 w-full rounded-lg border border-[#DCDCD6] bg-white pl-9 pr-16 font-mono text-xl font-semibold tabular-nums text-[#111111] placeholder:text-[#8A8A84] focus:border-[#111111] focus:outline-none"
              />
              <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A8A84]">
                USDC
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {AMOUNT_PRESETS.map((preset) => {
                const active = parsedAmount === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmountInput(String(preset))}
                    className={`rounded-md border px-3 py-1 font-mono text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'border-[#111111] bg-[#111111] text-white'
                        : 'border-[#DCDCD6] bg-white text-[#5C5C58] hover:bg-[#F5F4F0] hover:text-[#111111]'
                    }`}
                  >
                    ${preset.toLocaleString('en-US')}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Auto-Sweep Toggle */}
          <div className="flex items-start justify-between gap-4 rounded-xl bg-[#F5F4F0] p-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#111111]">
                Auto-sweep into yield on arrival
              </p>
              {oracle.circuitBreakerTripped ? (
                <p className="mt-1 flex items-center gap-1.5 text-xs text-[#B91C1C]">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Paused by Safety Shield — funds arrive in liquid cash buffer.
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-[#5C5C58]">
                  Starts earning{' '}
                  <span className="font-medium text-[#065F46]">
                    +{blendedApyPct.toFixed(2)}% APY
                  </span>{' '}
                  as soon as USDC lands on Stellar.
                </p>
              )}
            </div>

            <HoverHint
              position="top"
              align="right"
              title="Atomic Arrival Auto-Sweep"
              hint={
                oracle.circuitBreakerTripped
                  ? 'Paused while the SEP-40 Safety Shield is active. Bridged USDC settles safely into the liquid cash buffer.'
                  : 'Sets the sweep bit inside Circle CCTP Domain 27 hookData so minted USDC immediately enters Blend v2.1 & RWA yield sleeves on arrival.'
              }
            >
              <button
                type="button"
                role="switch"
                aria-checked={effectiveAutoSweep}
                aria-label="Auto-sweep into yield on arrival"
                disabled={oracle.circuitBreakerTripped}
                onClick={() => setAutoSweepEnabled((prev) => !prev)}
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                  effectiveAutoSweep ? 'bg-[#111111]' : 'bg-[#D1D0C9]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                    effectiveAutoSweep ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </HoverHint>
          </div>

          {/* Primary Submit CTA */}
          <button
            type="button"
            disabled={!selectedAccount || parsedAmount <= 0}
            onClick={handleBridge}
            className="pressable h-11 w-full rounded-lg bg-[#111111] text-sm font-medium text-white hover:bg-[#262624] disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            Bridge USDC to Stellar
          </button>

          {/* Collapsible Technical Details Accordion */}
          <details className="group border-t border-[#F0EFEA] pt-4">
            <summary className="flex list-none items-center justify-between text-xs font-medium text-[#5C5C58] hover:text-[#111111] cursor-pointer">
              <span>Technical Details (Circle CCTP Domain 27 hookData)</span>
              <ChevronDown
                className="h-4 w-4 text-[#8A8A84] transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>

            <div className="mt-3 space-y-2.5 rounded-xl bg-[#F5F4F0] p-3.5 sm:p-4 font-mono text-[11px] text-[#5C5C58]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>TokenMessengerV2</span>
                <CopyChip
                  value={selectedChain.tokenMessengerV2}
                  display={formatAddress(selectedChain.tokenMessengerV2, 6, 4)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Stellar CctpForwarder</span>
                <CopyChip
                  value={protocolConfig.cctpForwarderId}
                  display={formatAddress(protocolConfig.cctpForwarderId, 6, 4)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Route</span>
                <span className="text-[#111111]">
                  Domain {selectedChain.domain} → Domain {protocolConfig.stellarDomain}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Encoded muxed_id</span>
                <span className="text-[#111111]">{hookDetails.muxIdHex}</span>
              </div>

              <div className="border-t border-[#E6E5DF] pt-2.5">
                <div className="mb-1.5 flex items-center justify-between">
                  <span>hookData (42 bytes)</span>
                  <button
                    type="button"
                    onClick={handleCopyHex}
                    className="inline-flex items-center gap-1 font-sans text-[11px] font-medium text-[#111111] hover:text-[#1D4ED8] cursor-pointer"
                  >
                    {copiedHex ? (
                      <>
                        <Check className="h-3 w-3 text-[#065F46]" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy hex
                      </>
                    )}
                  </button>
                </div>
                <p className="break-all rounded-lg border border-[#E6E5DF] bg-white p-2.5 text-[10.5px] leading-relaxed text-[#111111]">
                  {hookDetails.fullHookHex}
                </p>
              </div>
            </div>
          </details>
        </section>

        {/* Right: Live Transfer Tracker Card */}
        <section className="min-w-0 space-y-6 rounded-xl border border-[#E6E5DF] bg-white p-4 sm:p-6 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold text-[#111111]">Live Transfer Tracker</h2>
              <p className="mt-0.5 text-xs text-[#8A8A84]">
                Real-time settlement progress into Stellar
              </p>
            </div>

            {activeTransfer && (
              <div className="flex shrink-0 items-center gap-2">
                {isTestnet && (
                  <span className="inline-flex items-center rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#92400E]">
                    Preview
                  </span>
                )}
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    activeTransfer.stage === 'swept'
                      ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                      : 'border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]'
                  }`}
                >
                  {activeTransfer.stage === 'swept' ? 'Completed' : 'In Progress'}
                </span>
              </div>
            )}
          </div>

          {activeTransfer ? (
            <>
              {/* Active Transfer Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F5F4F0] p-3.5 sm:p-4">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-[#111111]" title={`${activeTransfer.sourceChain} → ${activeTransfer.recipientLabel}`}>
                    {activeTransfer.sourceChain} → {activeTransfer.recipientLabel}
                  </p>
                  <div className="mt-1">
                    <CopyChip
                      value={activeTransfer.recipientWAddress}
                      display={formatAddress(activeTransfer.recipientWAddress, 8, 6)}
                    />
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-mono text-lg font-semibold tabular-nums text-[#111111]">
                    {formatUsd(activeTransfer.amountUsdc, 2)}
                  </p>
                  <p className="text-[11px] text-[#8A8A84]">
                    {formatRelativeTime(activeTransfer.createdAt)}
                  </p>
                </div>
              </div>

              {/* 4-Step Vertical Checklist */}
              <ol className="space-y-5">
                {trackerSteps.map((step, index) => {
                  const isDone =
                    activeTransfer.stage === 'swept' || index < activeStageIndex;
                  const isCurrent =
                    activeTransfer.stage !== 'swept' && index === activeStageIndex;

                  return (
                    <li key={step.key} className="flex items-start gap-3.5">
                      <div className="mt-0.5 shrink-0">
                        {isDone ? (
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#ECFDF5] text-[#065F46]">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        ) : isCurrent ? (
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#EFF6FF] text-[#1D4ED8]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          </span>
                        ) : (
                          <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[#DCDCD6] bg-white text-[11px] font-medium text-[#8A8A84]">
                            {index + 1}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-medium ${
                            isDone || isCurrent ? 'text-[#111111]' : 'text-[#8A8A84]'
                          }`}
                        >
                          {step.title}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#5C5C58]">
                          {step.description}
                        </p>
                        {step.linkUrl && step.linkLabel && (isDone || isCurrent) && (
                          <a
                            href={step.linkUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                          >
                            {step.linkLabel}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <p className="rounded-xl bg-[#F5F4F0] p-6 text-center text-sm text-[#5C5C58]">
              Initiate a transfer on the left to watch live settlement progress.
            </p>
          )}

          {/* Compact Recent Transfers List */}
          <div className="border-t border-[#F0EFEA] pt-5">
            <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#8A8A84]">
              Recent Transfers
            </h3>

            <ul className="mt-3 divide-y divide-[#F0EFEA]">
              {cctpTransfers.slice(0, 5).map((transfer) => {
                const isSelected = activeTransfer?.id === transfer.id;
                const explorer = getExplorerForChain(transfer.sourceChain);
                const explorerUrl = transfer.stellarTxHash
                  ? `${protocolConfig.stellarExpertBase}/tx/${transfer.stellarTxHash}`
                  : `${explorer.base}/${transfer.txHashBase}`;

                return (
                  <li key={transfer.id} className="py-3 first:pt-1">
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setInspectedTransferId(transfer.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <p
                            className={`truncate text-sm font-medium ${
                              isSelected ? 'text-[#1D4ED8]' : 'text-[#111111] hover:text-[#1D4ED8]'
                            }`}
                          >
                            {transfer.recipientLabel}
                          </p>
                          {isTestnet && (
                            <span className="inline-flex shrink-0 items-center rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[10.5px] font-medium text-[#92400E]">
                              Preview
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[#8A8A84]">
                          {transfer.sourceChain} · {formatRelativeTime(transfer.createdAt)}
                        </p>
                      </button>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-sm font-medium tabular-nums text-[#111111]">
                          {formatUsd(transfer.amountUsdc, 2)}
                        </span>
                        <a
                          href={explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`View transfer to ${transfer.recipientLabel} on explorer`}
                          className="rounded-md p-1.5 text-[#8A8A84] hover:bg-[#F5F4F0] hover:text-[#111111]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
