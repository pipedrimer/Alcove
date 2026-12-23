use soroban_sdk::{contracterror, contracttype, Address, BytesN};

/// Fixed-point RAY precision (1e18) used for share price calculations.
pub const RAY: i128 = 1_000_000_000_000_000_000;

/// Basis points denominator (100% = 10_000 bps).
pub const BPS_DENOMINATOR: i128 = 10_000;

/// Ledger TTL extension constants (~30 days bump for instance, ~90 days for persistent).
pub const INSTANCE_LIFETIME_THRESHOLD: u32 = 120_960; // ~7 days at 5s/ledger
pub const INSTANCE_BUMP_AMOUNT: u32 = 518_400; // ~30 days
pub const PERSISTENT_LIFETIME_THRESHOLD: u32 = 518_400; // ~30 days
pub const PERSISTENT_BUMP_AMOUNT: u32 = 1_555_200; // ~90 days
/// How long a credited plain transfer is remembered. Longer than any operator looks back.
pub const CREDITED_TRANSFER_TTL: u32 = 518_400; // ~30 days

/// Yield is not harvested while fewer shares than this exist. Otherwise leftover yield could
/// make a single share so expensive that later deposits lose value to rounding.
pub const MIN_SHARES_TO_HARVEST: i128 = 10_000_000;

/// Longest time a hold can last. A platform that disappears can block money only this long.
pub const MAX_HOLD_SECS: u64 = 30 * 86_400;
/// Open holds one account can have. Keeps every withdrawal cheap, whatever the owner approved.
pub const MAX_OPEN_HOLDS: u32 = 10;

/// Contract error codes.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidConfig = 4,
    InvalidAmount = 5,
    InvalidMuxedTarget = 6,
    VaultPaused = 7,
    OracleCircuitBreakerTripped = 8,
    InsufficientBalance = 9,
    InsufficientLiquidity = 10,
    InsufficientUnallocatedSurplus = 11,
    ZeroShares = 12,
    MathOverflow = 13,
    /// The sub-account already has an owner or already holds funds.
    SubAccountTaken = 14,
    /// Nobody owns the sub-account yet, and this payment does not say who should.
    SubAccountUnclaimed = 15,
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

/// Storage keys.
///
/// CAP-0084 explicitly prohibits using `MuxedAddress` (`W...`) directly as a
/// storage key to prevent unbounded key-space fragmentation. All virtual
/// sub-accounts are therefore keyed strictly by their extracted `u64` muxed ID.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Immutable/admin-mutable vault configuration (Instance storage).
    Config,
    /// Aggregate vault accounting state (Instance storage).
    VaultState,
    /// Per-sub-account accounting ledger keyed by `u64` muxed ID (Persistent storage).
    SubAccount(u64),
    /// Marks a plain transfer, `(transaction hash, event index)`, as credited (Temporary storage).
    CreditedTransfer(BytesN<32>, u32),
    /// Holds of one sub-account, `Vec<Hold>` with at most `MAX_OPEN_HOLDS` (Persistent storage).
    Holds(u64),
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

/// Configuration of the omnibus vault. `asset`, `yield_adapter` and `oracle_guard` are set once
/// and have no setter, so the admin cannot redirect deposits to another contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    /// May pause inflows and change the settings below. Has no access to any account.
    pub admin: Address,
    /// May credit plain transfers to the accounts they were addressed to. Nothing else.
    pub operator: Address,
    pub asset: Address,
    pub yield_adapter: Address,
    pub oracle_guard: Address,
    /// Optional allowlisted Circle CCTP forwarder contract. When `None`, any
    /// authenticated relayer delivering real `asset` tokens may settle CCTP hooks.
    pub cctp_forwarder: Option<Address>,
    /// Idle liquidity reserve buffer kept inside the vault in basis points (0..=10_000).
    /// Idle liquidity above this target reserve is swept into `yield_adapter`.
    pub sweep_threshold_bps: u32,
    /// When `true`, new deposits, reconciliations, sweeps, and harvests are paused.
    /// Withdrawals ALWAYS remain open as an unconditional exit hatch.
    pub paused: bool,
}

/// Global O(1) share-index accounting state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultState {
    /// Total vault shares outstanding across all virtual `W...` sub-accounts.
    pub total_shares: i128,
    /// Total accounted assets belonging to sub-accounts (idle accounted + deployed + harvested yield).
    pub total_managed_assets: i128,
    /// Principal currently deployed in `yield_adapter`.
    pub deployed_principal: i128,
    /// Cumulative yield harvested from `yield_adapter` over the lifetime of the vault.
    pub total_yield_harvested: i128,
    /// Ledger timestamp of the most recent yield harvest.
    pub last_harvest_ts: u64,
    /// Number of sub-accounts currently holding shares. Kept as a plain counter so the
    /// number of funded accounts is not limited by the size of a single ledger entry.
    pub active_sub_accounts_count: u32,
}

/// Accounting record for a single virtual `W...` sub-account (`u64` muxed ID).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubAccount {
    pub muxed_id: u64,
    pub shares: i128,
    pub principal_deposited: i128,
    pub total_withdrawn: i128,
    pub owner: Option<Address>,
    pub created_ts: u64,
    pub last_activity_ts: u64,
}

/// Comprehensive real-time vault telemetry returned by `get_vault_metrics`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultMetrics {
    pub total_managed_assets: i128,
    pub idle_balance: i128,
    pub deployed_principal: i128,
    pub total_shares: i128,
    pub share_price_ray: i128,
    pub total_yield_harvested: i128,
    pub active_sub_accounts_count: u32,
    pub sweep_threshold_bps: u32,
    pub paused: bool,
    pub oracle_healthy: bool,
    pub unallocated_surplus: i128,
    pub last_harvest_ts: u64,
}
