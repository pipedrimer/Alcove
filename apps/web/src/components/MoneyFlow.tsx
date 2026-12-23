import { ArrowDown, ArrowRight } from 'lucide-react';
import { formatCompactUsd, formatXlm } from '../lib/format';
import { SANDBOX_APY_PCT, totalBalance } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { NavViewId } from '../types/treasury';
import { ViewLink } from './Layout';

function Node({
  view,
  title,
  text,
  value,
  tone = 'default',
}: {
  view: NavViewId;
  title: string;
  text: string;
  value?: string;
  tone?: 'default' | 'alert';
}) {
  return (
    <ViewLink
      view={view}
      className={`pressable block rounded-xl border p-4 hover:border-[#111111] ${
        tone === 'alert' ? 'border-[#FECACA] bg-[#FEF2F2]' : 'border-[#DCDCD6] bg-white'
      }`}
    >
      <span className="block text-[13px] font-semibold text-[#111111]">{title}</span>
      <span className="mt-1 block text-xs leading-relaxed text-[#5C5C58]">{text}</span>
      {value && (
        <span className="mt-2 block font-mono text-xs font-semibold tabular-nums text-[#111111]">
          {value}
        </span>
      )}
    </ViewLink>
  );
}

function Arrow({ label, blocked = false }: { label: string; blocked?: boolean }) {
  return (
    <div
      className={`flex items-center justify-center gap-2 text-[11px] md:flex-col ${
        blocked ? 'font-semibold text-[#B91C1C]' : 'text-[#6B6B66]'
      }`}
    >
      <span>{label}</span>
      <ArrowDown className="h-4 w-4 md:hidden" aria-hidden="true" />
      <ArrowRight className="hidden h-4 w-4 md:block" aria-hidden="true" />
    </div>
  );
}

/** How a deposit moves through the three contracts, with current values. */
export function MoneyFlow() {
  const { networkMode, live, sandbox } = useTreasury();
  const isTestnet = networkMode === 'testnet';
  const stopped = isTestnet ? live.oracle?.isSafe === false : sandbox.tripReason !== null;
  const vault = isTestnet
    ? live.metrics && formatXlm(live.metrics.totalManagedXlm, 2)
    : formatCompactUsd(totalBalance(sandbox));
  const deployed = isTestnet
    ? live.metrics && `${formatXlm(live.metrics.deployedXlm, 2)} deployed`
    : `${formatCompactUsd(sandbox.deployedUsd)} deployed`;
  const apy = isTestnet
    ? live.strategy && `${(live.strategy.apyBps / 100).toFixed(2)}% APY`
    : `${SANDBOX_APY_PCT.toFixed(2)}% sample APY`;

  return (
    <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-center">
      <Node
        view="factory"
        title="W... address"
        text="Each customer has their own address. The account number is part of it."
      />
      <Arrow label="deposit" />
      <Node
        view="inspector"
        title="One shared vault"
        text="Takes all deposits. A sweep leaves 10% liquid for withdrawals."
        value={vault || undefined}
      />
      <Arrow label={stopped ? 'stopped' : 'sweep'} blocked={stopped} />
      <div className="space-y-3">
        <Node
          view="yield"
          title={isTestnet ? 'Yield adapter' : 'Yield sleeves'}
          text={
            isTestnet
              ? 'Pays yield from a reserve the team funded.'
              : 'Sample allocation over four dollar tokens.'
          }
          value={[deployed, apy].filter(Boolean).join(' · ') || undefined}
        />
        <Node
          view="oracle"
          title="Safety check"
          text={
            stopped
              ? 'Sweeps are stopped. Withdrawals still work.'
              : 'Compares two price feeds before each sweep.'
          }
          tone={stopped ? 'alert' : 'default'}
        />
      </div>
    </div>
  );
}
