import { useState } from 'react';
import { formatAddress, formatXlm } from '../lib/format';
import { stroopsToDecimal, tryTheft, type LiveHold, type TheftAttempt } from '../lib/sorobanTestnet';
import { demoShopAddress } from '../lib/wallet';
import { useTreasury } from '../store/treasuryStore';
import type { TestnetAccount } from '../types/treasury';
import { Button } from './ui/Primitives';

const xlm = (stroops: bigint) => formatXlm(Number(stroops) / 1e7);

export function timeLeft(expiresAt: number): string {
  const minutes = Math.ceil((expiresAt - Date.now() / 1000) / 60);
  if (minutes <= 0) return 'expired';
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h left` : `${Math.round(hours / 24)} days left`;
}

function HoldCard({
  account,
  hold,
  valueStroops,
}: {
  account: TestnetAccount;
  hold: LiveHold;
  valueStroops: bigint;
}) {
  const { liveTxPending, liveCollectHold, liveReleaseHold } = useTreasury();
  const [attempts, setAttempts] = useState<TheftAttempt[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDemoShop = hold.platform === demoShopAddress();
  const busy = liveTxPending !== null;
  const half = hold.stroops / 2n;

  const runTheft = async () => {
    setTesting(true);
    setError(null);
    try {
      setAttempts(await tryTheft(hold.platform, account.muxId, hold, valueStroops));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The test did not finish. Try again.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <li className="rounded-xl border border-[#DCDCD6] p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-semibold">Order {hold.orderId}</p>
        <p className="text-sm font-semibold tabular-nums">up to {xlm(hold.stroops)}</p>
      </div>
      <p className="mt-0.5 text-xs text-[#6B6B66]">
        {isDemoShop ? 'Demo shop' : formatAddress(hold.platform, 5, 5)}, {timeLeft(hold.expiresAt)}
      </p>

      {isDemoShop && (
        <div className="mt-4 border-t border-[#F0EFEA] pt-4">
          <p className="text-xs font-medium text-[#5C5C58]">Now play the shop</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void liveCollectHold(account, hold, hold.stroops)}
            >
              Collect {stroopsToDecimal(hold.stroops)}
            </Button>
            {half > 0n && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() => void liveCollectHold(account, hold, half)}
              >
                Collect only {stroopsToDecimal(half)}
              </Button>
            )}
            <Button size="sm" disabled={busy} onClick={() => void liveReleaseHold(account, hold)}>
              Cancel order
            </Button>
          </div>

          <Button
            size="sm"
            className="mt-3 w-full !border-[#FECACA] !text-[#B91C1C]"
            disabled={testing}
            onClick={() => void runTheft()}
          >
            {testing ? 'Asking the contract…' : 'What if the shop is hacked?'}
          </Button>
          <div aria-live="polite">
            {error && <p className="mt-2 text-xs text-[#B91C1C]">{error}</p>}
            {attempts && (
              <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-[#5C5C58]">
                <p>A thief with the shop&apos;s key asked the live contract to:</p>
                <ul className="space-y-1.5">
                  {attempts.map((a) => (
                    <li key={a.what} className="flex justify-between gap-3">
                      <span className="text-[#111111]">{a.what}</span>
                      <span
                        className={`shrink-0 font-semibold ${a.refused ? 'text-[#065F46]' : 'text-[#B91C1C]'}`}
                      >
                        {a.refused ? `Refused (error ${a.code})` : 'Allowed'}
                      </span>
                    </li>
                  ))}
                </ul>
                <p>
                  The most a thief could take is the {xlm(hold.stroops)} you approved for this order.
                  This was a test call, so nothing was sent.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function HoldList({
  account,
  holds,
  valueStroops,
}: {
  account: TestnetAccount;
  holds: LiveHold[];
  valueStroops: bigint;
}) {
  if (holds.length === 0) return null;
  return (
    <section>
      <h3 className="text-sm font-semibold">On hold for orders</h3>
      <ul className="mt-3 space-y-3">
        {holds.map((hold) => (
          <HoldCard
            key={`${hold.platform}-${hold.orderId}`}
            account={account}
            hold={hold}
            valueStroops={valueStroops}
          />
        ))}
      </ul>
    </section>
  );
}
