import {
  Account,
  Address,
  Contract,
  StrKey,
  TransactionBuilder,
  encodeMuxedContractAddress,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

/**
 * Alcove kit: everything a platform needs to accept orders from Alcove balances.
 *
 * In the customer's browser: `register`, `deposit`, `approve`, `withdraw`.
 * On the platform's server:  `checkHold`, `collect`, `release`, `findCollection`.
 *
 * Amounts are whole units of the vault's token (`bigint`, 1 XLM = 10,000,000). Use `toUnits` and
 * `fromUnits` to convert. Account and order numbers can be a `bigint`, a `number` or a string.
 */

/** @typedef {bigint | number | string} Id */

/**
 * Whoever signs a call. A browser wallet and a server key both fit.
 * @typedef {object} Signer
 * @property {string} address The `G...` address that signs and pays the network fee.
 * @property {(transactionXdr: string, networkPassphrase: string) => Promise<string> | string} sign
 *   Returns the signed transaction as XDR.
 */

/**
 * @typedef {object} Hold An amount the customer approved for one order at one platform.
 * @property {string} platform The only address that can collect it.
 * @property {string} orderId
 * @property {bigint} amount The most the platform can collect.
 * @property {number} expiresAt Unix seconds. After this the money is free again.
 */

/**
 * @typedef {object} AlcoveAccount
 * @property {string | null} owner The only wallet that can withdraw or approve.
 * @property {bigint} balance Everything in the account, approved amounts included.
 * @property {bigint} available What the owner can withdraw or approve now.
 * @property {Hold[]} holds
 */

/** @typedef {{ hash: string, ledger: number }} Receipt A transaction that the network confirmed. */

/** @typedef {{ covered: true, hold: Hold }} Covered */
/** @typedef {{ covered: false, hold: Hold | null, reason: 'not-found' | 'too-small' | 'ends-too-soon' }} NotCovered */

/** @typedef {{ hash: string, ledger: number, collected: bigint, returned: bigint }} Collection */

/** The longest a hold can last, in seconds. The contract enforces it. */
export const MAX_HOLD_SECONDS = 30 * 86_400;

const MAX_U64 = (1n << 64n) - 1n;
/** Reads need a source address, but it does not have to exist. */
const READ_SOURCE = StrKey.encodeEd25519PublicKey(new Uint8Array(32));
/** Covers a call that costs slightly more when it runs than in its simulation. */
const RESOURCE_MARGIN = { cpuInstructions: 2_000_000 };
/** How far back `findCollection` looks: about 11 hours. */
const LOOKBACK_LEDGERS = 8_000;

/** @type {Record<number, string>} */
const CONTRACT_ERRORS = {
  3: 'This wallet is not the owner of that account.',
  5: 'The amount is zero, or more than the customer approved.',
  6: 'This is not an account of this vault.',
  7: 'New deposits are paused. Withdrawals still work.',
  9: 'The amount is more than the account has available.',
  14: 'This account already has an owner.',
  17: 'Part of the balance is approved for an order. The rest can be withdrawn.',
  18: 'No open approval for this order. It was collected, cancelled or it ended.',
  19: 'This approval is not valid. Check when it ends, and that the order number is new.',
  20: 'An account can have up to 10 open approvals.',
};

export class AlcoveError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: number, unconfirmed?: string, cause?: unknown }} [details]
   */
  constructor(message, { code, unconfirmed, cause } = {}) {
    super(message, { cause });
    this.name = 'AlcoveError';
    /** The contract's error number, if the contract refused the call. */
    this.code = code;
    /** Hash of a transaction that was sent but not confirmed in time. It may still succeed. */
    this.unconfirmed = unconfirmed;
  }
}

/** @param {unknown} err */
function toAlcoveError(err) {
  if (err instanceof AlcoveError) return err;
  const text = err instanceof Error ? err.message : String(err);
  const match = /Error\(Contract, #(\d+)\)/.exec(text);
  if (!match) return new AlcoveError(text.split('\n')[0].slice(0, 200), { cause: err });
  const code = Number(match[1]);
  return new AlcoveError(CONTRACT_ERRORS[code] ?? `The contract refused this (error ${code}).`, {
    code,
    cause: err,
  });
}

/* ── Amounts and numbers ──────────────────────────────────────────────────── */

/**
 * Turns a decimal amount such as "12.5" into whole units. Exact, and throws on anything that is
 * not a plain amount with at most 7 decimals.
 * @param {string} decimal
 */
export function toUnits(decimal) {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(decimal.trim());
  if (!match) throw new AlcoveError(`"${decimal}" is not an amount.`);
  return BigInt(match[1]) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0'));
}

/**
 * Turns whole units into a decimal that `toUnits` reads back without loss.
 * @param {bigint} units
 */
export function fromUnits(units) {
  const sign = units < 0n ? '-' : '';
  const digits = (units < 0n ? -units : units).toString().padStart(8, '0');
  const fraction = digits.slice(-7).replace(/0+$/, '');
  return `${sign}${digits.slice(0, -7)}${fraction && `.${fraction}`}`;
}

/** A random account number, so that two customers do not get the same one. */
export function newAccountNumber() {
  const [number] = crypto.getRandomValues(new BigUint64Array(1));
  return number === 0n ? '1' : number.toString();
}

/**
 * An order number that is the fingerprint (SHA-256, first 8 bytes) of the order itself. Approving
 * the number then approves exactly this order. Put a random secret in the text and only someone
 * who knows it can show that an order number, which is public on-chain, is theirs.
 * @param {string} orderText
 */
export async function orderIdFor(orderText) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(orderText));
  return new DataView(hash).getBigUint64(0).toString();
}

