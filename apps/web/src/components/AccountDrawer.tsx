import { useEffect, useState, type FormEvent } from 'react';
import { formatAddress, formatUsd, formatXlm } from '../lib/format';
import { parseXlm, stroopsToDecimal } from '../lib/sorobanTestnet';
import { accountValue } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { SandboxAccount, TestnetAccount } from '../types/treasury';
import { Button, CopyChip, Drawer, Field, INPUT_CLASS, QrCode, SourceTag } from './ui/Primitives';

type Action = 'deposit' | 'withdraw';

/** Left in the wallet for the account's minimum balance and network fees. */
const WALLET_RESERVE_STROOPS = 20_000_000n;

function ActionTabs({ action, onChange }: { action: Action; onChange: (a: Action) => void }) {
  return (
    <div role="group" aria-label="Action" className="grid grid-cols-2 gap-1 rounded-lg bg-[#F3F2EE] p-1">
      {(['deposit', 'withdraw'] as const).map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={action === a}
          onClick={() => onChange(a)}
          className={`rounded-md py-1.5 text-sm cursor-pointer ${
            action === a ? 'bg-white font-semibold shadow-xs' : 'font-medium text-[#5C5C58]'
          }`}
        >
          {a === 'deposit' ? 'Deposit' : 'Withdraw'}
        </button>
      ))}
    </div>
  );
}

function AmountForm({
  unit,
  presets,
  max,
  validate,
  submitLabel,
  busy,
  onSubmit,
}: {
  unit: string;
  presets: string[];
  max: string | null;
  validate: (raw: string) => string | null;
  submitLabel: string;
  busy: boolean;
  onSubmit: (raw: string) => Promise<boolean> | boolean;
}) {
  const [raw, setRaw] = useState('');
  const error = raw === '' ? null : validate(raw);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (raw === '' || error || busy) return;
    if (await onSubmit(raw)) setRaw('');
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
      <Field label={`Amount in ${unit}`} error={error}>
        {(id, describedBy) => (
          <input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={Boolean(error)}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            className={`${INPUT_CLASS} tabular-nums`}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Button key={p} size="sm" onClick={() => setRaw(p)}>
            {Number(p).toLocaleString('en-US')} {unit}
          </Button>
        ))}
        {max !== null && (
          <Button size="sm" onClick={() => setRaw(max)}>
            All
          </Button>
        )}
      </div>
      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="w-full"
        disabled={raw === '' || Boolean(error) || busy}
      >
        {submitLabel}
      </Button>
    </form>
  );
}

function TestnetActions({ account }: { account: TestnetAccount }) {
  const {
    wallet,
    setWalletModalOpen,
    liveAccounts,
    liveTxPending,
    liveDeposit,
    liveWithdraw,
    refreshLive,
  } = useTreasury();
  const [action, setAction] = useState<Action>('deposit');
  const state = liveAccounts[account.muxId];

  if (state === undefined) return <p className="text-sm text-[#5C5C58]">Reading the account…</p>;
  if (state === null) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-[#5C5C58]">This account could not be read from Stellar Testnet.</p>
        <Button onClick={() => void refreshLive()}>Try again</Button>
      </div>
    );
  }

  const isOwner = state.owner !== null && state.owner === wallet.publicKey;
  const ownership = (
    <dl className="grid grid-cols-2 gap-4 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4">
      <div>
        <dt className="text-xs text-[#5C5C58]">Balance</dt>
        <dd className="mt-1 text-lg font-semibold tabular-nums break-words">
          {formatXlm(Number(state.valueStroops) / 1e7)}
        </dd>
      </div>
      <div>
        <dt className="text-xs text-[#5C5C58]">Owner</dt>
        <dd className="mt-1 text-sm">
          {state.owner === null
            ? 'None yet. The first depositor becomes the owner.'
            : isOwner
              ? 'Your wallet'
              : formatAddress(state.owner, 5, 5)}
        </dd>
      </div>
    </dl>
  );

  if (!wallet.connected) {
    return (
      <div className="space-y-4">
        {ownership}
        <p className="text-sm text-[#5C5C58]">
          Connect a Testnet wallet to deposit or withdraw. A free one takes a few seconds.
        </p>
        <Button variant="primary" size="lg" onClick={() => setWalletModalOpen(true)}>
          Connect wallet
        </Button>
      </div>
    );
  }

  if (state.owner !== null && !isOwner) {
    return (
      <div className="space-y-4">
        {ownership}
        <p className="text-sm leading-relaxed text-[#5C5C58]">
          Another wallet owns this account, so only that wallet can withdraw from it. Create your own
          address to try a deposit.
        </p>
      </div>
    );
  }

  const spendable =
    wallet.xlmBalance === null
      ? null
      : BigInt(Math.floor(wallet.xlmBalance * 1e7)) - WALLET_RESERVE_STROOPS;

  const validate = (raw: string): string | null => {
    const stroops = parseXlm(raw);
    if (stroops === null) return 'Enter an amount above 0 with up to 7 decimals.';
    if (action === 'withdraw' && stroops > state.valueStroops) {
      return `The account holds ${stroopsToDecimal(state.valueStroops)} XLM.`;
    }
    if (action === 'deposit' && spendable !== null && stroops > spendable) {
      return 'Your wallet does not have enough XLM. About 2 XLM must stay in it.';
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {ownership}
      <ActionTabs action={action} onChange={setAction} />
      {action === 'withdraw' && state.valueStroops === 0n ? (
        <p className="text-sm text-[#5C5C58]">There is nothing to withdraw yet.</p>
      ) : (
        <AmountForm
          key={action}
          unit="XLM"
          presets={action === 'deposit' ? ['5', '10', '25'] : []}
          max={action === 'withdraw' ? stroopsToDecimal(state.valueStroops) : null}
          validate={validate}
          busy={liveTxPending !== null}
          submitLabel={
            liveTxPending
              ? 'Waiting for Stellar Testnet…'
              : action === 'deposit'
                ? 'Deposit'
                : 'Withdraw to my wallet'
          }
          onSubmit={(raw) => {
            const stroops = parseXlm(raw);
            if (stroops === null) return false;
            return action === 'deposit'
              ? liveDeposit(account, stroops)
              : liveWithdraw(account, stroops);
          }}
        />
      )}
      <p className="text-xs leading-relaxed text-[#6B6B66]">
        This sends a real Testnet transaction. The XLM has no money value.
      </p>
    </div>
  );
}

