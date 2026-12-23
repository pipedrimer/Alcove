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
    title: 'Each customer owns an account',
    text: 'The customer claims an address with their own wallet. No contract is deployed for them.',
    view: 'factory',
    link: 'Create one',
  },
  {
    title: 'Anyone can pay in',
    text: 'The account number is inside the address, so a payment needs no memo. Paying in gives no control.',
    view: 'factory',
    link: 'Open accounts',
  },
  {
    title: 'It earns until they withdraw',
    text: 'Money that is not kept as cash is lent to a Blend test pool. Only the customer can withdraw.',
    view: 'yield',
    link: 'See the yield',
  },
];

/** Balance after each recorded transaction, then the balance read from the vault now. */
function recordedHistory(nowXlm: number) {
  let balance = 0;
  const points = PROOF_TRANSACTIONS.flatMap((tx) => {
    if (!['deposit', 'harvest', 'withdraw'].includes(tx.type) || !tx.amountXlm) return [];
    balance += tx.type === 'withdraw' ? -tx.amountXlm : tx.amountXlm;
    const label = { deposit: 'Deposit', harvest: 'Harvest', withdraw: 'Withdrawal' }[
      tx.type as 'deposit' | 'harvest' | 'withdraw'
    ];
    return [{ label, balance }];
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
            Your platform holds customers&apos; money. Why should they have to trust you with it?
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-[#5C5C58]">
            When a platform keeps every balance in its own wallet, whoever controls that wallet can
            spend, lose or freeze the money. Customers only have the platform&apos;s word.
          </p>
          <p className="mt-3 max-w-xl text-base leading-relaxed text-[#111111]">
            MuxSweep gives each customer a balance that only they can withdraw, without a separate
            contract for each one. Each has their own <WAddressTerm /> address into one shared vault,
            and the money earns interest while it waits.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ViewLink view="factory" className={PRIMARY_LINK}>
              Create an address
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
          Why MuxSweep
        </h2>
        <div>
          <h3 className="text-[15px] font-semibold">Only the owner can withdraw</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            Neither the platform nor our team has a key that can take a customer&apos;s balance, and
            pausing the vault does not stop withdrawals. The lending pool is still a risk: if it runs
            short of cash, a withdrawal may have to wait.{' '}
            <ViewLink view="inspector" className="font-medium text-[#1D4ED8] hover:underline">
              What you still have to trust
            </ViewLink>
          </p>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold">No contract per customer</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            Deploying a vault for each customer costs fees and storage rent. Here a customer is one
            small record in a shared vault, written when the address is claimed or first paid.
          </p>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold">One write credits everyone</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            Yield raises one share price. The contract never loops over accounts, so a harvest costs
            the same for ten customers or ten thousand.
          </p>
        </div>
      </section>
    </div>
  );
}
