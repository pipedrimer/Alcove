import { useEffect, useRef, useState, type FormEvent } from 'react';
import { StrKey } from '@stellar/stellar-sdk';
import { MAX_ROWS, PRICE_PER_ROW, type Network, type StatementResult } from '../../platform/order.ts';
import { ViewLink } from '../components/Layout';
import { StepBar } from '../components/StepBar';
import { Button, Field, INPUT_CLASS, PageHeader, Panel, TxLink } from '../components/ui/Primitives';
import { REPO_URL } from '../lib/deployment';
import { parseXlm, stroopsToDecimal } from '../lib/sorobanTestnet';
import {
  fetchStatement,
  loadOpenOrder,
  prepareOrder,
  saveOpenOrder,
  type OpenOrder,
} from '../lib/statements';
import { useAlcove } from '../store/alcoveStore';
import type { Account } from '../types/alcove';

/** A Mainnet account with a history long enough to show, and short enough for the default limit. */
const EXAMPLE = 'GDUY7J7A33TQWOSOQGDO776GGLM3UQERL4J3SPT56F6YS4ID7MLDERI4';
const TOP_UP = 500_000_000n; // 50 XLM
const LINK = 'font-medium text-[#1D4ED8] hover:underline';

interface Finished extends StatementResult {
  approvalHash: string;
  address: string;
}

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Receipt({ result }: { result: Finished }) {
  const section = useRef<HTMLDivElement>(null);
  useEffect(() => {
    section.current?.scrollIntoView({ block: 'center' });
  }, [result]);

  const collected = stroopsToDecimal(BigInt(result.collected));
  const returned = stroopsToDecimal(BigInt(result.returned));
  const [header, ...lines] = result.csv.trimEnd().split('\r\n');
  const download = () => {
    const url = URL.createObjectURL(new Blob([result.csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `statement-${result.address.slice(0, 8)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (result.rows === 0) {
    return (
      <Panel ref={section} className="p-5 sm:p-7">
        <h2 className="text-lg font-semibold">No payments found, so nothing was charged</h2>
        <p className="mt-2 text-sm text-[#5C5C58]">
          The platform cancelled your approval, and all {returned} XLM is free again. Cancellation{' '}
          <TxLink hash={result.hash} />
        </p>
      </Panel>
    );
  }

  return (
    <Panel ref={section} className="p-5 sm:p-7">
      <h2 className="font-editorial text-3xl">
        {result.rows} {result.rows === 1 ? 'row' : 'rows'} came to {collected} XLM
      </h2>
      <div className="mt-5">
        <StepBar free={Number(returned)} approved={0} collected={Number(collected)} />
      </div>
      <p className="mt-4 text-sm leading-relaxed text-[#5C5C58]">
        You approved up to{' '}
        {stroopsToDecimal(BigInt(result.collected) + BigInt(result.returned))} XLM.{' '}
        {returned === '0'
          ? 'All of it was used.'
          : `The other ${returned} XLM never left your account.`}
        {result.more && ' The history is longer than your limit, so these are the newest rows.'}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Button variant="primary" onClick={download}>
          Download the CSV
        </Button>
        <span className="text-xs text-[#5C5C58]">
          Your approval <TxLink hash={result.approvalHash} />
        </span>
        <span className="text-xs text-[#5C5C58]">
          Its collection <TxLink hash={result.hash} />
        </span>
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-label="First rows of the CSV"
        className="mt-6 overflow-x-auto"
      >
        <table className="w-full text-left font-mono text-xs whitespace-nowrap">
          <thead className="text-[#5C5C58]">
            <tr>
              {header.split(',').map((name) => (
                <th key={name} scope="col" className="border-b border-[#E6E5DF] py-2 pr-4 font-medium">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.slice(0, 5).map((line, i) => (
              <tr key={i}>
                {line.split(',').map((cell, j) => (
                  <td key={j} title={cell} className="border-b border-[#F0EFEA] py-2 pr-4">
                    {cell.length > 22 ? `${cell.slice(0, 10)}…${cell.slice(-4)}` : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lines.length > 5 && (
        <p className="mt-3 text-xs text-[#6B6B66]">The first 5 of {lines.length} rows.</p>
      )}
    </Panel>
  );
}

export function StatementsView() {
  const {
    accounts,
    liveAccounts,
    wallet,
    setWalletModalOpen,
    createAccounts,
    liveClaim,
    liveDeposit,
    liveTxPending,
    runLive,
    recordEvent,
    refreshLive,
  } = useAlcove();

  const [address, setAddress] = useState('');
  const [network, setNetwork] = useState<Network>('mainnet');
  const [limitText, setLimitText] = useState('30');
  const [chosen, setChosen] = useState<string | null>(null);
  const [open, setOpen] = useState<OpenOrder | null>(loadOpenOrder);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Finished | null>(null);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const owned = accounts.filter(
    (a) => wallet.publicKey !== null && liveAccounts[a.muxId]?.owner === wallet.publicKey
  );
  const account = owned.find((a) => a.muxId === chosen) ?? owned[0];
  const available = account ? (liveAccounts[account.muxId]?.availableStroops ?? 0n) : 0n;
  const busy = step !== null || liveTxPending !== null;

  const limit = parseXlm(limitText);
  const target = address.trim();
  const rowsCovered = limit === null ? 0n : limit / PRICE_PER_ROW;

  const problem = !StrKey.isValidEd25519PublicKey(target)
    ? 'Enter a Stellar account. It starts with G and has 56 characters.'
    : limit === null || limit < PRICE_PER_ROW
      ? `The limit has to cover at least one row, ${stroopsToDecimal(PRICE_PER_ROW)} XLM.`
      : limit > available
        ? `This account has ${stroopsToDecimal(available)} XLM free. Lower the limit or add test money.`
        : null;

  async function run(firstStep: string, task: () => Promise<void>) {
    setStep(firstStep);
    setError(null);
    try {
      await task();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setStep(null);
    }
  }

  const setUp = () =>
    run('Creating an account that only your wallet can withdraw from', async () => {
      const [created] = createAccounts(1, 'Spending balance');
      if (!created || !(await liveClaim(created))) return;
      setChosen(created.muxId);
      setStep('Adding 50 XLM of test money');
      await liveDeposit(created, TOP_UP);
    });

  async function deliver(current: OpenOrder) {
    setStep('The platform is checking your approval, reading the payments and collecting');
    const statement = await fetchStatement(current);
    const collected = BigInt(statement.collected);
    recordEvent({
      type: collected > 0n ? 'collect' : 'release',
      title: collected > 0n ? 'Stellar Statements collected' : 'Stellar Statements cancelled',
      muxId: current.order.account,
      txHash: statement.hash,
      ledger: statement.ledger,
      ...(collected > 0n && { amountXlm: Number(stroopsToDecimal(collected)) }),
    });
    void refreshLive();
    // If the customer has left the page, the order stays saved and can be fetched again.
    if (!mounted.current) return;
    saveOpenOrder(null);
    setOpen(null);
    setResult({
      ...statement,
      approvalHash: current.approvalHash,
      address: current.order.address,
    });
  }

  function placeOrder(from: Account) {
    if (problem || limit === null) {
      setError(problem);
      return;
    }
    void run('Waiting for your wallet to approve', async () => {
      setResult(null);
      const prepared = await prepareOrder(wallet, {
        account: from.muxId,
        network,
        address: target,
        limit,
      });
      let approved: OpenOrder | null = null;
      await runLive(
        'hold',
        {
          type: 'hold',
          title: 'Approval for Stellar Statements',
          muxId: from.muxId,
          amountXlm: Number(stroopsToDecimal(limit)),
        },
        async () => {
          const { hash, ledger } = await prepared.approve();
          approved = { order: prepared.order, limit: limit.toString(), approvalHash: hash };
          saveOpenOrder(approved);
          return { txHash: hash, ledger };
        }
      );
      // `runLive` has already shown why it failed.
      if (!approved) return;
      setOpen(approved);
      await deliver(approved);
    });
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (account && !busy) placeOrder(account);
  };

  return (
    <div className="space-y-8">
      <PageHeader title="Stellar Statements">
        A sample platform that is paid from Alcove balances. It exports any Stellar account&apos;s
        payments as a CSV, for {stroopsToDecimal(PRICE_PER_ROW)} test XLM per row. Nobody knows how
        many rows there will be until it looks, so you approve a limit and pay only for what you
        get.
      </PageHeader>

      <div className="grid items-start gap-8 lg:grid-cols-[3fr_2fr] lg:gap-12">
        <Panel className="p-5 sm:p-7">
          <form onSubmit={handleSubmit} noValidate className="space-y-5">
            <div>
              <Field label="Stellar account to export">
                {(id) => (
                  <input
                    id={id}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="G…"
                    autoComplete="off"
                    spellCheck={false}
                    className={`${INPUT_CLASS} font-mono`}
                  />
                )}
              </Field>
              <button
                type="button"
                className={`mt-2 cursor-pointer text-sm ${LINK}`}
                onClick={() => {
                  setAddress(EXAMPLE);
                  setNetwork('mainnet');
                }}
              >
                Use an example account
              </button>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Network to read from">
                {(id) => (
                  <select
                    id={id}
                    value={network}
                    onChange={(e) => setNetwork(e.target.value as Network)}
                    className={INPUT_CLASS}
                  >
                    <option value="mainnet">Mainnet</option>
                    <option value="testnet">Testnet</option>
                  </select>
                )}
              </Field>
              <Field
                label="Your limit in test XLM"
                hint={`Covers up to ${rowsCovered > BigInt(MAX_ROWS) ? MAX_ROWS : rowsCovered} rows`}
              >
                {(id, describedBy) => (
                  <input
                    id={id}
                    aria-describedby={describedBy}
                    inputMode="decimal"
                    autoComplete="off"
                    value={limitText}
                    onChange={(e) => setLimitText(e.target.value)}
                    className={`${INPUT_CLASS} tabular-nums`}
                  />
                )}
              </Field>
            </div>

            {open && !busy ? (
              <div className="border-t border-[#E6E5DF] pt-5">
                <p className="text-sm leading-relaxed">
                  You approved {stroopsToDecimal(BigInt(open.limit))} XLM for an order that is not
                  finished. Asking again never costs more than you approved.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => void run('Asking again', () => deliver(open))}>
                    Get this statement
                  </Button>
                  <Button
                    onClick={() => {
                      saveOpenOrder(null);
                      setOpen(null);
                      setError(null);
                    }}
                  >
                    Start a new order
                  </Button>
                </div>
              </div>
            ) : !wallet.connected ? (
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                onClick={() => setWalletModalOpen(true)}
              >
                Connect a wallet to order
              </Button>
            ) : !account ? (
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => void setUp()}
              >
                Create an account with 50 test XLM
              </Button>
            ) : (
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
                Approve up to {limit === null ? '…' : stroopsToDecimal(limit)} XLM and export
              </Button>
            )}

            <div aria-live="polite" className="text-sm empty:hidden">
              {step && <p className="text-[#5C5C58]">{step}…</p>}
              {error && !step && <p className="text-[#B91C1C]">{error}</p>}
            </div>
          </form>
        </Panel>

        <aside className="space-y-5 lg:pt-7">
          {account && (
            <div>
              {owned.length > 1 ? (
                <Field label="Pay from">
                  {(id) => (
                    <select
                      id={id}
                      value={account.muxId}
                      disabled={busy}
                      onChange={(e) => setChosen(e.target.value)}
                      className={INPUT_CLASS}
                    >
                      {owned.map((a) => (
                        <option key={a.muxId} value={a.muxId}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              ) : (
                <h2 className="text-sm font-semibold">{account.label}</h2>
              )}
              <p className="font-editorial mt-3 text-5xl tabular-nums">
                {stroopsToDecimal(available)}
              </p>
              <p className="mt-1 text-sm text-[#5C5C58]">XLM free to withdraw or approve</p>
              <Button
                size="sm"
                className="mt-4"
                disabled={busy}
                onClick={() => void liveDeposit(account, TOP_UP)}
              >
                Add 50 test XLM
              </Button>
            </div>
          )}
          <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-[#5C5C58]">
            <li>Your wallet approves a limit for this one order. It ends by itself after 15 minutes.</li>
            <li>The platform&apos;s server asks the vault whether the order is covered.</li>
            <li>It reads the payments, collects for those rows, and sends you the file.</li>
          </ol>
          <p className="text-sm leading-relaxed text-[#5C5C58]">
            The platform has its own key and never holds your balance. You can{' '}
            <ViewLink view="accounts" className={LINK}>
              withdraw the rest
            </ViewLink>{' '}
            at any time. The payment data is real, and only the money is test money.{' '}
            <a
              href={`${REPO_URL}#a-platform-that-uses-it`}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK}
            >
              How it is built ↗
            </a>
          </p>
        </aside>
      </div>

      {result && <Receipt result={result} />}
    </div>
  );
}
