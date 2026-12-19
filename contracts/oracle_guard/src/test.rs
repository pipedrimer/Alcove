#![cfg(test)]

use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger as _},
    Address, Env, Symbol,
};

#[contract]
pub struct MockSep40Oracle;

#[contracttype]
#[derive(Clone)]
enum MockKey {
    Decimals,
    Price,
}

#[contractimpl]
impl MockSep40Oracle {
    pub fn set_config(env: Env, decimals: u32, price: Option<PriceData>) {
        env.storage().instance().set(&MockKey::Decimals, &decimals);
        match price {
            Some(pd) => env.storage().instance().set(&MockKey::Price, &pd),
            None => env.storage().instance().remove(&MockKey::Price),
        }
    }

    pub fn lastprice(env: Env, _asset: Asset) -> Option<PriceData> {
        env.storage().instance().get(&MockKey::Price)
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&MockKey::Decimals).unwrap_or(14)
    }
}

struct TestFixture<'a> {
    env: &'a Env,
    admin: Address,
    primary_oracle: MockSep40OracleClient<'a>,
    secondary_oracle: MockSep40OracleClient<'a>,
    guard: OracleGuardContractClient<'a>,
}

fn setup<'a>(env: &'a Env) -> TestFixture<'a> {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(env);
    let primary_id = env.register(MockSep40Oracle, ());
    let secondary_id = env.register(MockSep40Oracle, ());
    let guard_id = env.register(OracleGuardContract, ());

    let primary_oracle = MockSep40OracleClient::new(env, &primary_id);
    let secondary_oracle = MockSep40OracleClient::new(env, &secondary_id);
    let guard = OracleGuardContractClient::new(env, &guard_id);

    // Primary: Reflector-style 14 decimals ($1.00 = 10^14)
    primary_oracle.set_config(
        &14,
        &Some(PriceData {
            price: 100_000_000_000_000,
            timestamp: 1_770_000_000,
        }),
    );
    // Secondary: RedStone/Pyth-style 8 decimals ($1.00 = 10^8)
    secondary_oracle.set_config(
        &8,
        &Some(PriceData {
            price: 100_000_000,
            timestamp: 1_770_000_000,
        }),
    );

    // max_depeg = 50 bps (±0.50%), max_divergence = 35 bps, max_staleness = 300s
    guard.initialize(&admin, &primary_id, &secondary_id, &50, &35, &300);

    TestFixture {
        env,
        admin,
        primary_oracle,
        secondary_oracle,
        guard,
    }
}

#[test]
fn test_healthy_live_sep40_dual_oracles_different_decimals() {
    let env = Env::default();
    let f = setup(&env);

    // Primary: $1.0010 (14d), Secondary: $0.9995 (8d) -> divergence ~14 bps, depeg 10 bps
    f.primary_oracle.set_config(
        &14,
        &Some(PriceData {
            price: 100_100_000_000_000,
            timestamp: 1_769_999_950,
        }),
    );
    f.secondary_oracle.set_config(
        &8,
        &Some(PriceData {
            price: 99_950_000,
            timestamp: 1_769_999_960,
        }),
    );

    assert!(f.guard.is_safe());
    let report = f.guard.check_safety();
    assert!(report.is_safe);
    assert_eq!(report.primary_price, 10_010_000);
    assert_eq!(report.secondary_price, 9_995_000);
    assert_eq!(report.divergence_bps, 14); // 15_000 * 10_000 / 10_010_000 = 14
    assert_eq!(report.depeg_bps, 10);
    assert!(!report.is_stale);
    assert_eq!(report.reason_code, symbol_short!("OK"));
    assert_eq!(report.tripped_at, 0);
}

#[test]
fn test_yieldblox_feb_2026_single_oracle_spike_and_recovery() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    // Baseline healthy demo feed ($1.0000 / $1.0002)
    f.guard.set_demo_feeds(&10_000_000, &now, &10_002_000, &now);
    let healthy = f.guard.check_safety();
    assert!(healthy.is_safe);
    assert_eq!(healthy.reason_code, symbol_short!("OK"));

    // Simulate Feb 2026 YieldBlox $10.8M single-venue SDEX VWAP manipulation:
    // Primary oracle spikes to $1.85 while independent secondary stays at $1.0000
    f.env.ledger().set_timestamp(now + 10);
    let attack_ts = f.env.ledger().timestamp();
    f.guard
        .set_demo_feeds(&18_500_000, &attack_ts, &10_000_000, &attack_ts);

    // Read-only is_safe immediately detects danger even before latching
    assert!(!f.guard.is_safe());

    // check_safety catches divergence and latches the circuit breaker
    let attack_report = f.guard.check_safety();
    assert!(!attack_report.is_safe);
    assert_eq!(attack_report.primary_price, 18_500_000);
    assert_eq!(attack_report.secondary_price, 10_000_000);
    assert_eq!(attack_report.divergence_bps, 4594); // |18.5 - 10| / 18.5 * 10_000
    assert_eq!(attack_report.depeg_bps, 8500);
    assert!(!attack_report.is_stale);
    assert_eq!(attack_report.reason_code, symbol_short!("DIVERGE"));
    assert_eq!(attack_report.tripped_at, attack_ts);

    // Even if attacker lets manipulated price return to $1.00 next ledger,
    // breaker remains latched until admin explicitly reviews & resets!
    f.env.ledger().set_timestamp(attack_ts + 5);
    let post_ts = f.env.ledger().timestamp();
    f.guard
        .set_demo_feeds(&10_000_000, &post_ts, &10_000_000, &post_ts);
    assert!(!f.guard.is_safe());
    let still_tripped = f.guard.check_safety();
    assert!(!still_tripped.is_safe);
    assert_eq!(still_tripped.reason_code, symbol_short!("DIVERGE"));
    assert_eq!(still_tripped.tripped_at, attack_ts);

    // Admin resets circuit breaker after confirming oracle recovery
    f.guard.reset_circuit_breaker();
    assert!(f.guard.is_safe());
    let recovered = f.guard.check_safety();
    assert!(recovered.is_safe);
    assert_eq!(recovered.reason_code, symbol_short!("OK"));
    assert_eq!(recovered.tripped_at, 0);
}

