use soroban_sdk::{contracterror, contracttype, Address, BytesN};

// Storage lifetimes in ledgers, at about 5 seconds each.
pub const INSTANCE_LIFETIME_THRESHOLD: u32 = 120_960; // ~7 days
pub const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
pub const PERSISTENT_LIFETIME_THRESHOLD: u32 = 518_400; // ~30 days
pub const PERSISTENT_BUMP_AMOUNT: u32 = 1_555_200; // ~90 days
/// How long a credited plain transfer is remembered. Longer than any operator looks back.
pub const CREDITED_TRANSFER_TTL: u32 = 518_400; // ~30 days

/// Longest time a hold can last. A platform that disappears can block money only this long.
pub const MAX_HOLD_SECS: u64 = 30 * 86_400;
/// Open holds one account can have. Keeps every withdrawal cheap, whatever the owner approved.
pub const MAX_OPEN_HOLDS: u32 = 10;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The caller is not the owner of the account.
    Unauthorized = 3,
    InvalidAmount = 5,
    /// The address does not name an account of this vault.
    InvalidMuxedTarget = 6,
    /// New deposits are paused.
    VaultPaused = 7,
    InsufficientBalance = 9,
    /// The operator reported more than has arrived without being credited.
    InsufficientUnallocatedSurplus = 11,
    MathOverflow = 13,
    /// The account already has an owner.
    SubAccountTaken = 14,
    /// This plain transfer was already credited.
    TransferAlreadyCredited = 16,
    /// The account holds enough, but part of it is reserved by open holds.
    FundsOnHold = 17,
    /// No open hold matches: never placed, already collected, released or expired.
    HoldNotFound = 18,
    /// The expiry is in the past or too far ahead, or this order already has an open hold.
    InvalidHold = 19,
    TooManyHolds = 20,
}

/// CAP-0084 does not allow a `W...` address as a storage key, so accounts are stored under the
/// number inside the address.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// `VaultConfig` (instance storage).
    Config,
    /// `VaultTotals` (instance storage).
    Totals,
    /// `SubAccount` (persistent storage).
    SubAccount(u64),
    /// `Vec<Hold>` with at most `MAX_OPEN_HOLDS` entries (persistent storage).
    Holds(u64),
    /// Marks a plain transfer, `(transaction hash, event index)`, as credited (temporary storage).
    CreditedTransfer(BytesN<32>, u32),
}

/// `admin` and `asset` are set when the vault is deployed and have no setter.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    /// May pause new deposits and replace the operator. Has no access to any account.
    pub admin: Address,
    /// May credit plain transfers that already arrived. Nothing else.
    pub operator: Address,
    /// The token this vault holds.
    pub asset: Address,
    /// Stops new deposits only.
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultTotals {
    /// Sum of all account balances. The vault always holds at least this many tokens.
    pub balance: i128,
    /// Accounts with a balance above zero.
    pub funded_accounts: u32,
}

/// One customer's account.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubAccount {
    pub muxed_id: u64,
    /// Set once, by a claim or the first payment. There is no way to change it.
    pub owner: Option<Address>,
    /// Everything in the account, held amounts included.
    pub balance: i128,
}

/// An amount the owner approved for one order at one platform. Until `expires_at` the owner
/// cannot withdraw it and only `platform` can collect it, once, up to `amount`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Hold {
    pub platform: Address,
    /// The platform's own number for the order.
    pub order_id: u64,
    pub amount: i128,
    /// Unix time in seconds. From this moment the hold no longer counts.
    pub expires_at: u64,
}

/// Returned by `get_vault_metrics`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultMetrics {
    /// Sum of all account balances.
    pub total_balance: i128,
    /// Tokens the vault really holds.
    pub token_balance: i128,
    /// Tokens that arrived by plain transfer and are not credited yet.
    pub unallocated: i128,
    pub funded_accounts: u32,
    pub paused: bool,
}
