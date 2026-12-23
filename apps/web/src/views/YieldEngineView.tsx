import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { ActivityList } from '../components/ActivityList';
import { Button, PageHeader, Panel } from '../components/ui/Primitives';
import { explorerContractUrl, YIELD_ADAPTER_ID } from '../lib/deployment';
import { formatCompactUsd, formatUsd, formatXlm } from '../lib/format';
import {
  idleBalance,
  oneDayYield,
  SANDBOX_APY_PCT,
  SANDBOX_SLEEVES,
  sweepableAmount,
} from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';

function Stats({ items }: { items: { label: string; value: string; note: string }[] }) {
  return (
    <Panel>
      <dl className="grid divide-y divide-[#E6E5DF] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        {items.map((item) => (
          <div key={item.label} className="p-5">
            <dt className="text-xs font-medium text-[#5C5C58]">{item.label}</dt>
            <dd className="mt-1.5 text-2xl font-semibold tabular-nums">{item.value}</dd>
            <dd className="mt-1 text-xs text-[#6B6B66]">{item.note}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function LiveYield() {
  const { live, liveTxPending, liveSweep, liveHarvest } = useTreasury();
  const { metrics, strategy, oracle } = live;
  const pending = live.status === 'error' ? 'Unavailable' : 'Loading…';
  const sweepable = metrics ? metrics.idleXlm - metrics.totalManagedXlm * 0.1 : 0;
  const busy = liveTxPending !== null;

  let sweepNote = 'Moves everything above the 10% liquid part into yield. Any wallet can call it.';
  if (metrics?.paused) sweepNote = 'The vault is paused.';
  else if (oracle && !oracle.isSafe) sweepNote = 'Stopped by the safety check.';
  else if (metrics && sweepable < 0.0001) {
    sweepNote = 'Nothing to move: deposits already sweep automatically.';
  }
  const canSweep =
    Boolean(metrics && oracle?.isSafe && !metrics.paused) && sweepable >= 0.0001 && !busy;

  return (
    <>
      <PageHeader title="Yield" mode="testnet">
        When money comes in, the vault keeps 10% as cash and lends the rest to a Blend pool on
        Testnet. Borrowers in that pool pay the interest. Withdrawals use the cash first. If the
        pool is short of cash, the rest may have to wait.
      </PageHeader>

      <Stats
        items={[
          {
            label: 'Pool rate now',
            value: strategy
              ? strategy.supplyRatePct === null
                ? 'Unavailable'
                : `${strategy.supplyRatePct.toFixed(1)}%`
              : pending,
            note: 'Per year, from test borrowers. It changes all the time and is not a forecast',
          },
          {
            label: 'Lent out',
            value: metrics ? formatXlm(metrics.deployedXlm, 2) : pending,
            note: 'In the Blend test pool',
          },
          {
            label: 'Ready to harvest',
            value: strategy ? formatXlm(strategy.unharvestedXlm, 4) : pending,
            note: 'Interest since the last harvest',
          },
          {
            label: 'Share price',
            value: metrics ? metrics.sharePrice.toFixed(8) : pending,
            note: metrics
              ? `${formatXlm(metrics.totalYieldHarvestedXlm)} harvested so far`
              : pending,
          },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel className="space-y-6 p-5 sm:p-6">
          <h2 className="text-base font-semibold">Run it yourself</h2>
          <div>
            <Button
              variant="primary"
              size="lg"
              disabled={!metrics || metrics.paused || busy}
              onClick={() => void liveHarvest()}
            >
              {liveTxPending === 'harvest' ? 'Waiting for Testnet…' : 'Harvest yield'}
            </Button>
            <p className="mt-2 text-xs leading-relaxed text-[#5C5C58]">
              Adds the interest earned since the last harvest to the share price. It is one update,
              so every account gains at once. Any wallet can call it, and the team&apos;s service
              does so every 30 minutes.
            </p>
          </div>
          <div>
            <Button size="lg" disabled={!canSweep} onClick={() => void liveSweep()}>
              {liveTxPending === 'sweep' ? 'Waiting for Testnet…' : 'Sweep idle money'}
            </Button>
            <p className="mt-2 text-xs leading-relaxed text-[#5C5C58]">{sweepNote}</p>
          </div>
          <a
            href={explorerContractUrl(YIELD_ADAPTER_ID)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block text-sm font-medium text-[#1D4ED8] hover:underline"
          >
            Yield adapter on Stellar Expert ↗
          </a>
        </Panel>

        <Panel className="p-5 sm:p-6">
          <h2 className="text-base font-semibold">Yield transactions</h2>
          <div className="mt-2">
            <ActivityList types={['fund', 'harvest', 'sweep']} />
          </div>
        </Panel>
      </div>
    </>
  );
}

function SampleYield() {
  const { sandbox, simHarvest, simSweep } = useTreasury();
  const sweepable = sweepableAmount(sandbox);
  const sleeves = SANDBOX_SLEEVES.map((s) => ({
    ...s,
    amount: (sandbox.deployedUsd * s.weightPct) / 100,
  }));

  return (
    <>
      <PageHeader title="Yield" mode="sandbox">
        An idea for later: spreading idle money over several dollar tokens. The rates and weights are
        sample numbers, and none of these pools are connected.
      </PageHeader>

      <Stats
        items={[
          {
            label: 'Sample rate',
            value: `${SANDBOX_APY_PCT.toFixed(2)}%`,
            note: 'Weighted over the four sleeves',
          },
          { label: 'Earning', value: formatCompactUsd(sandbox.deployedUsd), note: 'Sample dollars' },
          {
            label: 'Liquid',
            value: formatCompactUsd(idleBalance(sandbox)),
            note: 'Kept for withdrawals',
          },
          {
            label: 'Share price',
            value: sandbox.sharePrice.toFixed(6),
            note: 'Rises with each harvest',
          },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <Panel className="p-5 sm:p-6 lg:col-span-7">
          <h2 className="text-base font-semibold">Sample split</h2>
          <div
            className="mt-4 h-[200px]"
            role="img"
            aria-label={sleeves.map((s) => `${s.title}: ${formatCompactUsd(s.amount)}`).join(', ')}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={sleeves} layout="vertical" margin={{ right: 64, left: 0 }}>
                <XAxis type="number" hide />
                <YAxis
                  type="category"
                  dataKey="symbol"
                  width={64}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: '#5C5C58', fontSize: 12 }}
                />
                <Bar
                  dataKey="amount"
                  fill="#0F766E"
                  radius={[0, 4, 4, 0]}
                  barSize={18}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="amount"
                    position="right"
                    formatter={(v: number) => formatCompactUsd(v)}
                    style={{ fill: '#111111', fontSize: 12 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-3 divide-y divide-[#F0EFEA] border-t border-[#F0EFEA]">
            {sleeves.map((s) => (
              <li key={s.symbol} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{s.title}</span>{' '}
                  <span className="text-xs text-[#6B6B66]">{s.description}</span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {s.weightPct}% at {s.apyPct.toFixed(2)}%
                </span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="space-y-6 p-5 sm:p-6 lg:col-span-5">
          <h2 className="text-base font-semibold">Try it</h2>
          <div>
            <Button variant="primary" size="lg" onClick={simHarvest}>
              Add one day of yield
            </Button>
            <p className="mt-2 text-xs text-[#5C5C58]">
              Adds {formatUsd(oneDayYield(sandbox))} by raising the share price once.
            </p>
          </div>
          <div>
            <Button
              size="lg"
              onClick={simSweep}
              disabled={sandbox.tripReason !== null || sweepable < 0.01}
            >
              Sweep idle money
            </Button>
            <p className="mt-2 text-xs text-[#5C5C58]">
              {sandbox.tripReason
                ? 'Stopped by the simulated safety check.'
                : sweepable < 0.01
                  ? 'Nothing to move. Only the 10% liquid part is left.'
                  : `Moves ${formatUsd(sweepable)}.`}
            </p>
          </div>
          <ActivityList types={['harvest', 'sweep']} limit={4} />
        </Panel>
      </div>
    </>
  );
}

export function YieldEngineView() {
  const { networkMode } = useTreasury();
  return (
    <div className="space-y-8">{networkMode === 'testnet' ? <LiveYield /> : <SampleYield />}</div>
  );
}