function SandboxActions({ account }: { account: SandboxAccount }) {
  const { sandbox, simDeposit, simWithdraw } = useTreasury();
  const [action, setAction] = useState<Action>('deposit');
  const value = accountValue(sandbox, account);
  const maxUsd = (Math.floor(value * 100) / 100).toFixed(2);

  const validate = (raw: string): string | null => {
    if (!/^\d+(\.\d{1,2})?$/.test(raw.trim()) || Number(raw) <= 0) {
      return 'Enter an amount above 0 with up to 2 decimals.';
    }
    if (action === 'withdraw' && Number(raw) > Number(maxUsd)) {
      return `The account holds ${formatUsd(Number(maxUsd))}.`;
    }
    if (Number(raw) > 1e9) return 'Enter a smaller amount.';
    return null;
  };

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-4 rounded-xl border border-[#E6E5DF] bg-[#F7F6F3] p-4">
        <div>
          <dt className="text-xs text-[#5C5C58]">Balance</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{formatUsd(value)}</dd>
        </div>
        <div>
          <dt className="text-xs text-[#5C5C58]">Yield so far</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">
            {formatUsd(Math.max(0, value - account.netDeposits))}
          </dd>
        </div>
      </dl>
      <ActionTabs action={action} onChange={setAction} />
      <AmountForm
        key={action}
        unit="USD"
        presets={action === 'deposit' ? ['1000', '5000', '25000'] : []}
        max={action === 'withdraw' && value >= 0.01 ? maxUsd : null}
        validate={validate}
        busy={false}
        submitLabel={action === 'deposit' ? 'Simulate deposit' : 'Simulate withdrawal'}
        onSubmit={(raw) => {
          (action === 'deposit' ? simDeposit : simWithdraw)(account.muxId, Number(raw));
          return true;
        }}
      />
    </div>
  );
}

export function AccountDrawer({ muxId, onClose }: { muxId: string | null; onClose: () => void }) {
  const { networkMode, testnetAccounts, sandbox } = useTreasury();
  const testnet =
    networkMode === 'testnet' ? testnetAccounts.find((a) => a.muxId === muxId) : undefined;
  const simulated =
    networkMode === 'sandbox' ? sandbox.accounts.find((a) => a.muxId === muxId) : undefined;
  const account = testnet ?? simulated;

  useEffect(() => {
    if (muxId && !account) onClose();
  }, [account, muxId, onClose]);

  if (!account) return null;

  return (
    <Drawer
      open
      onClose={onClose}
      title={account.label}
      subtitle={`Account #${account.muxId}`}
    >
      <div className="space-y-6">
        <SourceTag mode={networkMode} />
        {testnet && <TestnetActions key={testnet.muxId} account={testnet} />}
        {simulated && <SandboxActions key={simulated.muxId} account={simulated} />}

        <section className="border-t border-[#E6E5DF] pt-6">
          <h3 className="text-sm font-semibold">Deposit address</h3>
          {testnet ? (
            <>
              <div className="mt-3 flex flex-col gap-4 sm:flex-row">
                <QrCode value={account.wAddress} size={168} />
                <div className="min-w-0 space-y-3">
                  <p className="font-mono text-xs leading-relaxed break-all">{account.wAddress}</p>
                  <CopyChip value={account.wAddress} display="Copy address" />
                </div>
              </div>
              <p className="mt-4 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs leading-relaxed text-[#92400E]">
                Use the deposit form above. A plain transfer from another wallet to this address
                reaches the vault, but it is credited to the account only after the vault admin
                confirms it.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm leading-relaxed text-[#5C5C58]">
              The simulation takes no deposits from outside, so it shows no address to pay. Switch to
              Live Testnet to create a real one.
            </p>
          )}
        </section>
      </div>
    </Drawer>
  );
}