/** @param {Id} id */
function u64(id) {
  const value = BigInt(id);
  if (value < 0n || value > MAX_U64) throw new AlcoveError(`${id} is not a valid number.`);
  return nativeToScVal(value, { type: 'u64' });
}

/** @param {bigint} units */
const i128 = (units) => nativeToScVal(units, { type: 'i128' });
/** @param {string} address */
const addr = (address) => Address.fromString(address).toScVal();
/** @param {number} ms */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ── Signers ──────────────────────────────────────────────────────────────── */

/**
 * A signer for a key you hold, such as the platform's server key.
 * @param {import('@stellar/stellar-sdk').Keypair} keypair
 * @returns {Signer}
 */
export function keypairSigner(keypair) {
  return {
    address: keypair.publicKey(),
    sign(transactionXdr, networkPassphrase) {
      const tx = TransactionBuilder.fromXDR(transactionXdr, networkPassphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
}

/* ── Client ───────────────────────────────────────────────────────────────── */

/**
 * Connects to one Alcove vault.
 * @param {{ vaultId: string, rpcUrl: string, networkPassphrase: string }} config
 */
export function createAlcove({ vaultId, rpcUrl, networkPassphrase }) {
  const server = new rpc.Server(rpcUrl);
  const vault = new Contract(vaultId);

  /**
   * @param {Account} source
   * @param {string} method
   * @param {xdr.ScVal[]} args
   */
  const build = (source, method, args) =>
    new TransactionBuilder(source, { fee: '100000', networkPassphrase })
      .addOperation(vault.call(method, ...args))
      .setTimeout(60)
      .build();

  /**
   * A simulation: no signature and no fee. Public servers sometimes refuse a request, so it tries
   * three times.
   * @param {string} method
   * @param {xdr.ScVal[]} args
   */
  async function read(method, ...args) {
    const tx = build(new Account(READ_SOURCE, '0'), method, args);
    for (let attempt = 1; ; attempt++) {
      try {
        const sim = await server.simulateTransaction(tx);
        if (rpc.Api.isSimulationSuccess(sim) && sim.result?.retval) {
          return scValToNative(sim.result.retval);
        }
        throw new Error(`Could not read ${method}() from the vault.`);
      } catch (err) {
        if (attempt === 3) throw toAlcoveError(err);
        await sleep(attempt * 1_000);
      }
    }
  }

  /**
   * Signs and sends one call, then waits until the network confirms it.
   * @param {Signer} signer
   * @param {string} method
   * @param {xdr.ScVal[]} args
   * @returns {Promise<Receipt>}
   */
  async function send(signer, method, ...args) {
    try {
      for (let attempt = 1; ; attempt++) {
        const built = build(await server.getAccount(signer.address), method, args);
        const sim = await server.simulateTransaction(built, RESOURCE_MARGIN, undefined, true);
        if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
        const unsigned = rpc.assembleTransaction(built, sim).build();
        const signed = TransactionBuilder.fromXDR(
          await signer.sign(unsigned.toXDR(), networkPassphrase),
          networkPassphrase
        );
        const sent = await server.sendTransaction(signed);
        if (sent.status === 'PENDING' || sent.status === 'DUPLICATE') return await confirm(sent.hash);
        // The network did not take it, so sending again is safe. This happens when one key signs
        // two orders at the same moment: both use the same sequence number.
        if (attempt === 4) throw new AlcoveError('The network did not accept the transaction.');
        await sleep(5_000);
      }
    } catch (err) {
      throw toAlcoveError(err);
    }
  }

  /** @param {string} hash */
  async function confirm(hash) {
    const result = await server
      .pollTransaction(hash, { attempts: 30, sleepStrategy: () => 1_000 })
      .catch(() => null);
    if (result?.status === 'SUCCESS') return { hash, ledger: result.ledger };
    if (result?.status === 'FAILED') throw new AlcoveError(`Transaction ${hash} failed.`);
    throw new AlcoveError('The network has not confirmed the transaction yet.', {
      unconfirmed: hash,
    });
  }

  /** @param {Id} account @returns {Promise<Hold[]>} */
  async function getHolds(account) {
    const holds = /** @type {any[]} */ (await read('get_holds', u64(account)));
    return holds.map((h) => ({
      platform: h.platform,
      orderId: h.order_id.toString(),
      amount: BigInt(h.amount),
      expiresAt: Number(h.expires_at),
    }));
  }

  return {
    /** The customer's own `W...` deposit address. Computed, so nothing is sent. @param {Id} account */
    addressFor: (account) => encodeMuxedContractAddress(vaultId, BigInt(account).toString()),

    getHolds,

    /** @param {Id} account @returns {Promise<AlcoveAccount>} */
    async getAccount(account) {
      const [record, holds] = await Promise.all([
        /** @type {Promise<any>} */ (read('get_sub_account', u64(account))),
        getHolds(account),
      ]);
      const balance = BigInt(record.balance);
      const free = holds.reduce((left, h) => left - h.amount, balance);
      return { owner: record.owner ?? null, balance, available: free > 0n ? free : 0n, holds };
    },

    /* The customer signs these. */

    /**
     * Makes the signer the permanent owner of a new account. Do this before anyone pays into it:
     * without a claim, the first wallet that pays becomes the owner.
     * @param {{ signer: Signer, account: Id }} input
     */
    register: ({ signer, account }) =>
      send(signer, 'register_sub_account', addr(signer.address), u64(account)),

    /** @param {{ signer: Signer, account: Id, amount: bigint }} input */
    deposit: ({ signer, account, amount }) =>
      send(
        signer,
        'deposit_muxed',
        addr(signer.address),
        addr(encodeMuxedContractAddress(vaultId, BigInt(account).toString())),
        i128(amount)
      ),

    /** Pays the customer's money out to `to`, or to their own wallet.
     * @param {{ signer: Signer, account: Id, amount: bigint, to?: string }} input */
    withdraw: ({ signer, account, amount, to = signer.address }) =>
      send(signer, 'withdraw', u64(account), addr(signer.address), i128(amount), addr(to)),

    /**
     * Approves up to `amount` for one order. Only `platform` can collect it, once, within
     * `seconds`. The customer cannot take it back earlier, so keep the time short.
     * @param {{ signer: Signer, account: Id, platform: string, orderId: Id, amount: bigint, seconds: number }} input
     */
    approve: ({ signer, account, platform, orderId, amount, seconds }) =>
      send(
        signer,
        'place_hold',
        u64(account),
        addr(signer.address),
        addr(platform),
        u64(orderId),
        i128(amount),
        u64(Math.floor(Date.now() / 1000) + seconds)
      ),

    /* The platform's server uses these. */

    /**
     * Is this order covered? Call it on your server before you deliver, and never rely on what the
     * customer's browser says. `waitMs` allows for a server that is a few seconds behind.
     * @param {{ account: Id, platform: string, orderId: Id, amount?: bigint, secondsLeft?: number, waitMs?: number }} input
     * @returns {Promise<Covered | NotCovered>}
     */
    async checkHold({ account, platform, orderId, amount = 1n, secondsLeft = 60, waitMs = 0 }) {
      const giveUpAt = Date.now() + waitMs;
      for (;;) {
        const hold = (await getHolds(account)).find(
          (h) => h.platform === platform && h.orderId === BigInt(orderId).toString()
        );
        if (hold) {
          if (hold.amount < amount) return { covered: false, hold, reason: 'too-small' };
          if (hold.expiresAt < Date.now() / 1000 + secondsLeft) {
            return { covered: false, hold, reason: 'ends-too-soon' };
          }
          return { covered: true, hold };
        }
        if (Date.now() >= giveUpAt) return { covered: false, hold: null, reason: 'not-found' };
        await sleep(1_500);
      }
    },

    /**
     * Takes `amount` of an approved order, once. What you leave is free for the customer at once.
     * @param {{ signer: Signer, account: Id, orderId: Id, amount: bigint, to?: string }} input
     */
    collect: ({ signer, account, orderId, amount, to = signer.address }) =>
      send(
        signer,
        'collect_hold',
        addr(signer.address),
        u64(account),
        u64(orderId),
        i128(amount),
        addr(to)
      ),

    /** Cancels an approved order without taking anything.
     * @param {{ signer: Signer, account: Id, orderId: Id }} input */
    release: ({ signer, account, orderId }) =>
      send(signer, 'release_hold', addr(signer.address), u64(account), u64(orderId)),

    /**
     * Finds out whether an order was already collected, from the vault's public events of about the
     * last 11 hours. Use it when a customer asks again after a lost connection.
     * @param {{ account: Id, platform: string, orderId: Id }} input
     * @returns {Promise<Collection | null>}
     */
    async findCollection({ account, platform, orderId }) {
      const { sequence } = await server.getLatestLedger();
      const topic = [
        nativeToScVal('alcove', { type: 'symbol' }),
        nativeToScVal('hold_collected', { type: 'symbol' }),
        u64(account),
        addr(platform),
      ].map((part) => part.toXDR('base64'));
      const { events } = await server.getEvents({
        startLedger: Math.max(1, sequence - LOOKBACK_LEDGERS),
        filters: [{ type: 'contract', contractIds: [vaultId], topics: [topic] }],
        limit: 1_000,
      });
      for (const event of events) {
        const data = scValToNative(event.value);
        if (data.order_id === BigInt(orderId)) {
          return {
            hash: event.txHash,
            ledger: event.ledger,
            collected: data.collected,
            returned: data.returned,
          };
        }
      }
      return null;
    },
  };
}
