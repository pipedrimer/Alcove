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
import {
  DEMO_W_ADDRESS,
  explorerContractUrl,
  ORACLE_GUARD_ID,
  PROOF_TRANSACTIONS,
  VAULT_ID,
  YIELD_ADAPTER_ID,
} from '../lib/deployment';
import { formatAddress } from '../lib/format';
import {
  encodeMuxedContractAddress,
  EXTERNAL_CONTRACT_IDS as EXTERNAL,
  inspectMuxedContractAddress,
  MAX_U64,
} from '../lib/muxedAddress';

interface ContractEntry {
  name: string;
  role: string;
  address: string;
}

const OWN_CONTRACTS: ContractEntry[] = [
  { name: 'OmnibusVault', role: 'Holds deposits and counts shares per account', address: VAULT_ID },
  { name: 'OracleGuard', role: 'Compares two prices and stops sweeps', address: ORACLE_GUARD_ID },
  { name: 'YieldAdapter', role: 'Lends to Blend and collects the interest', address: YIELD_ADAPTER_ID },
];

const EXTERNAL_GROUPS: { title: string; note: string; items: ContractEntry[] }[] = [
  {
    title: 'Used by the live vault',
    note: 'Money moves through the first two. The keeper reads the Reflector price.',
    items: [
      { name: 'Blend Testnet pool', role: 'Lending pool that pays the interest', address: EXTERNAL.blendTestnetPool },
      { name: 'Testnet XLM', role: 'Token the vault holds', address: EXTERNAL.xlmAsset },
      { name: 'Reflector prices', role: 'Source of feed 1', address: EXTERNAL.reflectorExternalOracle },
    ],
  },
  {
    title: 'Planned, not used yet',
    note: 'Contracts by other teams that a USDC version would connect to.',
    items: [
      { name: 'Circle CctpForwarder', role: 'Mints bridged USDC and forwards it', address: EXTERNAL.cctpForwarder },
      { name: 'Testnet USDC', role: "Circle's USDC on Stellar Testnet", address: EXTERNAL.usdcAsset },
      { name: 'Reflector Stellar DEX prices', role: 'Second on-chain price source', address: EXTERNAL.reflectorDexOracle },
    ],
  },
];

