import { ActivityList } from '../components/ActivityList';
import { ViewLink } from '../components/Layout';
import { Panel, TestnetTag, WAddressTerm } from '../components/ui/Primitives';
import { formatRelativeTime, formatXlm } from '../lib/format';
import { useAlcove } from '../store/alcoveStore';
import type { NavViewId } from '../types/alcove';

const PRIMARY_LINK =
  'pressable inline-flex h-11 items-center justify-center rounded-lg bg-[#111111] px-5 text-sm font-medium text-white hover:bg-[#262626]';
const SECONDARY_LINK =
  'pressable inline-flex h-11 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-5 text-sm font-medium text-[#111111] hover:bg-[#F5F4F0]';

const STEPS: { title: string; text: string; view: NavViewId; link: string }[] = [
  {
    title: 'You add 100',
    text: 'It goes into an account that your own wallet owns, not to the platform. You can take it back at any time.',
    view: 'accounts',
    link: 'Open an account',
  },
  {
    title: 'You order something for 30',
    text: 'You approve 30 for that order. The platform can see that it is covered. The other 70 stay free to withdraw.',
    view: 'accounts',
    link: 'Place an order',
  },
  {
    title: 'The platform delivers and collects',
    text: 'It can take up to 30, once. If it never collects, the approval ends and the 30 are free again.',
    view: 'proofs',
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

const COMPARISON = [
  {
    question: 'Where is your money?',
    usual: "In the platform's own wallets. Your balance is a number on a screen",
    alcove: 'In a public contract, in an account your wallet owns',
  },
  {
    question: 'Who can move it?',
    usual: 'The platform, without asking you',
    alcove: 'Only you. A platform gets only what you approved',
  },
  {
    question: 'The platform is hacked',
    usual: 'Your whole balance can be taken',
    alcove: 'Only orders open at that moment can be collected',
  },
  {
    question: 'The platform freezes or shuts down',
    usual: 'You wait, and may not get it all back',
    alcove: 'You withdraw as usual',
  },
  {
    question: 'You buy something',
    usual: 'The platform changes your balance',
    alcove: 'You approve an amount, it collects up to that',
  },
];

const STELLAR_TECH = [
  {
    name: 'W... addresses (CAP-0084)',
    text: 'The account number is part of the address. A payment needs no memo, and no contract has to be deployed for each customer.',
  },
  {
    name: 'Soroban smart contract',
    text: 'One contract holds every balance and enforces the rules: only the owner withdraws, and a platform collects only what was approved.',
  },
  {
    name: 'Contract authorization',
    text: "The customer's own Stellar wallet signs each withdrawal and each approval. The contract refuses the call without it.",
  },
];

const HACKS_URL =
  'https://www.trmlabs.com/resources/blog/a-record-year-for-crypto-hacks-with-nearly-usd-9-billion-stolen';
const SYNAPSE_URL =
  'https://www.nbcnews.com/business/consumer/-no-money-thousands-americans-see-savings-vanish-synapse-fintech-crisi-rcna181419';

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
  const { live, refreshLive } = useAlcove();
  const { metrics } = live;
  const pending = live.status === 'error' ? 'Unavailable' : 'Loading…';

  return (
    <div className="space-y-14">
      <section className="grid gap-8 lg:grid-cols-12 lg:items-center">
        <div className="lg:col-span-7">
          <h1 className="font-editorial text-[2.4rem] text-[#111111] sm:text-[3.4rem]">
            Use a platform without handing it your money.
          </h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-[#5C5C58]">
            When you add money to a platform, it often goes into the platform&apos;s own wallets. The
            balance you see is just a number on a screen. If the platform is hacked, misuses the
            money or shuts down, your balance can go with it.
          </p>
          <p className="mt-3 max-w-xl text-base leading-relaxed text-[#111111]">
            With Alcove, your balance on the platform stays yours. Only you can withdraw it. When you
            buy something, you approve that amount, and it is all the platform can collect. The
            platform knows the order is covered before it delivers.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <ViewLink view="accounts" className={PRIMARY_LINK}>
              Try it with test money
            </ViewLink>
            <ViewLink view="proofs" className={SECONDARY_LINK}>
              Check the proofs
            </ViewLink>
          </div>
        </div>

        <Panel elevated className="lg:col-span-5">
          <div className="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xs font-medium text-[#5C5C58]">Customer balances</h2>
              <TestnetTag />
            </div>
            <p className="mt-2 text-3xl font-semibold tracking-tight tabular-nums break-words sm:text-4xl">
              {metrics ? formatXlm(metrics.totalXlm) : pending}
            </p>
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
          </div>
          <dl className="grid grid-cols-2 divide-x divide-[#E6E5DF] border-t border-[#E6E5DF]">
            <Stat
              label="Held by the contract"
              value={metrics ? formatXlm(metrics.tokenXlm) : pending}
              note="Never less than the balances"
            />
            <Stat
              label="Funded accounts"
              value={metrics ? String(metrics.fundedAccounts) : pending}
              note="Each has one owner"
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

      <section aria-labelledby="stellar">
        <h2 id="stellar" className="font-editorial text-3xl">
          Built on Stellar
        </h2>
        <p className="mt-4 max-w-3xl text-base leading-relaxed text-[#111111]">
          Protocol 30&apos;s new <WAddressTerm /> addresses give every customer their own deposit
          address inside one smart contract, and that contract lets only the customer&apos;s own
          wallet withdraw.
        </p>
        <dl className="mt-6 grid gap-x-8 gap-y-6 md:grid-cols-3">
          {STELLAR_TECH.map((tech) => (
            <div key={tech.name} className="border-t border-[#111111] pt-3">
              <dt className="text-[15px] font-semibold">{tech.name}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">{tech.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="difference">
        <h2 id="difference" className="font-editorial text-3xl">
          What changes for you
        </h2>
        <Panel className="mt-5 overflow-hidden">
          <table className="block w-full text-left text-sm md:table">
            <thead className="hidden border-b border-[#E6E5DF] text-xs text-[#5C5C58] md:table-header-group">
              <tr>
                <td className="w-[28%] px-5 py-3" />
                <th scope="col" className="w-[36%] px-5 py-3 font-medium">
                  Balance held by the platform
                </th>
                <th scope="col" className="px-5 py-3 font-semibold text-[#111111]">
                  With Alcove
                </th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-[#F0EFEA] md:table-row-group">
              {COMPARISON.map((row) => (
                <tr key={row.question} className="block px-5 py-4 md:table-row md:px-0 md:py-0">
                  <th scope="row" className="block font-semibold md:table-cell md:px-5 md:py-3.5">
                    {row.question}
                  </th>
                  <td className="mt-1.5 block text-[#5C5C58] md:table-cell md:px-5 md:py-3.5">
                    <span className="md:hidden">Usually: </span>
                    {row.usual}
                  </td>
                  <td className="mt-1 block font-medium text-[#065F46] md:table-cell md:px-5 md:py-3.5">
                    <span className="md:hidden">With Alcove: </span>
                    {row.alcove}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#5C5C58]">
          2026 is the worst year on record for crypto hacks. Almost $9 billion was stolen, in nearly
          three times as many hacks as in 2025. Attackers who got hold of keys and internal systems
          took the most, including from the DeFi projects KelpDAO and Drift.{' '}
          <a
            href={HACKS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#1D4ED8] hover:underline"
          >
            TRM Labs ↗
          </a>{' '}
          With Alcove, a platform has no key that can empty your balance.
        </p>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[#5C5C58]">
          A platform can also just fail. In 2024 the fintech company Synapse went bankrupt, and more than 100,000 people were locked
          out of their money.{' '}
          <a
            href={SYNAPSE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#1D4ED8] hover:underline"
          >
            NBC News ↗
          </a>
        </p>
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
        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-[#5C5C58]">
          It does not fit a platform that has to move your balance without asking, such as an
          exchange that trades from one shared wallet.
        </p>
      </section>

      <section aria-labelledby="why" className="grid gap-6 md:grid-cols-2">
        <h2 id="why" className="font-editorial text-3xl md:col-span-2">
          Why it works
        </h2>
        <div>
          <h3 className="text-[15px] font-semibold">Your wallet is the only key</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            The platform has no way to withdraw your balance, and neither do we. Withdrawals keep
            working even while new deposits are paused.{' '}
            <ViewLink view="proofs" className="font-medium text-[#1D4ED8] hover:underline">
              What you still have to trust
            </ViewLink>
          </p>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold">Paying works like a hotel card hold</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">
            A hotel blocks an amount on your card and charges what you owe. This is the same idea for
            a balance you own. Delivering is still the platform&apos;s job, and the contract does not
            check it.
          </p>
        </div>
      </section>

      <section>
        <Panel className="min-w-0 p-5 sm:p-6">
          <h2 className="text-base font-semibold">Recent transactions</h2>
          <p className="mt-0.5 mb-3 text-xs text-[#6B6B66]">
            Confirmed on Stellar Testnet. Every link opens the transaction.
          </p>
          <ActivityList />
        </Panel>
      </section>
    </div>
  );
}
