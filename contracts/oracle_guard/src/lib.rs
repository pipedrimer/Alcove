#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    symbol_short, Address, Env, Symbol,
};

/// Canonical normalized price precision: 7 decimals (1.00 USD = 10_000_000).
/// Matches Stellar native 7-decimal asset precision; live SEP-40 oracles with
/// any decimal precision (e.g., Reflector 14d, Pyth/RedStone 8d) are normalized
/// automatically into this scale.
pub const PRICE_DECIMALS: u32 = 7;
pub const PEG_PRICE: i128 = 10_000_000;
pub const BPS_DENOMINATOR: u128 = 10_000;
pub const DEFAULT_MAX_STEP_BPS: u32 = 25;

const TTL_THRESHOLD: u32 = 17_280; // ~1 day of ledgers
const TTL_BUMP: u32 = 518_400; // ~30 days of ledgers

/// Standard SEP-40 Asset identifier used by Reflector, RedStone, and Pyth on Stellar.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Standard SEP-40 price record returned by `lastprice`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// Standard SEP-40 Oracle interface for live cross-contract price queries.
#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeed {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

/// Full diagnostic safety report returned by `check_safety`.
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

/// Read-only snapshot of the oracle guard configuration and breaker state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub admin: Address,
    pub primary_oracle: Address,
    pub secondary_oracle: Address,
    pub max_depeg_bps: u32,
    pub max_divergence_bps: u32,
    pub max_staleness_secs: u64,
    pub max_step_bps: u32,
    pub demo_mode: bool,
    pub breaker_tripped: bool,
    pub tripped_at: u64,
    pub last_valid_price: i128,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleGuardError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidConfig = 3,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Initialized,
    Admin,
    PrimaryOracle,
    SecondaryOracle,
    OracleAsset,
    MaxDepegBps,
    MaxDivergenceBps,
    MaxStalenessSecs,
    MaxStepBps,
    DemoMode,
    DemoPrimary,
    DemoSecondary,
    BreakerTripped,
    TrippedAt,
    TripReason,
    LastValidPrice,
    LastPrimaryPrice,
    LastSecondaryPrice,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CircuitBreakerTripped {
    pub reason: Symbol,
    pub primary_price: i128,
    pub secondary_price: i128,
    pub tripped_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CircuitBreakerReset {
    pub admin: Address,
    pub reset_at: u64,
}

#[contract]
pub struct OracleGuardContract;

#[contractimpl]
impl OracleGuardContract {
    /// Initialize the dual-oracle SEP-40 circuit breaker.
    pub fn initialize(
        env: Env,
        admin: Address,
        primary_oracle: Address,
        secondary_oracle: Address,
        max_depeg_bps: u32,
        max_divergence_bps: u32,
        max_staleness_secs: u64,
    ) -> Result<(), OracleGuardError> {
        let store = env.storage().instance();
        if store.has(&DataKey::Initialized) {
            return Err(OracleGuardError::AlreadyInitialized);
        }
        if max_depeg_bps == 0
            || max_depeg_bps > 10_000
            || max_divergence_bps > 10_000
            || max_staleness_secs == 0
        {
            return Err(OracleGuardError::InvalidConfig);
        }

        let default_step = if max_depeg_bps < DEFAULT_MAX_STEP_BPS {
            max_depeg_bps
        } else {
            DEFAULT_MAX_STEP_BPS
        };

        store.set(&DataKey::Initialized, &true);
        store.set(&DataKey::Admin, &admin);
        store.set(&DataKey::PrimaryOracle, &primary_oracle);
        store.set(&DataKey::SecondaryOracle, &secondary_oracle);
        store.set(
            &DataKey::OracleAsset,
            &Asset::Other(Symbol::new(&env, "USDC")),
        );
        store.set(&DataKey::MaxDepegBps, &max_depeg_bps);
        store.set(&DataKey::MaxDivergenceBps, &max_divergence_bps);
        store.set(&DataKey::MaxStalenessSecs, &max_staleness_secs);
        store.set(&DataKey::MaxStepBps, &default_step);
        store.set(&DataKey::DemoMode, &false);
        store.set(&DataKey::BreakerTripped, &false);
        store.set(&DataKey::TrippedAt, &0u64);
        store.set(&DataKey::TripReason, &symbol_short!("OK"));
        store.set(&DataKey::LastValidPrice, &PEG_PRICE);
        store.set(&DataKey::LastPrimaryPrice, &PEG_PRICE);
        store.set(&DataKey::LastSecondaryPrice, &PEG_PRICE);

        bump_instance(&env);
        Ok(())
    }

    /// Inject deterministic demo oracle feeds (7-decimal scale, 10_000_000 = $1.00)
    /// for Testnet/demo simulation of the Feb 2026 YieldBlox oracle attack & recovery.
    pub fn set_demo_feeds(
        env: Env,
        primary_price: i128,
        primary_ts: u64,
        secondary_price: i128,
        secondary_ts: u64,
    ) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();

        let store = env.storage().instance();
        store.set(&DataKey::DemoMode, &true);
        store.set(
            &DataKey::DemoPrimary,
            &PriceData {
                price: primary_price,
                timestamp: primary_ts,
            },
        );
        store.set(
            &DataKey::DemoSecondary,
            &PriceData {
                price: secondary_price,
                timestamp: secondary_ts,
            },
        );

        bump_instance(&env);
        Ok(())
    }

    /// Switch back to reading live SEP-40 oracle contracts (`primary_oracle` & `secondary_oracle`).
    pub fn disable_demo_mode(env: Env) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();

        env.storage().instance().set(&DataKey::DemoMode, &false);
        bump_instance(&env);
        Ok(())
    }

    /// Configure the SEP-40 asset queried on live oracles (default: `Asset::Other("USDC")`).
    pub fn set_oracle_asset(env: Env, asset: Asset) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();

        env.storage().instance().set(&DataKey::OracleAsset, &asset);
        bump_instance(&env);
        Ok(())
    }

    /// Configure the maximum single-step price jump in basis points.
    pub fn set_max_step_bps(env: Env, max_step_bps: u32) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();
        if max_step_bps == 0 || max_step_bps > 10_000 {
            return Err(OracleGuardError::InvalidConfig);
        }

        env.storage()
            .instance()
            .set(&DataKey::MaxStepBps, &max_step_bps);
        bump_instance(&env);
        Ok(())
    }

    /// Evaluate all 4 safety invariants using the configured asset.
    /// Automatically latches the circuit breaker if any invariant fails.
    pub fn check_safety(env: Env) -> Result<SafetyReport, OracleGuardError> {
        require_initialized(&env)?;
        let asset: Asset = env
            .storage()
            .instance()
            .get(&DataKey::OracleAsset)
            .unwrap_or_else(|| Asset::Other(Symbol::new(&env, "USDC")));
        let report = evaluate_safety(&env, &asset, true);
        bump_instance(&env);
        Ok(report)
    }

    /// Evaluate all 4 safety invariants for an explicit SEP-40 asset.
    /// Automatically latches the circuit breaker if any invariant fails.
    pub fn check_safety_for_asset(
        env: Env,
        asset: Asset,
    ) -> Result<SafetyReport, OracleGuardError> {
        require_initialized(&env)?;
        let report = evaluate_safety(&env, &asset, true);
        bump_instance(&env);
        Ok(report)
    }

    /// Read-only safety check returning `true` iff the breaker is not tripped
    /// and all 4 oracle safety invariants currently pass.
    pub fn is_safe(env: Env) -> Result<bool, OracleGuardError> {
        require_initialized(&env)?;
        let asset: Asset = env
            .storage()
            .instance()
            .get(&DataKey::OracleAsset)
            .unwrap_or_else(|| Asset::Other(Symbol::new(&env, "USDC")));
        Ok(evaluate_safety(&env, &asset, false).is_safe)
    }

    /// Admin-gated manual circuit breaker trip.
    pub fn trip_circuit_breaker(env: Env, reason: Symbol) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();

        let now = env.ledger().timestamp();
        let store = env.storage().instance();
        let last_primary: i128 = store.get(&DataKey::LastPrimaryPrice).unwrap_or(PEG_PRICE);
        let last_secondary: i128 = store.get(&DataKey::LastSecondaryPrice).unwrap_or(PEG_PRICE);

        store.set(&DataKey::BreakerTripped, &true);
        store.set(&DataKey::TrippedAt, &now);
        store.set(&DataKey::TripReason, &reason);

        CircuitBreakerTripped {
            reason,
            primary_price: last_primary,
            secondary_price: last_secondary,
            tripped_at: now,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Admin-gated circuit breaker reset to resume operations after oracle recovery.
    pub fn reset_circuit_breaker(env: Env) -> Result<(), OracleGuardError> {
        require_initialized(&env)?;
        let admin = get_admin(&env);
        admin.require_auth();

        let now = env.ledger().timestamp();
        let store = env.storage().instance();
        store.set(&DataKey::BreakerTripped, &false);
        store.set(&DataKey::TrippedAt, &0u64);
        store.set(&DataKey::TripReason, &symbol_short!("OK"));
        store.set(&DataKey::LastValidPrice, &PEG_PRICE);

        CircuitBreakerReset {
            admin,
            reset_at: now,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Return current guard configuration and breaker status.
    pub fn get_config(env: Env) -> Result<GuardConfig, OracleGuardError> {
        require_initialized(&env)?;
        let store = env.storage().instance();
        Ok(GuardConfig {
            admin: store.get(&DataKey::Admin).unwrap(),
            primary_oracle: store.get(&DataKey::PrimaryOracle).unwrap(),
            secondary_oracle: store.get(&DataKey::SecondaryOracle).unwrap(),
            max_depeg_bps: store.get(&DataKey::MaxDepegBps).unwrap(),
            max_divergence_bps: store.get(&DataKey::MaxDivergenceBps).unwrap(),
            max_staleness_secs: store.get(&DataKey::MaxStalenessSecs).unwrap(),
            max_step_bps: store.get(&DataKey::MaxStepBps).unwrap(),
            demo_mode: store.get(&DataKey::DemoMode).unwrap_or(false),
            breaker_tripped: store.get(&DataKey::BreakerTripped).unwrap_or(false),
            tripped_at: store.get(&DataKey::TrippedAt).unwrap_or(0),
            last_valid_price: store.get(&DataKey::LastValidPrice).unwrap_or(PEG_PRICE),
        })
    }
}

fn require_initialized(env: &Env) -> Result<(), OracleGuardError> {
    if !env.storage().instance().has(&DataKey::Initialized) {
        return Err(OracleGuardError::NotInitialized);
    }
    Ok(())
}

fn get_admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).unwrap()
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

fn fetch_feeds(env: &Env, asset: &Asset) -> (Option<PriceData>, Option<PriceData>) {
    let store = env.storage().instance();
    let demo_mode: bool = store.get(&DataKey::DemoMode).unwrap_or(false);
    if demo_mode {
        let primary: Option<PriceData> = store.get(&DataKey::DemoPrimary);
        let secondary: Option<PriceData> = store.get(&DataKey::DemoSecondary);
        return (primary, secondary);
    }

    let primary_addr: Address = store.get(&DataKey::PrimaryOracle).unwrap();
    let secondary_addr: Address = store.get(&DataKey::SecondaryOracle).unwrap();

    let primary_client = PriceFeedClient::new(env, &primary_addr);
    let primary_decimals = primary_client.decimals();
    let primary = primary_client.lastprice(asset).map(|pd| PriceData {
        price: normalize_price(pd.price, primary_decimals),
        timestamp: pd.timestamp,
    });

    let secondary_client = PriceFeedClient::new(env, &secondary_addr);
    let secondary_decimals = secondary_client.decimals();
    let secondary = secondary_client.lastprice(asset).map(|pd| PriceData {
        price: normalize_price(pd.price, secondary_decimals),
        timestamp: pd.timestamp,
    });

    (primary, secondary)
}

fn evaluate_safety(env: &Env, asset: &Asset, mutate: bool) -> SafetyReport {
    let store = env.storage().instance();
    let now = env.ledger().timestamp();
    let max_depeg_bps: u32 = store.get(&DataKey::MaxDepegBps).unwrap();
    let max_divergence_bps: u32 = store.get(&DataKey::MaxDivergenceBps).unwrap();
    let max_staleness_secs: u64 = store.get(&DataKey::MaxStalenessSecs).unwrap();
    let max_step_bps: u32 = store.get(&DataKey::MaxStepBps).unwrap();
    let last_valid_price: i128 = store.get(&DataKey::LastValidPrice).unwrap_or(PEG_PRICE);
    let breaker_tripped: bool = store.get(&DataKey::BreakerTripped).unwrap_or(false);
    let demo_mode: bool = store.get(&DataKey::DemoMode).unwrap_or(false);

    // If breaker is already latched in live mode, avoid invoking potentially broken
    // external oracles and return cached telemetry immediately.
    if breaker_tripped && !demo_mode {
        let last_primary: i128 = store.get(&DataKey::LastPrimaryPrice).unwrap_or(PEG_PRICE);
        let last_secondary: i128 = store.get(&DataKey::LastSecondaryPrice).unwrap_or(PEG_PRICE);
        let tripped_at: u64 = store.get(&DataKey::TrippedAt).unwrap_or(now);
        let trip_reason: Symbol = store
            .get(&DataKey::TripReason)
            .unwrap_or_else(|| symbol_short!("TRIPPED"));
        let divergence_bps = calc_bps(last_primary.saturating_sub(last_secondary), last_primary);
        let depeg_bps = max_depeg(last_primary, last_secondary);
        return SafetyReport {
            is_safe: false,
            primary_price: last_primary,
            secondary_price: last_secondary,
            divergence_bps,
            depeg_bps,
            is_stale: false,
            reason_code: trip_reason,
            tripped_at,
        };
    }

    let (primary_opt, secondary_opt) = fetch_feeds(env, asset);

    let (primary, secondary) = match (primary_opt, secondary_opt) {
        (Some(p), Some(s)) => (p, s),
        (p_opt, s_opt) => {
            let p_val = p_opt.map(|d| d.price).unwrap_or(0);
            let s_val = s_opt.map(|d| d.price).unwrap_or(0);
            let reason = if breaker_tripped {
                store
                    .get(&DataKey::TripReason)
                    .unwrap_or_else(|| symbol_short!("NO_FEED"))
            } else {
                symbol_short!("NO_FEED")
            };
            let tripped_at = latch_if_needed(env, mutate, breaker_tripped, &reason, p_val, s_val, now);
            return SafetyReport {
                is_safe: false,
                primary_price: p_val,
                secondary_price: s_val,
                divergence_bps: u32::MAX,
                depeg_bps: u32::MAX,
                is_stale: true,
                reason_code: reason,
                tripped_at,
            };
        }
    };

    let primary_price = primary.price;
    let secondary_price = secondary.price;

    let is_stale = now.saturating_sub(primary.timestamp) > max_staleness_secs
        || now.saturating_sub(secondary.timestamp) > max_staleness_secs;

    let divergence_bps = if primary_price > 0 && secondary_price > 0 {
        calc_bps(primary_price.saturating_sub(secondary_price), primary_price)
    } else {
        u32::MAX
    };

    let depeg_bps = if primary_price > 0 && secondary_price > 0 {
        max_depeg(primary_price, secondary_price)
    } else {
        u32::MAX
    };

    let step_bps = if primary_price > 0 && last_valid_price > 0 {
        calc_bps(
            primary_price.saturating_sub(last_valid_price),
            last_valid_price,
        )
    } else {
        u32::MAX
    };

    if mutate {
        store.set(&DataKey::LastPrimaryPrice, &primary_price);
        store.set(&DataKey::LastSecondaryPrice, &secondary_price);
    }

    // If breaker is already latched (demo mode), stay paused until admin resets.
    if breaker_tripped {
        let tripped_at: u64 = store.get(&DataKey::TrippedAt).unwrap_or(now);
        let trip_reason: Symbol = store
            .get(&DataKey::TripReason)
            .unwrap_or_else(|| symbol_short!("TRIPPED"));
        return SafetyReport {
            is_safe: false,
            primary_price,
            secondary_price,
            divergence_bps,
            depeg_bps,
            is_stale,
            reason_code: trip_reason,
            tripped_at,
        };
    }

    // Evaluate all 4 invariants in diagnostic priority order:
    // 0. Non-positive price sanity guard
    // 1. Freshness / Staleness check
    // 2. Cross-oracle divergence check (catches single-venue manipulation like Feb 2026 YieldBlox)
    // 3. Stablecoin peg bounds check
    // 4. Stepwise jump guard
    let violation: Option<Symbol> = if primary_price <= 0 || secondary_price <= 0 {
        Some(symbol_short!("BAD_PRICE"))
    } else if is_stale {
        Some(symbol_short!("STALE"))
    } else if divergence_bps > max_divergence_bps {
        Some(symbol_short!("DIVERGE"))
    } else if depeg_bps > max_depeg_bps {
        Some(symbol_short!("DEPEG"))
    } else if step_bps > max_step_bps {
        Some(symbol_short!("STEP_JUMP"))
    } else {
        None
    };

    if let Some(reason) = violation {
        let tripped_at = latch_if_needed(
            env,
            mutate,
            false,
            &reason,
            primary_price,
            secondary_price,
            now,
        );
        return SafetyReport {
            is_safe: false,
            primary_price,
            secondary_price,
            divergence_bps,
            depeg_bps,
            is_stale,
            reason_code: reason,
            tripped_at,
        };
    }

    if mutate {
        store.set(&DataKey::LastValidPrice, &primary_price);
    }

    SafetyReport {
        is_safe: true,
        primary_price,
        secondary_price,
        divergence_bps,
        depeg_bps,
        is_stale: false,
        reason_code: symbol_short!("OK"),
        tripped_at: 0,
    }
}

fn latch_if_needed(
    env: &Env,
    mutate: bool,
    already_tripped: bool,
    reason: &Symbol,
    primary_price: i128,
    secondary_price: i128,
    now: u64,
) -> u64 {
    let store = env.storage().instance();
    if already_tripped {
        return store.get(&DataKey::TrippedAt).unwrap_or(now);
    }
    if mutate {
        store.set(&DataKey::BreakerTripped, &true);
        store.set(&DataKey::TrippedAt, &now);
        store.set(&DataKey::TripReason, reason);
        CircuitBreakerTripped {
            reason: reason.clone(),
            primary_price,
            secondary_price,
            tripped_at: now,
        }
        .publish(env);
    }
    now
}

fn normalize_price(raw_price: i128, src_decimals: u32) -> i128 {
    if raw_price <= 0 {
        return raw_price;
    }
    if src_decimals == PRICE_DECIMALS {
        raw_price
    } else if src_decimals > PRICE_DECIMALS {
        let diff = src_decimals - PRICE_DECIMALS;
        if diff > 30 {
            return 0;
        }
        raw_price / 10_i128.pow(diff)
    } else {
        let diff = PRICE_DECIMALS - src_decimals;
        raw_price.saturating_mul(10_i128.pow(diff))
    }
}

fn max_depeg(primary_price: i128, secondary_price: i128) -> u32 {
    let d1 = calc_bps(primary_price.saturating_sub(PEG_PRICE), PEG_PRICE);
    let d2 = calc_bps(secondary_price.saturating_sub(PEG_PRICE), PEG_PRICE);
    if d1 >= d2 {
        d1
    } else {
        d2
    }
}

fn calc_bps(diff: i128, base: i128) -> u32 {
    if base <= 0 {
        return u32::MAX;
    }
    let abs_diff = diff.unsigned_abs();
    let base_u = base as u128;
    let bps = abs_diff.saturating_mul(BPS_DENOMINATOR) / base_u;
    if bps > u32::MAX as u128 {
        u32::MAX
    } else {
        bps as u32
    }
}

#[cfg(test)]
mod test;
