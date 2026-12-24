/**
 * Turns a decimal amount such as "12.5" into whole units. Exact, and throws on anything that is
 * not a plain amount with at most 7 decimals.
 * @param {string} decimal
 */
export function toUnits(decimal: string): bigint;
/**
 * Turns whole units into a decimal that `toUnits` reads back without loss.
 * @param {bigint} units
 */
export function fromUnits(units: bigint): string;
/** A random account number, so that two customers do not get the same one. */
export function newAccountNumber(): string;
/**
 * An order number that is the fingerprint (SHA-256, first 8 bytes) of the order itself. Approving
 * the number then approves exactly this order. Put a random secret in the text and only someone
 * who knows it can show that an order number, which is public on-chain, is theirs.
 * @param {string} orderText
 */
export function orderIdFor(orderText: string): Promise<string>;
/**
 * A signer for a key you hold, such as the platform's server key.
 * @param {import('@stellar/stellar-sdk').Keypair} keypair
 * @returns {Signer}
 */
export function keypairSigner(keypair: import("@stellar/stellar-sdk").Keypair): Signer;
/**
 * Connects to one Alcove vault.
 * @param {{ vaultId: string, rpcUrl: string, networkPassphrase: string }} config
 */
export function createAlcove({ vaultId, rpcUrl, networkPassphrase }: {
    vaultId: string;
    rpcUrl: string;
    networkPassphrase: string;
}): {
    /** The customer's own `W...` deposit address. Computed, so nothing is sent. @param {Id} account */
    addressFor: (account: Id) => string;
    getHolds: (account: Id) => Promise<Hold[]>;
    /** @param {Id} account @returns {Promise<AlcoveAccount>} */
    getAccount(account: Id): Promise<AlcoveAccount>;
    /**
     * Makes the signer the permanent owner of a new account. Do this before anyone pays into it:
     * without a claim, the first wallet that pays becomes the owner.
     * @param {{ signer: Signer, account: Id }} input
     */
    register: ({ signer, account }: {
        signer: Signer;
        account: Id;
    }) => Promise<Receipt>;
    /** @param {{ signer: Signer, account: Id, amount: bigint }} input */
    deposit: ({ signer, account, amount }: {
        signer: Signer;
        account: Id;
        amount: bigint;
    }) => Promise<Receipt>;
    /** Pays the customer's money out to `to`, or to their own wallet.
     * @param {{ signer: Signer, account: Id, amount: bigint, to?: string }} input */
    withdraw: ({ signer, account, amount, to }: {
        signer: Signer;
        account: Id;
        amount: bigint;
        to?: string;
    }) => Promise<Receipt>;
    /**
     * Approves up to `amount` for one order. Only `platform` can collect it, once, within
     * `seconds`. The customer cannot take it back earlier, so keep the time short.
     * @param {{ signer: Signer, account: Id, platform: string, orderId: Id, amount: bigint, seconds: number }} input
     */
    approve: ({ signer, account, platform, orderId, amount, seconds }: {
        signer: Signer;
        account: Id;
        platform: string;
        orderId: Id;
        amount: bigint;
        seconds: number;
    }) => Promise<Receipt>;
    /**
     * Is this order covered? Call it on your server before you deliver, and never rely on what the
     * customer's browser says. `waitMs` allows for a server that is a few seconds behind.
     * @param {{ account: Id, platform: string, orderId: Id, amount?: bigint, secondsLeft?: number, waitMs?: number }} input
     * @returns {Promise<Covered | NotCovered>}
     */
    checkHold({ account, platform, orderId, amount, secondsLeft, waitMs }: {
        account: Id;
        platform: string;
        orderId: Id;
        amount?: bigint;
        secondsLeft?: number;
        waitMs?: number;
    }): Promise<Covered | NotCovered>;
    /**
     * Takes `amount` of an approved order, once. What you leave is free for the customer at once.
     * @param {{ signer: Signer, account: Id, orderId: Id, amount: bigint, to?: string }} input
     */
    collect: ({ signer, account, orderId, amount, to }: {
        signer: Signer;
        account: Id;
        orderId: Id;
        amount: bigint;
        to?: string;
    }) => Promise<Receipt>;
    /** Cancels an approved order without taking anything.
     * @param {{ signer: Signer, account: Id, orderId: Id }} input */
    release: ({ signer, account, orderId }: {
        signer: Signer;
        account: Id;
        orderId: Id;
    }) => Promise<Receipt>;
    /**
     * Finds out whether an order was already collected, from the vault's public events of about the
     * last 11 hours. Use it when a customer asks again after a lost connection.
     * @param {{ account: Id, platform: string, orderId: Id }} input
     * @returns {Promise<Collection | null>}
     */
    findCollection({ account, platform, orderId }: {
        account: Id;
        platform: string;
        orderId: Id;
    }): Promise<Collection | null>;
};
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
export const MAX_HOLD_SECONDS: number;
export class AlcoveError extends Error {
    /**
     * @param {string} message
     * @param {{ code?: number, unconfirmed?: string, cause?: unknown }} [details]
     */
    constructor(message: string, { code, unconfirmed, cause }?: {
        code?: number;
        unconfirmed?: string;
        cause?: unknown;
    });
    /** The contract's error number, if the contract refused the call. */
    code: number | undefined;
    /** Hash of a transaction that was sent but not confirmed in time. It may still succeed. */
    unconfirmed: string | undefined;
}
export type Id = bigint | number | string;
/**
 * Whoever signs a call. A browser wallet and a server key both fit.
 */
export type Signer = {
    /**
     * The `G...` address that signs and pays the network fee.
     */
    address: string;
    /**
     *   Returns the signed transaction as XDR.
     */
    sign: (transactionXdr: string, networkPassphrase: string) => Promise<string> | string;
};
/**
 * An amount the customer approved for one order at one platform.
 */
export type Hold = {
    /**
     * The only address that can collect it.
     */
    platform: string;
    orderId: string;
    /**
     * The most the platform can collect.
     */
    amount: bigint;
    /**
     * Unix seconds. After this the money is free again.
     */
    expiresAt: number;
};
export type AlcoveAccount = {
    /**
     * The only wallet that can withdraw or approve.
     */
    owner: string | null;
    /**
     * Everything in the account, approved amounts included.
     */
    balance: bigint;
    /**
     * What the owner can withdraw or approve now.
     */
    available: bigint;
    holds: Hold[];
};
/**
 * A transaction that the network confirmed.
 */
export type Receipt = {
    hash: string;
    ledger: number;
};
export type Covered = {
    covered: true;
    hold: Hold;
};
export type NotCovered = {
    covered: false;
    hold: Hold | null;
    reason: "not-found" | "too-small" | "ends-too-soon";
};
export type Collection = {
    hash: string;
    ledger: number;
    collected: bigint;
    returned: bigint;
};