function ContractList({ items }: { items: ContractEntry[] }) {
  return (
    <ul className="divide-y divide-[#F0EFEA]">
      {items.map((c) => (
        <li key={c.address} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold">{c.name}</p>
            <p className="text-xs text-[#6B6B66]">{c.role}</p>
          </div>
          <div className="flex items-center gap-3">
            <CopyChip value={c.address} display={formatAddress(c.address, 6, 6)} />
            <a
              href={explorerContractUrl(c.address)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open ${c.name} on Stellar Expert`}
              className="text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              Explorer ↗
            </a>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AddressInspector() {
  const [address, setAddress] = useState(DEMO_W_ADDRESS);
  const [muxId, setMuxId] = useState('1001');
  const result = useMemo(() => inspectMuxedContractAddress(address.trim()), [address]);

  const idValid = /^\d{1,20}$/.test(muxId.trim()) && BigInt(muxId.trim()) <= MAX_U64;
  const handleIdChange = (value: string) => {
    setMuxId(value);
    const trimmed = value.trim();
    if (/^\d{1,20}$/.test(trimmed) && BigInt(trimmed) <= MAX_U64) {
      setAddress(encodeMuxedContractAddress(VAULT_ID, trimmed));
    }
  };

  const parts = result.valid
    ? [
        { label: 'Type', value: result.versionByteHex, note: 'First letter W: a contract plus a number' },
        {
          label: 'Contract',
          value: formatAddress(result.contractId, 8, 8),
          note: result.contractId === VAULT_ID ? 'This is the Alcove vault' : 'Not the Alcove vault',
        },
        { label: 'Account number', value: result.muxIdDecimal, note: result.muxIdHex },
        { label: 'Checksum', value: result.crc16Hex, note: 'Matches, so there is no typing error' },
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
          error={result.valid ? null : 'This is not a valid W... address.'}
        >
          {(id, describedBy) => (
            <input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={!result.valid}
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
        <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
const address = encodeMuxedContractAddress(vault, '1001');
// ${DEMO_W_ADDRESS}`,
  'Stellar CLI': `# Deposit 10 XLM (in stroops) to account 1001 from your own Testnet key.
# Use your own account number: 1001 already has an owner.
stellar contract invoke \\
  --id ${VAULT_ID} \\
  --source my-testnet-key \\
  --network testnet \\
  -- deposit_muxed \\
  --from my-testnet-key \\
  --to ${DEMO_W_ADDRESS} \\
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

export function ProtocolInspectorView() {
  return (
    <div className="space-y-8">
      <PageHeader title="Proofs" mode="testnet">
        The contracts and recorded transactions, each with a link to a public explorer so you can
        check them without trusting this site.
      </PageHeader>

      <Panel className="p-5 sm:p-6">
        <h2 className="text-base font-semibold">Alcove contracts</h2>
        <div className="mt-1">
          <ContractList items={OWN_CONTRACTS} />
        </div>
      </Panel>

      <Panel className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Recorded transactions</h2>
          <Badge>{PROOF_TRANSACTIONS.length} in order</Badge>
        </div>
        <p className="mt-1 text-sm text-[#5C5C58]">
          Sent by the deploy script with the team&apos;s Testnet keys.
        </p>
        <ol className="mt-2 divide-y divide-[#F0EFEA]">
          {PROOF_TRANSACTIONS.map((tx, i) => (
            <li key={tx.hash} className="grid grid-cols-[1.5rem_1fr] gap-x-3 py-3.5 md:grid-cols-[1.5rem_1fr_auto]">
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
      </Panel>

      <Panel className="p-5 sm:p-6">
        <h2 className="text-base font-semibold">What you still have to trust</h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#5C5C58]">
          <li>
            Only the owner of an account can withdraw from it. The one exception is an amount the
            owner approved for an order: the platform they named can collect up to that amount, once,
            before the approval ends.
          </li>
          <li>
            The contract does not check delivery. A platform could collect an approved amount and not
            deliver, and there is no dispute process.
          </li>
          <li>
            An owner cannot cancel an approval early. It ends when the platform collects or cancels
            it, or at the time the owner set, which is at most 30 days away.
          </li>
          <li>
            A hacked website could still ask a customer to sign something wrong. Check what your
            wallet shows before you sign.
          </li>
          <li>
            The contract gives our team no way to take the money, change an owner or replace the
            other two contracts.
          </li>
          <li>The admin can pause deposits, sweeps and harvests, but not withdrawals.</li>
          <li>
            The team&apos;s service reports which account an ordinary transfer was for. The vault
            never credits more than it received, but it cannot check the report itself, so a wrong
            report could credit the wrong account. Each report is public, with the original transaction hash.
          </li>
          <li>The team&apos;s keeper writes the two prices that the safety check compares.</li>
          <li>
            Money lent to Blend carries the risk of that pool. If the pool is short of cash,
            withdrawals beyond the liquid part have to wait.
          </li>
          <li>The contracts have not had an outside security audit. Use Testnet only.</li>
        </ul>
      </Panel>

      <AddressInspector />
      <Snippets />

      <Panel className="p-5 sm:p-6">
        <h2 className="text-base font-semibold">Contracts by other teams</h2>
        <div className="mt-4 grid gap-8 lg:grid-cols-2">
          {EXTERNAL_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="text-sm font-semibold">{group.title}</h3>
              <p className="mt-0.5 text-xs text-[#6B6B66]">{group.note}</p>
              <ContractList items={group.items} />
            </section>
          ))}
        </div>
      </Panel>
    </div>
  );
}
