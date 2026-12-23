import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ActivityList } from '../components/ActivityList';
import { ViewLink } from '../components/Layout';
import { MoneyFlow } from '../components/MoneyFlow';
import { Panel, SourceTag, WAddressTerm } from '../components/ui/Primitives';
import { PROOF_TRANSACTIONS } from '../lib/deployment';
import { formatCompactUsd, formatRelativeTime, formatUsd, formatXlm } from '../lib/format';
import { idleBalance, SANDBOX_APY_PCT, totalBalance } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { NavViewId } from '../types/treasury';

const PRIMARY_LINK =
  'pressable inline-flex h-11 items-center justify-center rounded-lg bg-[#111111] px-5 text-sm font-medium text-white hover:bg-[#262626]';
const SECONDARY_LINK =
  'pressable inline-flex h-11 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-5 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0]';

const STEPS: { title: string; text: string; view: NavViewId; link: string }[] = [
  {
    title: 'You add 100',
    text: 'It goes into an account that your own wallet owns, not to the platform. It earns interest while it is there.',
    view: 'factory',
    link: 'Open an account',
  },
  {
    title: 'You order something for 30',
    text: 'You approve 30 for that order. The platform can see that it is covered. The other 70 stay free to withdraw.',
    view: 'factory',
    link: 'Place an order',
  },
  {
    title: 'The platform delivers and collects',
    text: 'It can take up to 30, once. If it never collects, the approval ends and the 30 are free again.',
    view: 'inspector',
    link: 'See it on Testnet',
  },
];

const FITS = [
  {
    title: 'Stores and marketplaces',
    text: 'Customers keep a balance with the store, approve the price of an order, and the store collects when it ships.',
  },
  {
    title: 'Pay-as-you-go services',
    text: 'For hosting, APIs or AI tools. Credits stay with the customer, who approves a limit. The service collects what was used.',
  },
  {
    title: 'Rentals and bookings',
    text: 'The guest approves a deposit. The host takes what is owed, or lets the approval end.',
  },
  {
    title: 'Delivery and repairs',
    text: 'The customer approves the estimate. The final bill can be lower, but never higher.',
  },
];

const HISTORY_LABELS: Record<string, string> = {
  deposit: 'Deposit',
  harvest: 'Harvest',
  collect: 'Collected',
  withdraw: 'Withdrawal',
};

/** Balance after each recorded transaction, then the balance read from the vault now. */
function recordedHistory(nowXlm: number) {
  let balance = 0;
  const points = PROOF_TRANSACTIONS.flatMap((tx) => {
    if (!(tx.type in HISTORY_LABELS) || !tx.amountXlm) return [];
    balance += tx.type === 'withdraw' || tx.type === 'collect' ? -tx.amountXlm : tx.amountXlm;
    return [{ label: HISTORY_LABELS[tx.type], balance }];
  });
  return [{ label: 'Start', balance: 0 }, ...points, { label: 'Now', balance: nowXlm }];
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="p-4 sm:p-5">
      <dt className="text-xs font-medium text-[#5C5C58]">{label}</dt>
      <dd className="mt-1.5 text-xl font-semibold tabular-nums text-[#111111]">{value}</dd>
      <dd className="mt-1 text-xs text-[#6B6B66]">{note}</dd>
    </div>
  );
}

