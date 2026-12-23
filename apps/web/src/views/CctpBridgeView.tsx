import { useMemo, useState, type FormEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import {
  Badge,
  Button,
  Field,
  INPUT_CLASS,
  PageHeader,
  Panel,
} from '../components/ui/Primitives';
import { contractToBytes32, encodeForwarderHookData, muxIdToBytes } from '../lib/cctp';
import { PROTOCOL_CONFIG } from '../lib/protocolConfig';
import { formatRelativeTime, formatUsd } from '../lib/format';
import { STAGES } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { CctpStage, SourceChain } from '../types/treasury';

const CHAINS: { id: SourceChain; domain: number }[] = [
  { id: 'Base Sepolia', domain: 6 },
  { id: 'Ethereum Sepolia', domain: 0 },
  { id: 'Arbitrum Sepolia', domain: 3 },
];

const STAGE_TEXT: Record<CctpStage, { title: string; text: string }> = {
  burn: { title: 'Burn', text: 'USDC would be burned on the source chain.' },
  attestation: { title: 'Attestation', text: 'Circle would sign a message about the burn.' },
  forwarder: {
    title: 'Mint and forward',
    text: "Circle's forwarder on Stellar would mint the USDC and send it to the vault.",
  },
  credited: { title: 'Credit', text: 'The vault would credit the chosen account.' },
};

function HexRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-[#5C5C58]">{label}</dt>
      <dd className="mt-1 rounded-lg bg-[#F3F2EE] p-2.5 font-mono text-[11px] leading-relaxed break-all">
        {value}
      </dd>
    </div>
  );
}

export function CctpBridgeView() {
  const { sandbox, simBridge } = useTreasury();
  const [chain, setChain] = useState<SourceChain>('Base Sepolia');
  const [muxId, setMuxId] = useState(sandbox.accounts[0].muxId);
  const [amount, setAmount] = useState('2500');

  const amountError =
    /^\d+(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0 && Number(amount) <= 1e9
      ? null
      : 'Enter an amount above 0 with up to 2 decimals.';
  const recipient = sandbox.accounts.find((a) => a.muxId === muxId) ?? sandbox.accounts[0];
  const domain = CHAINS.find((c) => c.id === chain)?.domain;

  const hook = useMemo(
    () => ({
      forwarder: contractToBytes32(PROTOCOL_CONFIG.cctpForwarderId),
      data: encodeForwarderHookData(PROTOCOL_CONFIG.omnibusVaultId, muxIdToBytes(recipient.muxId)),
    }),
    [recipient.muxId]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!amountError) simBridge(chain, recipient.muxId, Number(amount));
  };

  return (
    <div className="space-y-8">
      <PageHeader title="Bridge" mode="sandbox">
        A walk-through of how USDC from another chain would reach a customer&apos;s account through
        Circle CCTP. It is a simulation on both settings: no USDC is burned or minted.
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel className="p-5 sm:p-6">
          <h2 className="text-base font-semibold">Simulate a transfer</h2>
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <Field label="From">
              {(id) => (
                <select
                  id={id}
                  value={chain}
                  onChange={(e) => setChain(e.target.value as SourceChain)}
                  className={INPUT_CLASS}
                >
                  {CHAINS.map((c) => (
                    <option key={c.id}>{c.id}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="To sample account">
              {(id) => (
                <select
                  id={id}
                  value={recipient.muxId}
                  onChange={(e) => setMuxId(e.target.value)}
                  className={INPUT_CLASS}
                >
                  {sandbox.accounts.map((a) => (
                    <option key={a.muxId} value={a.muxId}>
                      {a.label} (#{a.muxId})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Amount in USDC" error={amountError}>
              {(id, describedBy) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={Boolean(amountError)}
                  type="text"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={`${INPUT_CLASS} tabular-nums`}
                />
              )}
            </Field>
            <Button type="submit" variant="primary" size="lg" disabled={Boolean(amountError)}>
              Run the simulation
            </Button>
          </form>
        </Panel>

        <Panel className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Simulated transfers</h2>
            <Badge tone="gold">No transactions</Badge>
          </div>
          {sandbox.transfers.length === 0 ? (
            <ol className="mt-4 space-y-4">
              {STAGES.map((stage, i) => (
                <li key={stage} className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F3F2EE] text-xs font-semibold">
                    {i + 1}
                  </span>
                  <span>
                    <span className="block text-sm font-medium">{STAGE_TEXT[stage].title}</span>
                    <span className="block text-xs text-[#5C5C58]">{STAGE_TEXT[stage].text}</span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <ul className="mt-3 divide-y divide-[#F0EFEA]" aria-live="polite">
              {sandbox.transfers.slice(0, 5).map((t) => {
                const step = STAGES.indexOf(t.stage);
                const done = t.stage === 'credited';
                return (
                  <li key={t.id} className="py-3">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-sm font-medium">{t.recipientLabel}</p>
                      <p className="font-mono text-sm font-medium tabular-nums">
                        {formatUsd(t.amountUsd)}
                      </p>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-[#5C5C58]">
                      {done ? (
                        <Check className="h-3.5 w-3.5 text-[#065F46]" aria-hidden="true" />
                      ) : (
                        <Loader2
                          className="h-3.5 w-3.5 motion-safe:animate-spin"
                          aria-hidden="true"
                        />
                      )}
                      Step {step + 1} of {STAGES.length}: {STAGE_TEXT[t.stage].title}. From{' '}
                      {t.sourceChain}, {formatRelativeTime(t.createdAt)}.
                    </p>
                    <div className="mt-2 grid grid-cols-4 gap-1" aria-hidden="true">
                      {STAGES.map((s, i) => (
                        <span
                          key={s}
                          className={`h-1 rounded-full ${i <= step ? 'bg-[#111111]' : 'bg-[#E6E5DF]'}`}
                        />
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel className="p-5 sm:p-6">
        <h2 className="text-base font-semibold">What a real transfer would contain</h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[#5C5C58]">
          Built in the format Circle documents for its Stellar forwarder. The forwarder accepts
          G..., M... or C... recipients, not W..., so the vault is the recipient and the account
          number travels as extra data.
        </p>
        <dl className="mt-4 space-y-3">
          <HexRow label="Route" value={`Domain ${domain} (${chain}) to domain 27 (Stellar)`} />
          <HexRow label="mintRecipient and destinationCaller: the forwarder" value={hook.forwarder} />
          <HexRow label="hookData: the vault, then the account number" value={hook.data} />
        </dl>
        <p className="mt-4 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs leading-relaxed text-[#92400E]">
          Do not send this. Circle&apos;s forwarder does not read the extra data, and the Testnet vault
          holds XLM, so bridged USDC would not be credited to an account. A USDC vault and a step
          that calls its credit function are still to be built.
        </p>
      </Panel>
    </div>
  );
}