#[test]
fn test_stablecoin_depeg_detection() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    // Both oracles agree USDC dropped to $0.9850 (0 bps divergence, 150 bps depeg > 50 bps)
    f.guard.set_demo_feeds(&9_850_000, &now, &9_850_000, &now);

    let report = f.guard.check_safety();
    assert!(!report.is_safe);
    assert_eq!(report.divergence_bps, 0);
    assert_eq!(report.depeg_bps, 150);
    assert!(!report.is_stale);
    assert_eq!(report.reason_code, symbol_short!("DEPEG"));
    assert_eq!(report.tripped_at, now);
}

#[test]
fn test_staleness_detection() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    // Primary fresh, secondary 301s old (> 300s max_staleness_secs)
    f.guard
        .set_demo_feeds(&10_000_000, &now, &10_000_000, &(now - 301));

    let report = f.guard.check_safety();
    assert!(!report.is_safe);
    assert!(report.is_stale);
    assert_eq!(report.reason_code, symbol_short!("STALE"));
    assert_eq!(report.tripped_at, now);
}

#[test]
fn test_stepwise_jump_guard() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    // Gradual 15 bps move ($1.0000 -> $1.0015) is within default max_step_bps (25 bps)
    f.guard
        .set_demo_feeds(&10_015_000, &now, &10_015_000, &now);
    let step1 = f.guard.check_safety();
    assert!(step1.is_safe);

    // Sudden single-block drop to $0.9960 (54 bps jump from $1.0015, even though
    // $0.9960 is inside ±50 bps peg band and divergence is 0 bps!)
    f.env.ledger().set_timestamp(now + 5);
    let next_ts = f.env.ledger().timestamp();
    f.guard
        .set_demo_feeds(&9_960_000, &next_ts, &9_960_000, &next_ts);

    let report = f.guard.check_safety();
    assert!(!report.is_safe);
    assert_eq!(report.divergence_bps, 0);
    assert_eq!(report.depeg_bps, 40);
    assert_eq!(report.reason_code, symbol_short!("STEP_JUMP"));
    assert_eq!(report.tripped_at, next_ts);
}

#[test]
fn test_manual_trip_and_reset() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    assert!(f.guard.is_safe());

    f.guard.trip_circuit_breaker(&symbol_short!("EMERG"));
    assert!(!f.guard.is_safe());

    let report = f.guard.check_safety();
    assert!(!report.is_safe);
    assert_eq!(report.reason_code, symbol_short!("EMERG"));
    assert_eq!(report.tripped_at, now);

    let cfg = f.guard.get_config();
    assert!(cfg.breaker_tripped);
    assert_eq!(cfg.tripped_at, now);
    assert_eq!(cfg.admin, f.admin);

    f.guard.reset_circuit_breaker();
    assert!(f.guard.is_safe());
}

#[test]
fn test_missing_and_invalid_oracle_feeds() {
    let env = Env::default();
    let f = setup(&env);
    let now = f.env.ledger().timestamp();

    // Missing secondary feed in live SEP-40 mode
    f.secondary_oracle.set_config(&8, &None);
    let report = f.guard.check_safety();
    assert!(!report.is_safe);
    assert_eq!(report.reason_code, symbol_short!("NO_FEED"));

    // Reset and test zero/negative price in demo mode
    f.guard.reset_circuit_breaker();
    f.guard.set_demo_feeds(&0, &now, &10_000_000, &now);
    let bad = f.guard.check_safety();
    assert!(!bad.is_safe);
    assert_eq!(bad.reason_code, symbol_short!("BAD_PRICE"));
}

#[test]
fn test_double_initialize_rejected() {
    let env = Env::default();
    let f = setup(&env);
    let res = f.guard.try_initialize(
        &f.admin,
        &f.primary_oracle.address,
        &f.secondary_oracle.address,
        &50,
        &35,
        &300,
    );
    assert_eq!(res, Err(Ok(OracleGuardError::AlreadyInitialized)));
}

#[test]
#[should_panic]
fn test_non_admin_cannot_trip_breaker() {
    let env = Env::default();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(&env);
    let primary_id = env.register(MockSep40Oracle, ());
    let secondary_id = env.register(MockSep40Oracle, ());
    let guard_id = env.register(OracleGuardContract, ());
    let guard = OracleGuardContractClient::new(&env, &guard_id);

    guard.initialize(&admin, &primary_id, &secondary_id, &50, &35, &300);

    // Without admin auth, trip_circuit_breaker must fail authorization
    guard.trip_circuit_breaker(&Symbol::new(&env, "ATTACK"));
}
