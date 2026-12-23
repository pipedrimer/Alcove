import type { ReactNode } from 'react';
import { ActivityList } from '../components/ActivityList';
import { ViewLink } from '../components/Layout';
import { WAddressTerm } from '../components/ui/Primitives';
import { REPO_URL } from '../lib/deployment';
import { formatXlm } from '../lib/format';
import { useAlcove } from '../store/alcoveStore';

const HACKS_URL =
  'https://www.trmlabs.com/resources/blog/a-record-year-for-crypto-hacks-with-nearly-usd-9-billion-stolen';

const TEXT_LINK = 'font-medium text-[#1D4ED8] hover:underline';

/** One order, step by step. Each bar shows where the 100 is. */
const STEPS = [
  {
    title: 'Fund your account',
    text: 'Your deposit is held in a Soroban contract, and only your wallet can withdraw it.',
    free: 100,
    approved: 0,
    collected: 0,
  },
  {
    title: 'Approve an order',
    text: 'You sign a hold with a maximum amount and an expiry date. The platform can verify the funds before it delivers.',
    free: 70,
    approved: 30,
    collected: 0,
  },
  {
    title: 'The platform collects',
    text: 'Once, up to the limit you approved. Anything it does not collect returns to your available balance.',
    free: 80,
    approved: 0,
    collected: 20,
  },
];

const COMPARISON = [
  {
    question: 'Where is your money?',
    usual: "In the platform's own wallets",
    alcove: 'In a contract, under your control',
  },
  {
    question: 'Who can move it?',
    usual: 'The platform, without asking',
    alcove: 'Only you, except what you approve for an order',
  },
  {
    question: 'If they are hacked',
    usual: 'Your whole balance is at risk',
    alcove: 'Only approved orders are at risk',
  },
  {
    question: 'If they shut down',
    usual: 'You wait, and may not get it all',
    alcove: 'You withdraw as usual',
  },
];

const PLATFORM_REASONS = [
  {
    title: 'Easier to trust',
    text: 'Customers can check for themselves that you cannot touch their balance.',
  },
  {
    title: 'Covered before you deliver',
    text: 'Verify the funds first. The customer cannot withdraw the approved amount until the hold ends.',
  },
  {
    title: 'A breach costs less',
    text: 'Stolen platform keys could collect only from holds customers have already approved.',
  },
  {
    title: 'Charge the real cost',
    text: 'Collect up to the approved limit. Anything you do not collect returns to the customer.',
  },
];

const INTEGRATION = [
  { step: 'Give each customer an address', call: 'register_sub_account' },
  { step: 'Ask for approval at checkout', call: 'place_hold' },
  { step: 'Check that it is covered', call: 'get_holds' },
  { step: 'Deliver, then collect', call: 'collect_hold' },
];

const STELLAR_TECH = [
  {
    name: 'W... addresses',
    text: 'New in Protocol 30 (CAP-0084). No memo, and no contract per customer.',
  },
  {
    name: 'Soroban smart contract',
    text: 'Holds the balances and enforces the rules.',
  },
  {
    name: 'Contract authorization',
    text: "Every withdrawal and approval needs the customer's own signature.",
  },
];

