use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

/// Diagnostic safety report returned by `oracle_guard::check_safety()`.
/// Mirrors `oracle_guard::SafetyReport` field-for-field for live cross-contract ABI compatibility.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SafetyReport {
    pub is_safe: bool,
    pub primary_price: i128,
    pub secondary_price: i128,
    pub divergence_bps: u32,
    pub depeg_bps: u32,
    pub is_stale: bool,
    pub reason_code: Symbol,
    pub tripped_at: u64,
}

/// Cross-contract client interface for MuxSweep's `oracle_guard` SEP-40 circuit breaker.
///
/// Guards against YieldBlox-style oracle manipulation, price depeg, divergence, or stale feeds.
#[contractclient(name = "OracleGuardClient")]
pub trait OracleGuardInterface {
    /// Evaluates all 4 oracle safety invariants and latches the circuit breaker on violation.
    fn check_safety(env: Env) -> SafetyReport;

    /// Read-only check returning `true` iff the breaker is not tripped and feeds are healthy.
    fn is_safe(env: Env) -> bool;
}

/// Cross-contract client interface for MuxSweep's pluggable `yield_adapter`
/// (Blend Protocol v2.1 / DeFindex compatible).
#[contractclient(name = "YieldAdapterClient")]
pub trait YieldAdapterInterface {
    /// Pulls `amount` of the underlying asset from `from` (the vault) into the yield strategy.
    /// Returns the accepted deposit amount.
    fn deposit(env: Env, from: Address, amount: i128) -> i128;

    /// Redeems `amount` of underlying asset (principal + accrued yield) from the yield
    /// strategy and transfers it to `to`. Returns the actual redeemed amount.
    fn withdraw(env: Env, to: Address, amount: i128) -> i128;

    /// Realizes newly accrued yield inside the strategy and returns the net yield earned
    /// since the previous harvest (`>= 0`).
    fn harvest(env: Env) -> i128;

    /// Returns live total managed assets (principal + accrued yield) currently held in the adapter.
    fn total_managed_assets(env: Env) -> i128;
}
