import { useState } from 'react';
import { Badge, Button, CopyChip, PageHeader, Panel, TxLink } from '../components/ui/Primitives';
import { AttemptList } from '../components/Holds';
import {
  explorerContractUrl,
  PROOF_ACCOUNT_ID,
  PROOF_TRANSACTIONS,
  VAULT_ID,
  VAULT_WASM_HASH,
} from '../lib/deployment';
import { formatAddress } from '../lib/format';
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
    </div>
  );
}