function Section({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <h2 id={`${id}-title`} className="font-editorial text-4xl sm:text-5xl">
        {title}
      </h2>
      {lead && (
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-[#5C5C58] sm:text-lg">{lead}</p>
      )}
      <div className="mt-10">{children}</div>
    </section>
  );
}

function StepBar({ free, approved, collected }: { free: number; approved: number; collected: number }) {
  const parts = [
    { label: 'yours', value: free, className: 'bg-[#065F46] text-white' },
    { label: 'approved', value: approved, className: 'bg-[#FDE68A] text-[#78350F]' },
    { label: 'collected', value: collected, className: 'bg-[#DCDCD6] text-[#111111]' },
  ].filter((part) => part.value > 0);
  return (
    <div className="flex h-16 gap-1">
      {parts.map((part) => (
        <div
          key={part.label}
          style={{ flexGrow: part.value, flexBasis: 0 }}
          className={`flex min-w-[4.75rem] flex-col justify-center rounded-lg px-3 ${part.className}`}
        >
          <span className="text-lg leading-tight font-semibold tabular-nums">{part.value}</span>
          <span className="text-xs leading-tight">{part.label}</span>
        </div>
      ))}
    </div>
  );
}

function LiveLine() {
  const { live, refreshLive } = useAlcove();
  if (live.status === 'error' && !live.metrics) {
    return (
      <>
        Stellar Testnet could not be read.{' '}
        <button
          type="button"
          onClick={() => void refreshLive()}
          className="font-medium text-[#1D4ED8] underline cursor-pointer"
        >
          Try again
        </button>
      </>
    );
  }
  if (!live.metrics) return <>Reading Stellar Testnet…</>;
  const { totalXlm, fundedAccounts } = live.metrics;
  return (
    <>
      Live on Stellar Testnet: {formatXlm(totalXlm)} of test money in {fundedAccounts} customer{' '}
      {fundedAccounts === 1 ? 'account' : 'accounts'}
    </>
  );
}

export function OverviewView() {
  return (
    <div className="space-y-24 pb-8 sm:space-y-36 sm:pb-16">
      <section className="pt-8 sm:pt-20">
        <h1 className="font-editorial max-w-4xl text-[2.9rem] text-[#111111] sm:text-[5rem]">
          Use a platform without handing it your money.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-[#5C5C58] sm:text-xl">
          Your balance on a platform is often just a promise. Alcove lets you fund a platform
          account without giving up custody: only your wallet can withdraw, and the platform can
          collect only what you approve.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <ViewLink
            view="accounts"
            className="pressable inline-flex h-12 items-center justify-center rounded-lg bg-[#111111] px-6 text-[15px] font-medium text-white hover:bg-[#262626]"
          >
            Try it with test money
          </ViewLink>
          <a
            href="#platforms"
            className="pressable inline-flex h-12 items-center justify-center rounded-lg border border-[#DCDCD6] bg-white px-6 text-[15px] font-medium text-[#111111] hover:bg-[#F5F4F0]"
          >
            For platforms
          </a>
        </div>
        <p className="mt-9 flex items-baseline gap-2.5 text-sm text-[#5C5C58]" aria-live="polite">
          <span
            className="h-2 w-2 shrink-0 -translate-y-px rounded-full bg-[#059669]"
            aria-hidden="true"
          />
          <span>
            <LiveLine />
          </span>
        </p>
      </section>

      <Section
        id="why"
        title="A balance on a screen can disappear"
        lead={
          <>
            Almost $9 billion in crypto was stolen in 2026, the worst year on record (
            <a href={HACKS_URL} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>
              TRM Labs ↗
            </a>
            ). Protecting customer funds shouldn&apos;t rest on a platform&apos;s security alone,
            least of all at an early-stage startup, where a single hack can end the company.
          </>
        }
      >
        <table className="block w-full text-left text-[15px] md:table">
          <thead className="hidden text-sm text-[#5C5C58] md:table-header-group">
            <tr className="border-b border-[#111111]">
              <td className="w-[28%] py-3" />
              <th scope="col" className="w-[38%] py-3 pr-8 font-medium">
                Balance held by the platform
              </th>
              <th scope="col" className="py-3 font-semibold text-[#111111]">
                With Alcove
              </th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-[#E6E5DF] border-t border-[#111111] md:table-row-group md:border-t-0">
            {COMPARISON.map((row) => (
              <tr key={row.question} className="block py-5 md:table-row">
                <th scope="row" className="block font-semibold md:table-cell md:py-5 md:pr-8">
                  {row.question}
                </th>
                <td className="mt-1.5 block text-[#5C5C58] md:table-cell md:py-5 md:pr-8">
                  <span className="md:hidden">Usually: </span>
                  {row.usual}
                </td>
                <td className="mt-1 block font-medium text-[#065F46] md:table-cell md:py-5">
                  <span className="md:hidden">Alcove: </span>
                  {row.alcove}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section
        id="how-it-works"
        title="How it works"
        lead="Here is a balance of 100 and an order of up to 30. It works like the hold a hotel places on your card."
      >
        <ol className="grid gap-12 md:grid-cols-3 md:gap-10">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <StepBar free={step.free} approved={step.approved} collected={step.collected} />
              <h3 className="mt-5 text-lg font-semibold">
                {i + 1}. {step.title}
              </h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#5C5C58]">{step.text}</p>
            </li>
          ))}
        </ol>
      </Section>

      <section
        id="platforms"
        aria-labelledby="platforms-title"
        className="-mx-4 scroll-mt-20 bg-[#111111] px-6 py-16 text-white sm:mx-0 sm:rounded-3xl sm:px-14 sm:py-20"
      >
        <h2 id="platforms-title" className="text-sm font-medium text-[#A7F3D0]">
          For platforms
        </h2>
        <p className="font-editorial mt-4 max-w-3xl text-4xl sm:text-5xl">
          Let customers fund an account without giving up custody.
        </p>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-[#C9C9C3] sm:text-lg">
          For stores, pay-as-you-go services, bookings and repairs. It matters most
          for early-stage teams that still have to earn trust.
        </p>

        <ul className="mt-14 grid gap-x-14 gap-y-10 sm:grid-cols-2">
          {PLATFORM_REASONS.map((reason) => (
            <li key={reason.title}>
              <h3 className="text-lg font-semibold">{reason.title}</h3>
              <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-[#C9C9C3]">
                {reason.text}
              </p>
            </li>
          ))}
        </ul>

        <div className="mt-16 border-t border-[#3A3A38] pt-10">
          <h3 className="text-lg font-semibold">What you add to your site</h3>
          <ol className="mt-7 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {INTEGRATION.map((item, i) => (
              <li key={item.call}>
                <p className="text-[15px] leading-snug font-medium">
                  {i + 1}. {item.step}
                </p>
                <code className="mt-2 block font-mono text-xs text-[#A7F3D0]">{item.call}</code>
              </li>
            ))}
          </ol>
          <p className="mt-10 max-w-2xl text-sm leading-relaxed text-[#C9C9C3]">
            There is no ready-made kit yet, so your developers call the contract directly.{' '}
            <a
              href={`${REPO_URL}#for-platforms`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-white underline underline-offset-4"
            >
              Read how to integrate ↗
            </a>
          </p>
        </div>
      </section>

      <Section
        id="stellar"
        title="Built on Stellar"
        lead={
          <>
            Stellar&apos;s new <WAddressTerm /> addresses give every customer their own deposit
            address within a single contract, and that contract lets only the customer&apos;s own
            wallet withdraw.
          </>
        }
      >
        <dl className="grid gap-10 md:grid-cols-3">
          {STELLAR_TECH.map((tech) => (
            <div key={tech.name} className="border-t border-[#111111] pt-4">
              <dt className="text-lg font-semibold">{tech.name}</dt>
              <dd className="mt-1.5 text-[15px] leading-relaxed text-[#5C5C58]">{tech.text}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section
        id="activity"
        title="Check it yourself"
        lead={
          <>
            Every transaction links to a public explorer. You can also{' '}
            <ViewLink view="proofs" className={TEXT_LINK}>
              try to take a customer&apos;s money
            </ViewLink>{' '}
            and read what you still have to trust.
          </>
        }
      >
        <ActivityList limit={4} />
      </Section>
    </div>
  );
}
