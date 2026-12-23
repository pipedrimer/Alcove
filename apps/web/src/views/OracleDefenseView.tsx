import type { ReactNode } from 'react';
import { ActivityList } from '../components/ActivityList';
import { Badge, Button, PageHeader, Panel, SourceTag } from '../components/ui/Primitives';
import { explorerContractUrl, ORACLE_GUARD_ID } from '../lib/deployment';
import { formatBps, formatRelativeTime, formatUsd } from '../lib/format';
import { describeReason } from '../lib/safety';
import {
  accountValue,
  ATTACKS,
  evaluateFeeds,
  SANDBOX_LIMITS,
  type AttackScenario,
} from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';

const minutes = (secs: number) => {
  const mins = Math.max(0, Math.round(secs / 60));
  return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
};

function FeedPrice({ name, price, note }: { name: string; price: number; note: string }) {
  return (
    <div className="rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4">
      <p className="text-xs font-medium text-[#5C5C58]">{name}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">${price.toFixed(5)}</p>
      <p className="mt-1 text-xs text-[#6B6B66]">{note}</p>
    </div>
  );
}

interface Check {
  name: string;
  limit: string;
  now: ReactNode;
  ok: boolean | null;
}

function CheckTable({ checks }: { checks: Check[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-[#E6E5DF] text-xs text-[#5C5C58]">
            <th scope="col" className="py-2 pr-3 font-medium">Check</th>
            <th scope="col" className="py-2 pr-3 font-medium">Limit</th>
            <th scope="col" className="py-2 pr-3 font-medium">Now</th>
            <th scope="col" className="py-2 text-right font-medium">Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F0EFEA]">
          {checks.map((c) => (
            <tr key={c.name}>
              <th scope="row" className="py-3 pr-3 font-medium">{c.name}</th>
              <td className="py-3 pr-3 tabular-nums whitespace-nowrap">{c.limit}</td>
              <td className="py-3 pr-3 tabular-nums">{c.now}</td>
              <td className="py-3 text-right">
                {c.ok === null ? (
                  <span className="text-xs text-[#6B6B66]">On-chain</span>
                ) : (
                  <Badge tone={c.ok ? 'emerald' : 'crimson'}>{c.ok ? 'Pass' : 'Fail'}</Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LiveGuard() {
  const { live, refreshLive } = useTreasury();
  const { oracle } = live;

  if (!oracle) {
    return (
      <Panel className="p-5 sm:p-6">
        <p className="text-sm text-[#5C5C58]">
          {live.status === 'error'
            ? 'The safety contract could not be read from Stellar Testnet.'
            : 'Reading the safety contract…'}
        </p>
        {live.status === 'error' && (
          <Button className="mt-3" onClick={() => void refreshLive()}>
            Try again
          </Button>
        )}
      </Panel>
    );
  }

  const nowSecs = Date.now() / 1000;
  const age = Math.max(
    nowSecs - oracle.primary.updatedAt,
    nowSecs - oracle.secondary.updatedAt
  );
  const when = (secs: number) => `Updated ${formatRelativeTime(new Date(secs * 1000).toISOString())}`;

  return (
    <Panel accent={oracle.isSafe ? 'emerald' : 'crimson'} className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">
            {oracle.isSafe ? 'Sweeps are allowed' : 'Sweeps are stopped'}
          </h2>
          <p className="mt-1 text-sm text-[#5C5C58]">{describeReason(oracle.reasonCode)}</p>
        </div>
        <SourceTag mode="testnet" />
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            <FeedPrice
              name="Feed 1, from Reflector"
              price={oracle.primary.priceUsd}
              note={when(oracle.primary.updatedAt)}
            />
            <FeedPrice
              name="Feed 2, from Bitstamp"
              price={oracle.secondary.priceUsd}
              note={when(oracle.secondary.updatedAt)}
            />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[#6B6B66]">
            USDC in US dollars. The team&apos;s keeper copies both prices into the contract about
            every 30 minutes, so you rely on that keeper. If either source is down, it writes nothing
            and the prices become too old. The check watches USDC because the vault is meant to hold
            it later. Today it holds XLM, so this shows how the stop works and does not protect
            against a fall in the XLM price.
          </p>
          <a
            href={explorerContractUrl(ORACLE_GUARD_ID)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-block text-sm font-medium text-[#1D4ED8] hover:underline"
          >
            Safety contract on Stellar Expert ↗
          </a>
        </div>
        <CheckTable
          checks={[
            {
              name: 'Price age',
              limit: minutes(oracle.maxStalenessSecs),
              now: minutes(age),
              ok: !oracle.isStale,
            },
            {
              name: 'Feeds agree',
              limit: formatBps(oracle.maxDivergenceBps),
              now: formatBps(oracle.divergenceBps),
              ok: oracle.divergenceBps <= oracle.maxDivergenceBps,
            },
            {
              name: 'Close to $1.00',
              limit: formatBps(oracle.maxDepegBps),
              now: formatBps(oracle.depegBps),
              ok: oracle.depegBps <= oracle.maxDepegBps,
            },
            {
              name: 'No sudden jump',
              limit: formatBps(oracle.maxStepBps),
              now: 'vs. last accepted price',
              ok: oracle.isSafe ? true : oracle.reasonCode === 'STEP_JUMP' ? false : null,
            },
          ]}
        />
      </div>
    </Panel>
  );
}

function AttackSimulator() {
  const { sandbox, simAttack, simResetFeeds, simSweep, simWithdraw } = useTreasury();
  const result = evaluateFeeds(sandbox.feeds);
  const tripped = sandbox.tripReason !== null;
  const account = [...sandbox.accounts].sort(
    (a, b) => accountValue(sandbox, b) - accountValue(sandbox, a)
  )[0];
  const amount = Math.min(1000, Math.floor(accountValue(sandbox, account)));

  return (
    <Panel accent={tripped ? 'crimson' : 'gold'} className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="text-lg font-semibold">Attack simulator</h2>
          <p className="mt-1 text-sm leading-relaxed text-[#5C5C58]">
            Runs in your browser with sample accounts and the contract&apos;s formulas and limits. It
            never sends a transaction, even with a wallet connected.
          </p>
        </div>
        <SourceTag mode="sandbox" />
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        {(Object.keys(ATTACKS) as AttackScenario[]).map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => simAttack(id)}
            className="pressable flex flex-col items-start rounded-xl border border-[#DCDCD6] bg-white p-4 text-left hover:border-[#B91C1C] cursor-pointer"
          >
            <span className="block text-sm font-semibold">{ATTACKS[id].title}</span>
            <span className="mt-1 block text-xs leading-relaxed text-[#5C5C58]">
              {ATTACKS[id].description}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <p className="text-sm font-semibold" aria-live="polite">
            {sandbox.tripReason
              ? `Simulated sweeps are stopped. ${describeReason(sandbox.tripReason)}`
              : 'Simulated prices are normal and sweeps are allowed.'}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <FeedPrice
              name="Simulated feed 1"
              price={sandbox.feeds.primary}
              note={`${minutes(sandbox.feeds.ageSecs)} old`}
            />
            <FeedPrice
              name="Simulated feed 2"
              price={sandbox.feeds.secondary}
              note={`${minutes(sandbox.feeds.ageSecs)} old`}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={simSweep} disabled={!tripped}>
              Try a sweep
            </Button>
            <Button onClick={() => simWithdraw(account.muxId, amount)} disabled={amount <= 0}>
              Try a {formatUsd(amount, 0)} withdrawal
            </Button>
            <Button variant="primary" onClick={simResetFeeds} disabled={!tripped}>
              Restore prices
            </Button>
          </div>
          <ul className="mt-4 space-y-1.5 text-xs text-[#5C5C58]" aria-live="polite">
            {sandbox.events.slice(0, 3).map((e) => (
              <li key={e.id}>
                <span className={e.blocked ? 'font-medium text-[#B91C1C]' : 'font-medium text-[#111111]'}>
                  {e.title}
                </span>
                {e.amountUsd !== undefined && `, ${formatUsd(e.amountUsd)}`}
              </li>
            ))}
          </ul>
        </div>
        <CheckTable
          checks={[
            {
              name: 'Price age',
              limit: minutes(SANDBOX_LIMITS.stalenessSecs),
              now: minutes(sandbox.feeds.ageSecs),
              ok: sandbox.feeds.ageSecs <= SANDBOX_LIMITS.stalenessSecs,
            },
            {
              name: 'Feeds agree',
              limit: formatBps(SANDBOX_LIMITS.divergenceBps),
              now: formatBps(result.divergenceBps),
              ok: result.divergenceBps <= SANDBOX_LIMITS.divergenceBps,
            },
            {
              name: 'Close to $1.00',
              limit: formatBps(SANDBOX_LIMITS.depegBps),
              now: formatBps(result.depegBps),
              ok: result.depegBps <= SANDBOX_LIMITS.depegBps,
            },
          ]}
        />
      </div>
    </Panel>
  );
}

export function OracleDefenseView() {
  const { networkMode } = useTreasury();
  const isTestnet = networkMode === 'testnet';

  return (
    <div className="space-y-8">
      <PageHeader title="Safety" mode={networkMode}>
        Before money leaves the vault for yield, a contract compares two prices. If they are old,
        disagree or move too far, sweeps stop. Withdrawals never wait for this check.
      </PageHeader>

      {isTestnet && <LiveGuard />}
      <AttackSimulator />

      {isTestnet && (
        <Panel className="p-5 sm:p-6">
          <h2 className="text-base font-semibold">The same test, done on Testnet</h2>
          <p className="mt-1 max-w-2xl text-sm text-[#5C5C58]">
            The deploy script wrote a false price, let the contract stop sweeps, and then withdrew as
            the account owner while it was stopped.
          </p>
          <div className="mt-2">
            <ActivityList types={['oracle_trip', 'withdraw', 'oracle_reset']} recordedOnly />
          </div>
        </Panel>
      )}
    </div>
  );
}