export function OverviewView() {
  const { networkMode, live, refreshLive, sandbox } = useTreasury();
  const isTestnet = networkMode === 'testnet';
  const { metrics, strategy, oracle } = live;
  const pending = live.status === 'error' ? 'Unavailable' : 'Loading…';

  const balance = isTestnet
    ? metrics
      ? formatXlm(metrics.totalManagedXlm)
      : pending
    : formatUsd(totalBalance(sandbox));

  const chartData = useMemo(
    () =>
      isTestnet
        ? metrics && recordedHistory(metrics.totalManagedXlm)
        : sandbox.history.map((p) => ({ label: p.label, balance: p.balanceUsd })),
    [isTestnet, metrics, sandbox.history]
  );

  const stopped = isTestnet ? oracle?.isSafe === false : sandbox.tripReason !== null;

  return (
    <div className="space-y-12">
      <section className="grid gap-8 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7">
          <h1 className="font-editorial text-[2.4rem] text-[#111111] sm:text-[3.4rem]">
            Use a platform without handing it your money.
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-[#5C5C58]">
            When you add money to a platform, it often goes into a wallet the platform controls. If
            the platform is hacked, freezes withdrawals or shuts down, your balance can go with it.
          </p>
          <p className="mt-3 max-w-xl text-base leading-relaxed text-[#111111]">
            With Alcove, your balance on the platform stays yours. Only you can withdraw it. When
            you buy something, you approve that amount, and it is all the platform can collect. The
            platform knows the order is covered before it delivers.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ViewLink view="factory" className={PRIMARY_LINK}>
              Try it with test money
            </ViewLink>
            <ViewLink view="inspector" className={SECONDARY_LINK}>
              Check the proofs
            </ViewLink>
          </div>
        </div>

        <Panel elevated className="lg:col-span-5">
          <div className="p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xs font-medium text-[#5C5C58]">
                {isTestnet ? 'Vault balance' : 'Sample vault balance'}
              </h2>
              <SourceTag mode={networkMode} />
            </div>
            <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums break-words sm:text-4xl">
              {balance}
            </p>
            {isTestnet && (
              <p className="mt-2 text-xs text-[#6B6B66]" aria-live="polite">
                {live.status === 'error' ? (
                  <>
                    Stellar Testnet could not be read.{' '}
                    <button
                      type="button"
                      onClick={() => void refreshLive()}
                      className="font-medium text-[#1D4ED8] underline cursor-pointer"
                    >
                      Try again
                    </button>
                    {live.updatedAt &&
                      ` Last read ${formatRelativeTime(new Date(live.updatedAt).toISOString())}.`}
                  </>
                ) : (
                  'Read from the contract. Testnet XLM has no money value.'
                )}
              </p>
            )}
          </div>
          <dl className="grid grid-cols-2 divide-x divide-[#E6E5DF] border-t border-[#E6E5DF]">
            <Stat
              label="In yield"
              value={
                isTestnet
                  ? metrics
                    ? formatXlm(metrics.deployedXlm, 2)
                    : pending
                  : formatCompactUsd(sandbox.deployedUsd)
              }
              note={
                isTestnet
                  ? strategy
                    ? 'Lent to a Blend test pool'
                    : pending
                  : `${SANDBOX_APY_PCT.toFixed(2)}% sample APY`
              }
            />
            <Stat
              label="Liquid"
              value={
                isTestnet
                  ? metrics
                    ? formatXlm(metrics.idleXlm, 2)
                    : pending
                  : formatCompactUsd(idleBalance(sandbox))
              }
              note="Kept in the vault"
            />
          </dl>
          <dl className="grid grid-cols-2 divide-x divide-[#E6E5DF] border-t border-[#E6E5DF]">
            <Stat
              label="Funded accounts"
              value={
                isTestnet
                  ? metrics
                    ? String(metrics.activeSubAccounts)
                    : pending
                  : String(sandbox.accounts.length)
              }
              note={isTestnet ? 'Holding a balance now' : 'Sample customers'}
            />
            <Stat
              label="Safety check"
              value={isTestnet && !oracle ? pending : stopped ? 'Stopped' : 'Passing'}
              note={stopped ? 'Withdrawals still work' : 'Sweeps allowed'}
            />
          </dl>
        </Panel>
      </section>

      <section aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="font-editorial text-3xl">
          How it works
        </h2>
        <ol className="mt-5 grid gap-4 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title} className="rounded-xl border border-[#E6E5DF] bg-white p-5">
              <h3 className="text-[15px] font-semibold">
                {i + 1}. {step.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#5C5C58]">{step.text}</p>
              <ViewLink
                view={step.view}
                className="mt-3 inline-block text-sm font-medium text-[#1D4ED8] hover:underline"
              >
                {step.link}
              </ViewLink>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="fits">
        <h2 id="fits" className="font-editorial text-3xl">
          Where it fits
        </h2>
        <ul className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          {FITS.map((fit) => (
            <li key={fit.title} className="border-t border-[#111111] pt-3">
              <h3 className="text-[15px] font-semibold">{fit.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">{fit.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-6 lg:grid-cols-12">
        <Panel className="min-w-0 p-5 sm:p-6 lg:col-span-7">
          <h2 className="text-base font-semibold">
            {isTestnet ? 'Recent transactions' : 'Simulated activity'}
          </h2>
          <p className="mt-0.5 mb-3 text-xs text-[#6B6B66]">
            {isTestnet
              ? 'Confirmed on Stellar Testnet. Every link opens the transaction.'
              : 'Runs in this browser. There are no transactions to look up.'}
          </p>
          <ActivityList />
        </Panel>

        <Panel className="flex min-w-0 flex-col p-5 sm:p-6 lg:col-span-5">
          <h2 className="text-base font-semibold">Balance over time</h2>
          <p className="mt-0.5 text-xs text-[#6B6B66]">
            {isTestnet
              ? 'After each recorded transaction, then the balance now. Steps are not evenly spaced in time.'
              : 'Sample history.'}
          </p>
          <div className="mt-5 h-[260px] lg:h-auto lg:min-h-[260px] lg:flex-1">
            {chartData ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#EFECE6" vertical={false} />
                  <XAxis
                    dataKey="label"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#6B6B66', fontSize: 11 }}
                    dy={8}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: '#6B6B66', fontSize: 11 }}
                    tickFormatter={(v: number) => (isTestnet ? `${v}` : formatCompactUsd(v))}
                    width={isTestnet ? 36 : 60}
                  />
                  <Tooltip
                    contentStyle={{
                      border: '1px solid #E6E5DF',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                    formatter={(v: number | string) => [
                      isTestnet ? formatXlm(Number(v)) : formatUsd(Number(v)),
                      'Balance',
                    ]}
                  />
                  <Area
                    type={isTestnet ? 'stepAfter' : 'monotone'}
                    dataKey="balance"
                    stroke="#111111"
                    strokeWidth={2}
                    fill="#0F766E"
                    fillOpacity={0.08}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-sm text-[#5C5C58]">{pending}</p>
            )}
          </div>
        </Panel>
      </section>

      <section aria-labelledby="money-flow">
        <h2 id="money-flow" className="font-editorial text-3xl">
          Where the money goes
        </h2>
        <div className="mt-5">
          <MoneyFlow />
        </div>
      </section>

      <section aria-labelledby="why" className="grid gap-6 md:grid-cols-3">
        <h2 id="why" className="font-editorial text-3xl md:col-span-3">
          Why Alcove
        </h2>
        <div>
          <h3 className="text-[15px] font-semibold">Nobody can freeze or drain your balance</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            The platform has no key to it, and neither do we. Someone who hacks the platform could
            collect only the orders open at that moment. The lending pool is still a risk: if it runs
            short of cash, a withdrawal may have to wait.{' '}
            <ViewLink view="inspector" className="font-medium text-[#1D4ED8] hover:underline">
              What you still have to trust
            </ViewLink>
          </p>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold">You pay the way a card hold works</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            A hotel blocks an amount on your card and charges what you owe. This is the same idea for
            a balance you own. Delivering is still the platform&apos;s job, and the contract does not
            check it.
          </p>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold">One contract for every customer</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            Each customer gets a <WAddressTerm /> address into one shared vault, so nothing is
            deployed for them. Interest raises one share price, so crediting it costs the same for
            ten customers or ten thousand.
          </p>
        </div>
      </section>
    </div>
  );
}
