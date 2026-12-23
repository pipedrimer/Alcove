import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  CopyChip,
  Field,
  INPUT_CLASS,
  PageHeader,
  Panel,
  TxLink,
} from '../components/ui/Primitives';
import { AttemptList } from '../components/Holds';
import {
  explorerContractUrl,
  PROOF_ACCOUNT_ID,
  PROOF_ADDRESS,
  PROOF_TRANSACTIONS,
  VAULT_ID,
  VAULT_WASM_HASH,
} from '../lib/deployment';
import { formatAddress } from '../lib/format';
import {
  decodeMuxedContractAddress,
  encodeMuxedContractAddress,
  MAX_U64,
} from '../lib/muxedAddress';
import { tryRefusals, type TheftAttempt } from '../lib/sorobanTestnet';

/** Lets the visitor ask the live contract to give a customer's money to someone else. */
function RefusalTest() {
  const [attempts, setAttempts] = useState<TheftAttempt[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setTesting(true);
    setError(null);
    try {
      setAttempts(await tryRefusals());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The test did not finish. Try again.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Panel className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="text-base font-semibold">Can anyone else take the money?</h2>
          <p className="mt-1 text-sm leading-relaxed text-[#5C5C58]">
            Ask the live contract to pay the shop, our admin or our operator (the service that credits
            transfers) from account #{PROOF_ACCOUNT_ID}, which belongs to a customer.
          </p>
        </div>
        <Button variant="primary" disabled={testing} onClick={() => void run()}>
          {testing ? 'Asking the contract…' : 'Try to take it'}
        </Button>
      </div>
      <div aria-live="polite">
        {error && <p className="mt-3 text-sm text-[#B91C1C]">{error}</p>}
        {attempts && (
          <div className="mt-4 space-y-3 border-t border-[#F0EFEA] pt-4 text-sm">
            <AttemptList attempts={attempts} />
            <p className="text-xs text-[#6B6B66]">
              Error 3 means that the caller is not the owner. These are test calls, so nothing was
              sent.
            </p>
          </div>
        )}
      </div>
    </Panel>
  );
}

function AddressInspector() {
  const [address, setAddress] = useState(PROOF_ADDRESS);
  const [muxId, setMuxId] = useState(PROOF_ACCOUNT_ID);
  const result = useMemo(() => decodeMuxedContractAddress(address.trim()), [address]);

  const idValid = /^\d{1,20}$/.test(muxId.trim()) && BigInt(muxId.trim()) <= MAX_U64;
  const handleIdChange = (value: string) => {
    setMuxId(value);
    const trimmed = value.trim();
    if (/^\d{1,20}$/.test(trimmed) && BigInt(trimmed) <= MAX_U64) {
      setAddress(encodeMuxedContractAddress(VAULT_ID, trimmed));
    }
  };

  const parts = result
    ? [
        { label: 'Contract', value: formatAddress(result.contractId, 8, 8), note: result.contractId === VAULT_ID ? 'This is the Alcove vault' : 'Not the Alcove vault' },
        { label: 'Account number', value: result.muxId, note: 'Says whose balance the money is for' },
        { label: 'Checksum', value: 'Valid', note: 'A mistyped address would fail here' },
      ]
    : [];

  return (
    <Panel className="p-5 sm:p-6">
      <h2 className="text-base font-semibold">Look inside a W... address</h2>
      <p className="mt-1 text-sm text-[#5C5C58]">
        The account number is part of the address (CAP-0084). This is computed in your browser.
      </p>
      <div className="mt-4 grid gap-4 md:grid-cols-[12rem_1fr]">
        <Field
          label="Account number"
          error={idValid ? null : 'Enter a whole number up to 18446744073709551615.'}
        >
          {(id, describedBy) => (
            <input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={!idValid}
              type="text"
              inputMode="numeric"
              value={muxId}
              onChange={(e) => handleIdChange(e.target.value)}
              className={`${INPUT_CLASS} font-mono`}
            />
          )}
        </Field>
        <Field
          label="Address"
          error={result ? null : 'This is not a valid W... address.'}
        >
          {(id, describedBy) => (
            <input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={!result}
              type="text"
              spellCheck={false}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className={`${INPUT_CLASS} font-mono !text-xs`}
            />
          )}
        </Field>
      </div>
      {parts.length > 0 && (
        <dl className="mt-5 grid gap-3 sm:grid-cols-3">
          {parts.map((p) => (
            <div key={p.label} className="min-w-0 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4">
              <dt className="text-xs text-[#5C5C58]">{p.label}</dt>
              <dd className="mt-1 font-mono text-sm font-semibold break-all">{p.value}</dd>
              <dd className="mt-1 text-xs break-all text-[#6B6B66]">{p.note}</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

const SNIPPETS = {
  Verify: `# From the repository root. Reads Testnet only, needs no keys.
node scripts/verify-testnet.mjs`,
  TypeScript: `import { encodeMuxedContractAddress } from '@stellar/stellar-sdk';

const vault = '${VAULT_ID}';
const address = encodeMuxedContractAddress(vault, '${PROOF_ACCOUNT_ID}');
// ${PROOF_ADDRESS}`,
  'Stellar CLI': `# Deposit 10 XLM (in stroops) to account ${PROOF_ACCOUNT_ID} from your own Testnet key.
# Use your own account number: ${PROOF_ACCOUNT_ID} belongs to somebody else.
stellar contract invoke \\
  --id ${VAULT_ID} \\
  --source my-testnet-key \\
  --network testnet \\
  -- deposit_muxed \\
  --from my-testnet-key \\
  --to ${PROOF_ADDRESS} \\
  --amount 100000000`,
};

type SnippetName = keyof typeof SNIPPETS;

function Snippets() {
  const [tab, setTab] = useState<SnippetName>('Verify');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(SNIPPETS[tab]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Panel className="p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">Check it from your computer</h2>
        <Button size="sm" onClick={() => void handleCopy()}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <div role="group" aria-label="Example" className="mt-3 flex flex-wrap gap-1">
        {(Object.keys(SNIPPETS) as SnippetName[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className={`rounded-md px-2.5 py-1 text-xs cursor-pointer ${
              tab === name
                ? 'bg-[#F2F1EC] font-semibold'
                : 'font-medium text-[#5C5C58] hover:text-[#111111]'
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <pre
        tabIndex={0}
        aria-label={`${tab} example`}
        className="mt-3 overflow-x-auto rounded-lg border border-[#E6E5DF] bg-[#F5F4F0] p-4 font-mono text-xs leading-relaxed"
      >
        <code>{SNIPPETS[tab]}</code>
      </pre>
    </Panel>
  );
}

const TRUST = [
  {
    title: 'The platform, to deliver',
    text: 'It can collect what you approved, once, before the approval ends. The contract does not check delivery and there is no dispute process.',
  },
  {
    title: 'Your own approval',
    text: 'You cannot cancel it early. It ends when the platform collects or cancels, or at the time you set, at most 30 days away.',
  },
  {
    title: 'The page you sign on',
    text: 'A hacked website could ask you to sign something wrong, so check what your wallet shows.',
  },
  {
    title: 'Our service, for ordinary transfers only',
    text: 'It reports which account a transfer was for. A wrong report or a stolen service key could credit a new transfer to the wrong account. Money already in an account is not affected, and deposits made on this site do not use it.',
  },
  {
    title: 'Our admin, for two things',
    text: "It can pause new deposits and replace that service's key. It cannot stop withdrawals.",
  },
  {
    title: "The contract's code",
    text: 'All balances sit in one contract, so a bug could affect everyone. It has tests but no outside security audit. Use test money only.',
  },
];

const SHOWN_AT_FIRST = 5;

export function ProofsView() {
  const [showAll, setShowAll] = useState(false);
  const transactions = showAll ? PROOF_TRANSACTIONS : PROOF_TRANSACTIONS.slice(0, SHOWN_AT_FIRST);

  return (
    <div className="space-y-12 pb-8 sm:space-y-16 sm:pt-4">
      <PageHeader title="Proofs">
        The contract and its recorded transactions, each with a link to a public explorer so you can
        check them without trusting this site.
      </PageHeader>

      <RefusalTest />

      <Panel className="p-5 sm:p-6">
        <h2 className="text-base font-semibold">The contract</h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#5C5C58]">
          One contract holds every balance. It has no function to replace its code, change an owner or
          withdraw for somebody else.
        </p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-[#5C5C58]">Vault on Stellar Testnet</dt>
            <dd className="mt-1.5 flex flex-wrap items-center gap-3">
              <CopyChip value={VAULT_ID} display={formatAddress(VAULT_ID, 6, 6)} />
              <a
                href={explorerContractUrl(VAULT_ID)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open the vault on Stellar Expert"
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Explorer ↗
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#5C5C58]">Fingerprint of its code (WASM hash)</dt>
            <dd className="mt-1.5">
              <CopyChip value={VAULT_WASM_HASH} display={formatAddress(VAULT_WASM_HASH, 8, 8)} />
            </dd>
          </div>
        </dl>
      </Panel>

      <Panel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recorded transactions</h2>
          <Badge>{PROOF_TRANSACTIONS.length} in order</Badge>
        </div>
        <p className="mt-1 text-sm text-[#5C5C58]">
          Sent by our deploy script. We hold the Testnet keys of every wallet in it, including the
          customer&apos;s.
        </p>
        <ol className="mt-2 divide-y divide-[#F0EFEA]">
          {transactions.map((tx, i) => (
            <li
              key={tx.hash}
              className="grid grid-cols-[1.5rem_1fr] gap-x-3 py-3.5 md:grid-cols-[1.5rem_1fr_auto]"
            >
              <span className="text-sm font-semibold tabular-nums text-[#6B6B66]">{i + 1}</span>
              <div className="min-w-0">
                <p className="text-sm font-semibold">{tx.title}</p>
                <p className="mt-0.5 text-sm text-[#5C5C58]">{tx.result}</p>
              </div>
              <p className="col-start-2 mt-1 flex items-center gap-3 text-xs tabular-nums text-[#6B6B66] md:col-start-3 md:mt-0">
                Ledger {tx.ledger.toLocaleString('en-US')}
                <TxLink hash={tx.hash} />
              </p>
            </li>
          ))}
        </ol>
        {!showAll && (
          <Button className="mt-4" onClick={() => setShowAll(true)}>
            Show all {PROOF_TRANSACTIONS.length} transactions
          </Button>
        )}
      </Panel>

      <section aria-labelledby="trust">
        <h2 id="trust" className="font-editorial text-3xl sm:text-4xl">
          What you still have to trust
        </h2>
        <dl className="mt-8 grid gap-x-12 gap-y-8 md:grid-cols-2">
          {TRUST.map((item) => (
            <div key={item.title} className="border-t border-[#DCDCD6] pt-4">
              <dt className="text-[15px] font-semibold">{item.title}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-[#5C5C58]">{item.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <details className="group">
        <summary className="cursor-pointer rounded-lg py-2 text-base font-semibold">
          For developers: look inside an address, and check it from your computer
        </summary>
        <div className="mt-5 space-y-8">
          <AddressInspector />
          <Snippets />
        </div>
      </details>
    </div>
  );
}
