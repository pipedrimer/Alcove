import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { formatAddress, formatUsd, formatXlm } from '../lib/format';
import { parseXlm, stroopsToDecimal } from '../lib/sorobanTestnet';
import { accountValue } from '../store/sandbox';
import { useTreasury } from '../store/treasuryStore';
import type { SandboxAccount, TestnetAccount } from '../types/treasury';
import { HoldList } from './Holds';
import { Button, CopyChip, Drawer, Field, INPUT_CLASS, QrCode, SourceTag } from './ui/Primitives';

type Action = 'deposit' | 'withdraw' | 'hold';

const ACTION_LABELS: Record<Action, string> = {
  deposit: 'Deposit',
  hold: 'Order',
  withdraw: 'Withdraw',
};

const HOLD_LENGTHS = [
  { seconds: 600, label: '10 minutes' },
  { seconds: 3_600, label: '1 hour' },
  { seconds: 86_400, label: '1 day' },
  { seconds: 604_800, label: '7 days' },
];

/** Left in the wallet for the account's minimum balance and network fees. */
const WALLET_RESERVE_STROOPS = 20_000_000n;

function ActionTabs({
  actions,
  action,
  onChange,
}: {
  actions: Action[];
  action: Action;
  onChange: (a: Action) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Action"
      className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-[#F3F2EE] p-1"
    >
      {actions.map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={action === a}
          onClick={() => onChange(a)}
          className={`rounded-md py-1.5 text-sm cursor-pointer ${
            action === a ? 'bg-white font-semibold shadow-xs' : 'font-medium text-[#5C5C58]'
          }`}
        >
          {ACTION_LABELS[a]}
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
  children,
}: {
  unit: string;
  presets: string[];
  max: string | null;
  validate: (raw: string) => string | null;
  submitLabel: string;
  busy: boolean;
  onSubmit: (raw: string) => Promise<boolean> | boolean;
  children?: ReactNode;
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
      {children}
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
    liveClaim,
    liveDeposit,
    liveWithdraw,
    livePlaceHold,
    refreshLive,
  } = useTreasury();
  const [action, setAction] = useState<Action>('deposit');
  const [holdSeconds, setHoldSeconds] = useState(HOLD_LENGTHS[1].seconds);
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
            ? 'Nobody yet'
            : isOwner
              ? 'Your wallet'
              : formatAddress(state.owner, 5, 5)}
        </dd>
      </div>
      {state.holds.length > 0 && (
        <>
          <div>
            <dt className="text-xs text-[#5C5C58]">On hold for orders</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums">
              {formatXlm(Number(state.valueStroops - state.availableStroops) / 1e7)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#5C5C58]">Free to withdraw</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums">
              {formatXlm(Number(state.availableStroops) / 1e7)}
            </dd>
          </div>
        </>
      )}
    </dl>
  );

  if (!wallet.connected) {
    return (
      <div className="space-y-4">
        {ownership}
        <p className="text-sm text-[#5C5C58]">
          {state.owner === null
            ? 'Connect a Testnet wallet to claim this address. A free one takes a few seconds.'
            : 'Connect a Testnet wallet to deposit or withdraw. A free one takes a few seconds.'}
        </p>
        <Button variant="primary" size="lg" onClick={() => setWalletModalOpen(true)}>
          Connect wallet
        </Button>
      </div>
    );
  }

  const paysOther = state.owner !== null && !isOwner;
  const actions: Action[] = isOwner ? ['deposit', 'hold', 'withdraw'] : ['deposit', 'withdraw'];
  const current: Action = paysOther || !actions.includes(action) ? 'deposit' : action;

  const spendable =
    wallet.xlmBalance === null
      ? null
      : BigInt(Math.floor(wallet.xlmBalance * 1e7)) - WALLET_RESERVE_STROOPS;

  const validate = (raw: string): string | null => {
    const stroops = parseXlm(raw);
    if (stroops === null) return 'Enter an amount above 0 with up to 7 decimals.';
    if (current !== 'deposit' && stroops > state.availableStroops) {
      return `${stroopsToDecimal(state.availableStroops)} XLM of this balance is free.`;
    }
    if (current === 'deposit' && spendable !== null && stroops > spendable) {
      return 'Your wallet does not have enough XLM. About 2 XLM must stay in it.';
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {ownership}
      {state.owner === null && (
        <div className="space-y-3 rounded-xl border border-[#DCDCD6] p-4">
          <p className="text-sm font-semibold">Claim this address before you share it</p>
          <p className="text-sm leading-relaxed text-[#5C5C58]">
            Once your wallet is the owner, anyone can pay in but only you can withdraw. Without a
            claim, the first wallet that pays becomes the owner instead.
          </p>
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={liveTxPending !== null}
            onClick={() => void liveClaim(account)}
          >
            {liveTxPending === 'claim' ? 'Waiting for Stellar Testnet…' : 'Claim this address'}
          </Button>
        </div>
      )}
      {paysOther ? (
        <p className="text-sm leading-relaxed text-[#5C5C58]">
          Another wallet owns this account. You can pay into it, but only the owner can withdraw, so
          you will not get the money back.
        </p>
      ) : (
        <ActionTabs actions={actions} action={current} onChange={setAction} />
      )}
      {current === 'hold' && (
        <p className="text-sm leading-relaxed text-[#5C5C58]">
          Place an order at a demo shop. You approve the most it can collect for this order. It
          cannot touch the rest of your balance.
        </p>
      )}
      {current !== 'deposit' && state.availableStroops === 0n ? (
        <p className="text-sm text-[#5C5C58]">
          {state.valueStroops > 0n
            ? 'Everything here is on hold for orders.'
            : current === 'hold'
              ? 'Deposit first, then place an order.'
              : 'There is nothing to withdraw yet.'}
        </p>
      ) : (
        <AmountForm
          key={current}
          unit="XLM"
          presets={current === 'deposit' ? ['5', '10', '25'] : []}
          max={current === 'withdraw' ? stroopsToDecimal(state.availableStroops) : null}
          validate={validate}
          busy={liveTxPending !== null}
          submitLabel={
            liveTxPending
              ? 'Waiting for Stellar Testnet…'
              : current === 'deposit'
                ? paysOther
                  ? 'Pay this account'
                  : 'Deposit'
                : current === 'hold'
                  ? 'Approve this order'
                  : 'Withdraw to my wallet'
          }
          onSubmit={(raw) => {
            const stroops = parseXlm(raw);
            if (stroops === null) return false;
            if (current === 'deposit') return liveDeposit(account, stroops);
            if (current === 'hold') return livePlaceHold(account, stroops, holdSeconds);
            return liveWithdraw(account, stroops);
          }}
        >
          {current === 'hold' && (
            <Field label="The approval ends after">
              {(id) => (
                <select
                  id={id}
                  value={holdSeconds}
                  onChange={(e) => setHoldSeconds(Number(e.target.value))}
                  className={INPUT_CLASS}
                >
                  {HOLD_LENGTHS.map((h) => (
                    <option key={h.seconds} value={h.seconds}>
                      {h.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </AmountForm>
      )}
      {current === 'hold' && (
        <p className="text-xs leading-relaxed text-[#6B6B66]">
          You cannot cancel an approval yourself. It ends when the shop collects or cancels, or when
          the time runs out. The contract does not check that anything was delivered.
        </p>
      )}
      <p className="text-xs leading-relaxed text-[#6B6B66]">
        This sends a real Testnet transaction. The XLM has no money value.
      </p>
      {isOwner && (
        <HoldList account={account} holds={state.holds} valueStroops={state.valueStroops} />
      )}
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
      <ActionTabs actions={['deposit', 'withdraw']} action={action} onChange={setAction} />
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
  const { networkMode, testnetAccounts, liveAccounts, sandbox } = useTreasury();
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
              {liveAccounts[account.muxId]?.owner ? (
                <p className="mt-4 text-xs leading-relaxed text-[#5C5C58]">
                  Any Testnet wallet that accepts W... addresses can also send XLM here directly. The
                  team&apos;s service checks for such transfers every 5 minutes and credits them.
                  Send at least 0.01 XLM.
                </p>
              ) : (
                <p className="mt-4 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs leading-relaxed text-[#92400E]">
                  Nobody owns this address yet. Do not pay it from an exchange: the exchange&apos;s
                  wallet would become the owner of the money.
                </p>
              )}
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
