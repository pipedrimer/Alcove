#![cfg(test)]

extern crate std;

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{storage::Instance as _, Address as _, MuxedAddress as _},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, MuxedAddress,
};

use crate::{
    interfaces::SafetyReport,
    math::{mul_div_ceil, mul_div_floor},
    types::{Error, RAY},
    OmnibusVault, OmnibusVaultClient,
};

// =============================================================================
// Mock OracleGuard & Mock YieldAdapter Contracts for Integration Tests
// =============================================================================

#[contracttype]
#[derive(Clone)]
enum MockOracleKey {
    Safe,
}

#[contract]
pub struct MockOracleGuard;

#[contractimpl]
impl MockOracleGuard {
    pub fn set_safe(env: Env, safe: bool) {
        env.storage().instance().set(&MockOracleKey::Safe, &safe);
    }

    pub fn check_safety(env: Env) -> SafetyReport {
        let is_safe = env
            .storage()
            .instance()
            .get(&MockOracleKey::Safe)
            .unwrap_or(true);
        SafetyReport {
            is_safe,
            primary_price: if is_safe { 10_000_000 } else { 9_200_000 },
            secondary_price: 10_000_000,
            divergence_bps: if is_safe { 0 } else { 800 },
            depeg_bps: if is_safe { 0 } else { 800 },
            is_stale: false,
            reason_code: if is_safe {
                symbol_short!("OK")
            } else {
                symbol_short!("DEPEG")
            },
            tripped_at: if is_safe { 0 } else { env.ledger().timestamp() },
        }
    }

    pub fn is_safe(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&MockOracleKey::Safe)
            .unwrap_or(true)
    }
}

#[contracttype]
#[derive(Clone)]
enum MockAdapterKey {
    Asset,
    Principal,
    AccruedYield,
    UnharvestedYield,
}

#[contract]
pub struct MockYieldAdapter;

#[contractimpl]
impl MockYieldAdapter {
    pub fn init(env: Env, asset: Address) {
        env.storage().instance().set(&MockAdapterKey::Asset, &asset);
        env.storage()
            .instance()
            .set(&MockAdapterKey::Principal, &0i128);
        env.storage()
            .instance()
            .set(&MockAdapterKey::AccruedYield, &0i128);
        env.storage()
            .instance()
            .set(&MockAdapterKey::UnharvestedYield, &0i128);
    }

    pub fn deposit(env: Env, from: Address, amount: i128) -> i128 {
        let asset: Address = env.storage().instance().get(&MockAdapterKey::Asset).unwrap();
        let token = TokenClient::new(&env, &asset);
        token.transfer(&from, &env.current_contract_address(), &amount);

        let principal: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::Principal)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&MockAdapterKey::Principal, &(principal + amount));
        amount
    }

    pub fn withdraw(env: Env, to: Address, amount: i128) -> i128 {
        let asset: Address = env.storage().instance().get(&MockAdapterKey::Asset).unwrap();
        let principal: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::Principal)
            .unwrap_or(0);
        let accrued: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::AccruedYield)
            .unwrap_or(0);
        let total = principal + accrued;
        let redeem = amount.min(total);
        let yield_paid = redeem.min(accrued);
        let principal_paid = redeem - yield_paid;

        env.storage()
            .instance()
            .set(&MockAdapterKey::AccruedYield, &(accrued - yield_paid));
        env.storage()
            .instance()
            .set(&MockAdapterKey::Principal, &(principal - principal_paid));

        let token = TokenClient::new(&env, &asset);
        token.transfer(&env.current_contract_address(), &to, &redeem);
        redeem
    }

    /// Test helper: marks simulated yield accrued inside the adapter (mirroring `YieldAdapterContract`).
    pub fn accrue_yield(env: Env, yield_amount: i128) {
        let accrued: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::AccruedYield)
            .unwrap_or(0);
        let unharvested: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::UnharvestedYield)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&MockAdapterKey::AccruedYield, &(accrued + yield_amount));
        env.storage().instance().set(
            &MockAdapterKey::UnharvestedYield,
            &(unharvested + yield_amount),
        );
    }

    pub fn harvest(env: Env) -> i128 {
        let unharvested: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::UnharvestedYield)
            .unwrap_or(0);
        if unharvested > 0 {
            env.storage()
                .instance()
                .set(&MockAdapterKey::UnharvestedYield, &0i128);
        }
        unharvested
    }

    pub fn total_managed_assets(env: Env) -> i128 {
        let principal: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::Principal)
            .unwrap_or(0);
        let accrued: i128 = env
            .storage()
            .instance()
            .get(&MockAdapterKey::AccruedYield)
            .unwrap_or(0);
        principal + accrued
    }
}

// =============================================================================
// Test Harness
// =============================================================================

struct VaultFixture<'a> {
    env: Env,
    admin: Address,
    token_id: Address,
    token: TokenClient<'a>,
    token_admin: StellarAssetClient<'a>,
    oracle_id: Address,
    oracle: MockOracleGuardClient<'a>,
    adapter_id: Address,
    adapter: MockYieldAdapterClient<'a>,
    vault_id: Address,
    vault: OmnibusVaultClient<'a>,
}

fn setup_fixture() -> VaultFixture<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let token_issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_issuer);
    let token_id = sac.address();

    let oracle_id = env.register(MockOracleGuard, ());
    let adapter_id = env.register(MockYieldAdapter, ());
    let vault_id = env.register(OmnibusVault, ());

    // Leak env references safely for test-only fixture ergonomics? No — build clients from cloned Env!
    let token = TokenClient::new(&env, &token_id);
    let token_admin = StellarAssetClient::new(&env, &token_id);
    let oracle = MockOracleGuardClient::new(&env, &oracle_id);
    let adapter = MockYieldAdapterClient::new(&env, &adapter_id);
    let vault = OmnibusVaultClient::new(&env, &vault_id);

    oracle.set_safe(&true);
    adapter.init(&token_id);

    // 10% idle reserve buffer (1000 bps), 50 bps max oracle deviation
    vault.initialize(&admin, &token_id, &adapter_id, &oracle_id, &1000, &50);

    VaultFixture {
        env,
        admin,
        token_id,
        token,
        token_admin,
        oracle_id,
        oracle,
        adapter_id,
        adapter,
        vault_id,
        vault,
    }
}

/// Helper: 1 USDC = 10_000_000 stroops (7 decimals on Stellar).
const USDC: i128 = 10_000_000;

// =============================================================================
// Test 1: CAP-0084 W... MuxedAddress Routing & O(1) Share-Index Yield Accrual
// =============================================================================

#[test]
fn test_cap0084_muxed_w_address_routing_and_o1_yield_across_12_sub_accounts() {
    let fx = setup_fixture();
    let depositor = Address::generate(&fx.env);

    // Mint 100,000 USDC to depositor
    fx.token_admin.mint(&depositor, &(100_000 * USDC));

    // Deposit into 12 distinct CAP-0084 W... MuxedAddresses (IDs 1001..=1012)
    let mut total_deposited: i128 = 0;
    for i in 1u64..=12u64 {
        let muxed_id = 1000 + i;
        let amount = (i as i128) * 1_000 * USDC; // 1,000 to 12,000 USDC
        let w_addr: MuxedAddress = MuxedAddress::new(fx.vault_id.clone(), muxed_id);

        // Prove CAP-0084 W... MuxedContract strkey format on Protocol 30!
        let strkey = w_addr.to_strkey();
        let mut buf = [0u8; 128];
        let len = strkey.len() as usize;
        strkey.copy_into_slice(&mut buf[..len]);
        assert_eq!(buf[0], b'W', "CAP-0084 muxed contract address must start with 'W'");
        assert_eq!(w_addr.id(), Some(muxed_id));
        assert_eq!(w_addr.address(), fx.vault_id);

        let returned_id = fx.vault.deposit_muxed(&depositor, &w_addr, &amount);
        assert_eq!(returned_id, muxed_id);
        total_deposited += amount;
    }

    // Also test plain C... address (no muxed ID) routing cleanly to sub_account[0]
    let plain_vault_muxed: MuxedAddress = fx.vault_id.clone().into();
    assert_eq!(plain_vault_muxed.id(), None);
    let default_id = fx
        .vault
        .deposit_muxed(&depositor, &plain_vault_muxed, &(2_000 * USDC));
    assert_eq!(default_id, 0);
    total_deposited += 2_000 * USDC;

    // Verify 13 active sub-accounts (1001..=1012 + 0)
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 13);

    // Verify 90% swept to yield_adapter, 10% idle buffer retained
    let metrics = fx.vault.get_vault_metrics();
    assert_eq!(metrics.total_managed_assets, total_deposited);
    assert_eq!(metrics.idle_balance, total_deposited / 10);
    assert_eq!(metrics.deployed_principal, (total_deposited * 9) / 10);
    assert_eq!(metrics.share_price_ray, RAY);
    assert!(metrics.oracle_healthy);

    // Reject a W... muxed address pointing at a DIFFERENT contract
    let wrong_contract = Address::generate(&fx.env);
    let bad_w_addr = MuxedAddress::new(wrong_contract, 9999);
    let err = fx
        .vault
        .try_deposit_muxed(&depositor, &bad_w_addr, &(100 * USDC));
    assert_eq!(err, Err(Ok(Error::InvalidMuxedTarget)));

    // Simulate 10% yield accrued in the yield adapter and harvest ONCE in O(1) gas!
    let yield_profit = total_deposited / 10; // exact +10% across the entire vault
    fx.token_admin.mint(&fx.adapter_id, &yield_profit);
    fx.adapter.accrue_yield(&yield_profit);

    let harvested = fx.vault.harvest_yield();
    assert_eq!(harvested, yield_profit);

    // Global share price jumped from 1.00 RAY to 1.10 RAY in O(1)
    let expected_price = (RAY * 11) / 10;
    assert_eq!(fx.vault.get_share_price_ray(), expected_price);

    // Every single one of the 12 W... sub-accounts now has +10% redeemable value!
    for i in 1u64..=12u64 {
        let muxed_id = 1000 + i;
        let principal = (i as i128) * 1_000 * USDC;
        let expected_value = (principal * 11) / 10;
        assert_eq!(fx.vault.get_sub_account_value(&muxed_id), expected_value);
        assert_eq!(fx.vault.get_sub_account(&muxed_id).shares, principal);
    }
    assert_eq!(fx.vault.get_sub_account_value(&0), 2_200 * USDC);

    // Late depositor #13 deposits 1,100 USDC at share price 1.10 -> gets 1,000 USDC shares
    let late_w = MuxedAddress::new(fx.vault_id.clone(), 2001);
    fx.vault.deposit_muxed(&depositor, &late_w, &(1_100 * USDC));
    assert_eq!(fx.vault.get_sub_account(&2001).shares, 1_000 * USDC);
    assert_eq!(fx.vault.get_sub_account_value(&2001), 1_100 * USDC);
    // Earlier sub-account #1001 is completely undiluted
    assert_eq!(fx.vault.get_sub_account_value(&1001), 1_100 * USDC);
}

// =============================================================================
// Test 2: Circle CCTP Domain 27 Settlement Hook (Base Sepolia -> Stellar)
// =============================================================================

#[test]
fn test_cctp_domain_27_hook_settlement_base_sepolia_to_stellar() {
    let fx = setup_fixture();
    let cctp_forwarder = Address::generate(&fx.env);
    let rogue_relayer = Address::generate(&fx.env);

    // Allowlist the official CctpForwarder contract
    fx.vault.set_cctp_forwarder(&Some(cctp_forwarder.clone()));

    let base_sepolia_domain: u32 = 6; // Circle CCTP Domain 6 (Base Sepolia) -> Stellar Domain 27
    let evm_sender = BytesN::from_array(&fx.env, &[0xAB; 32]);
    let target_muxed_id: u64 = 27_000_042;
    let bridged_amount: i128 = 50_000 * USDC;

    // Unauthorized relayer MUST be rejected
    fx.token_admin.mint(&rogue_relayer, &bridged_amount);
    let rogue_res = fx.vault.try_on_cctp_receive(
        &rogue_relayer,
        &base_sepolia_domain,
        &evm_sender,
        &target_muxed_id,
        &bridged_amount,
    );
    assert_eq!(rogue_res, Err(Ok(Error::Unauthorized)));

    // Authorized CctpForwarder settles bridged USDC directly into sub_account[27_000_042]
    fx.token_admin.mint(&cctp_forwarder, &bridged_amount);
    let shares = fx.vault.on_cctp_receive(
        &cctp_forwarder,
        &base_sepolia_domain,
        &evm_sender,
        &target_muxed_id,
        &bridged_amount,
    );
    assert_eq!(shares, bridged_amount);
    assert_eq!(
        fx.vault.get_sub_account_value(&target_muxed_id),
        bridged_amount
    );

    // Auto-swept 90% into yield_adapter (45,000 USDC) with 10% (5,000 USDC) idle
    let metrics = fx.vault.get_vault_metrics();
    assert_eq!(metrics.deployed_principal, 45_000 * USDC);
    assert_eq!(metrics.idle_balance, 5_000 * USDC);
    assert_eq!(metrics.active_sub_accounts_count, 1);
}

// =============================================================================
// Test 3: Surplus-Verified Direct W... Reconciliation & Over-Credit Rejection
// =============================================================================

#[test]
fn test_surplus_verified_direct_muxed_reconciliation_and_exploit_rejection() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    let external_sender = Address::generate(&fx.env);
    let attacker = Address::generate(&fx.env);

    // Baseline normal deposit of 10,000 USDC
    fx.token_admin.mint(&alice, &(10_000 * USDC));
    fx.vault.deposit_for_id(&alice, &101, &(10_000 * USDC));

    // Zero unallocated surplus before direct SAC transfer
    assert_eq!(fx.vault.get_vault_metrics().unallocated_surplus, 0);

    // Attempt to fake-credit without real surplus -> REJECTED!
    let fake_credit = fx
        .vault
        .try_reconcile_direct_muxed(&fx.admin, &777, &(1 * USDC));
    assert_eq!(fake_credit, Err(Ok(Error::InsufficientUnallocatedSurplus)));

    // External institution sends 25,000 USDC directly via SAC transfer to vault's W... address
    let direct_amount = 25_000 * USDC;
    fx.token_admin.mint(&external_sender, &direct_amount);
    let w_target: MuxedAddress = MuxedAddress::new(fx.vault_id.clone(), 777);
    fx.token.transfer(&external_sender, &w_target, &direct_amount);

    // Vault telemetry immediately sees exact 25,000 USDC unallocated surplus
    assert_eq!(
        fx.vault.get_vault_metrics().unallocated_surplus,
        direct_amount
    );

    // Non-admin operator CANNOT reconcile
    let unauth = fx
        .vault
        .try_reconcile_direct_muxed(&attacker, &777, &direct_amount);
    assert_eq!(unauth, Err(Ok(Error::Unauthorized)));

    // Over-crediting by even 1 stroop above verified surplus MUST fail!
    let over_credit =
        fx.vault
            .try_reconcile_direct_muxed(&fx.admin, &777, &(direct_amount + 1));
    assert_eq!(over_credit, Err(Ok(Error::InsufficientUnallocatedSurplus)));

    // Exact reconciliation succeeds, credits sub_account[777], and sweeps excess to yield
    let minted = fx
        .vault
        .reconcile_direct_muxed(&fx.admin, &777, &direct_amount);
    assert_eq!(minted, direct_amount);
    assert_eq!(fx.vault.get_sub_account_value(&777), direct_amount);
    assert_eq!(fx.vault.get_vault_metrics().unallocated_surplus, 0);
    assert_eq!(
        fx.vault.get_vault_metrics().total_managed_assets,
        35_000 * USDC
    );

    // Replaying reconciliation a second time MUST fail (surplus is now 0)!
    let replay = fx.vault.try_reconcile_direct_muxed(&fx.admin, &777, &1);
    assert_eq!(replay, Err(Ok(Error::InsufficientUnallocatedSurplus)));
}

// =============================================================================
// Test 4: YieldBlox Oracle Circuit Breaker — Halts Sweep, Withdraws Stay Open!
// =============================================================================

#[test]
fn test_oracle_circuit_breaker_halts_sweep_while_keeping_withdraw_open() {
    let fx = setup_fixture();
    let treasury_user = Address::generate(&fx.env);
    let recipient = Address::generate(&fx.env);
    let sub_id: u64 = 8080;

    // Assign sub-account owner and deposit 20,000 USDC while oracle is healthy
    fx.vault.set_sub_account_owner(&sub_id, &treasury_user);
    fx.token_admin.mint(&treasury_user, &(30_000 * USDC));
    let w_addr = MuxedAddress::new(fx.vault_id.clone(), sub_id);
    fx.vault
        .deposit_muxed(&treasury_user, &w_addr, &(20_000 * USDC));

    // 18,000 USDC deployed in yield_adapter, 2,000 USDC idle
    assert_eq!(fx.vault.get_vault_metrics().deployed_principal, 18_000 * USDC);
    assert_eq!(fx.vault.get_vault_metrics().idle_balance, 2_000 * USDC);

    // Accrue and harvest 2,000 USDC yield (+10%) before the oracle event
    fx.token_admin.mint(&fx.adapter_id, &(2_000 * USDC));
    fx.adapter.accrue_yield(&(2_000 * USDC));
    fx.vault.harvest_yield();
    assert_eq!(fx.vault.get_sub_account_value(&sub_id), 22_000 * USDC);

    // === TRIP ORACLE CIRCUIT BREAKER (Simulated YieldBlox Oracle Manipulation / Depeg) ===
    fx.oracle.set_safe(&false);
    assert!(!fx.vault.get_vault_metrics().oracle_healthy);

    // 1. Explicit sweep_to_yield MUST halt with Error::OracleCircuitBreakerTripped!
    let sweep_err = fx.vault.try_sweep_to_yield();
    assert_eq!(sweep_err, Err(Ok(Error::OracleCircuitBreakerTripped)));

    // 2. New deposits still work safely, retaining 100% in idle buffer (no sweep!)
    let deployed_before = fx.vault.get_vault_metrics().deployed_principal;
    fx.vault
        .deposit_muxed(&treasury_user, &w_addr, &(10_000 * USDC));
    assert_eq!(
        fx.vault.get_vault_metrics().deployed_principal,
        deployed_before,
        "Auto-sweep must NOT deploy new funds while Oracle Circuit Breaker is tripped"
    );
    assert_eq!(fx.vault.get_sub_account_value(&sub_id), 32_000 * USDC);

    // 3. CRITICAL SAFETY INVARIANT: Full withdrawal (principal + yield, exceeding idle buffer!)
    //    MUST succeed even while Oracle Circuit Breaker is tripped!
    let full_balance = fx.vault.get_sub_account_value(&sub_id);
    assert_eq!(full_balance, 32_000 * USDC);
    let burned = fx
        .vault
        .withdraw(&sub_id, &recipient, &full_balance, &treasury_user);
    assert!(burned > 0);
    assert_eq!(fx.token.balance(&recipient), 32_000 * USDC);
    assert_eq!(fx.vault.get_sub_account_value(&sub_id), 0);
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 0);

    // 4. When oracle recovers, sweep_to_yield resumes cleanly!
    fx.oracle.set_safe(&true);
    let fresh_user = Address::generate(&fx.env);
    fx.token_admin.mint(&fresh_user, &(5_000 * USDC));
    // Temporarily raise reserve to 100% so deposit stays idle, then lower to 10% and sweep explicitly
    fx.vault.set_sweep_threshold_bps(&10_000);
    fx.vault.deposit_for_id(&fresh_user, &9090, &(5_000 * USDC));
    assert_eq!(fx.vault.get_vault_metrics().deployed_principal, 0);

    fx.vault.set_sweep_threshold_bps(&1_000);
    let swept = fx.vault.sweep_to_yield();
    assert_eq!(swept, 4_500 * USDC);
    assert_eq!(fx.vault.get_vault_metrics().deployed_principal, 4_500 * USDC);
}

// =============================================================================
// Test 5: Withdrawal Auth, Emergency Pause Escape Hatch & Admin Controls
// =============================================================================

#[test]
fn test_withdraw_authorization_and_admin_emergency_controls() {
    let fx = setup_fixture();
    let owner = Address::generate(&fx.env);
    let intruder = Address::generate(&fx.env);
    let recipient = Address::generate(&fx.env);

    // Double initialization must fail
    let reinit = fx.vault.try_initialize(
        &fx.admin,
        &fx.token_id,
        &fx.adapter_id,
        &fx.oracle_id,
        &1000,
        &50,
    );
    assert_eq!(reinit, Err(Ok(Error::AlreadyInitialized)));

    // Invalid bps > 10_000 rejected
    assert_eq!(
        fx.vault.try_set_sweep_threshold_bps(&10_001),
        Err(Ok(Error::InvalidConfig))
    );

    // First deposit into unowned sub-account 555 makes the depositor its owner
    fx.token_admin.mint(&owner, &(10_000 * USDC));
    fx.vault.deposit_for_id(&owner, &555, &(10_000 * USDC));

    // Intruder cannot withdraw
    assert_eq!(
        fx.vault
            .try_withdraw(&555, &intruder, &(1_000 * USDC), &intruder),
        Err(Ok(Error::Unauthorized))
    );

    // No admin step is needed before the depositor can withdraw
    assert_eq!(fx.vault.get_sub_account(&555).owner, Some(owner.clone()));

    // Emergency pause blocks deposits, sweeps, and harvests...
    fx.vault.set_paused(&true);
    assert_eq!(
        fx.vault.try_deposit_for_id(&owner, &555, &(100 * USDC)),
        Err(Ok(Error::VaultPaused))
    );
    assert_eq!(fx.vault.try_sweep_to_yield(), Err(Ok(Error::VaultPaused)));
    assert_eq!(fx.vault.try_harvest_yield(), Err(Ok(Error::VaultPaused)));

    // ...yet withdrawals STILL remain open as an unconditional exit hatch!
    fx.vault
        .withdraw(&555, &recipient, &(4_000 * USDC), &owner);
    assert_eq!(fx.token.balance(&recipient), 4_000 * USDC);
    assert_eq!(fx.vault.get_sub_account_value(&555), 6_000 * USDC);

    // Over-withdrawal rejected with InsufficientBalance
    assert_eq!(
        fx.vault
            .try_withdraw(&555, &recipient, &(6_000 * USDC + 1), &owner),
        Err(Ok(Error::InsufficientBalance))
    );

    // Admin can update oracle_guard and yield_adapter and unpause
    let new_oracle = fx.env.register(MockOracleGuard, ());
    let new_adapter = fx.env.register(MockYieldAdapter, ());
    fx.vault.update_oracle_guard(&new_oracle);
    fx.vault.update_yield_adapter(&new_adapter);
    fx.vault.set_paused(&false);

    let cfg = fx.vault.get_config();
    assert_eq!(cfg.oracle_guard, new_oracle);
    assert_eq!(cfg.yield_adapter, new_adapter);
    assert!(!cfg.paused);
}

// =============================================================================
// Test 6: 256-Bit Overflow-Safe Fixed-Point Math
// =============================================================================

#[test]
fn test_256bit_mul_div_overflow_safety() {
    // Values whose product exceeds u128::MAX (~3.4e38): 1e25 * 1e18 = 1e43
    let a: i128 = 10_000_000_000_000_000_000_000_000; // 1e25
    let b: i128 = RAY; // 1e18
    let d: i128 = 2_000_000_000_000_000_000_000_000; // 2e24

    // Exact result: (1e25 * 1e18) / 2e24 = 5 * 1e18 = 5 * RAY
    assert_eq!(mul_div_floor(a, b, d).unwrap(), 5 * RAY);
    assert_eq!(mul_div_ceil(a, b, d).unwrap(), 5 * RAY);

    // Non-exact division checks floor vs ceil rounding in 256-bit path
    let a_odd: i128 = a + 1;
    let floor_v = mul_div_floor(a_odd, b, d).unwrap();
    let ceil_v = mul_div_ceil(a_odd, b, d).unwrap();
    assert_eq!(floor_v, 5 * RAY);
    assert_eq!(ceil_v, 5 * RAY + 1);
}

// =============================================================================
// Test 7: Depositors Own Their Accounts Without Any Admin Step
// =============================================================================

#[test]
fn test_first_depositor_can_withdraw_without_admin() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    let bob = Address::generate(&fx.env);
    fx.token_admin.mint(&alice, &(1_000 * USDC));
    fx.token_admin.mint(&bob, &(1_000 * USDC));

    let w_addr = MuxedAddress::new(fx.vault_id.clone(), 42);
    fx.vault.deposit_muxed(&alice, &w_addr, &(1_000 * USDC));

    // A later payer tops the account up but does not take it over
    fx.vault.deposit_muxed(&bob, &w_addr, &(500 * USDC));
    assert_eq!(fx.vault.get_sub_account(&42).owner, Some(alice.clone()));
    assert_eq!(
        fx.vault.try_withdraw(&42, &bob, &(1 * USDC), &bob),
        Err(Ok(Error::Unauthorized))
    );

    fx.vault.withdraw(&42, &alice, &(1_500 * USDC), &alice);
    assert_eq!(fx.token.balance(&alice), 1_500 * USDC);

    // Ownership survives a full exit, so the ID cannot be taken over afterwards
    fx.vault.deposit_muxed(&bob, &w_addr, &(100 * USDC));
    assert_eq!(fx.vault.get_sub_account(&42).owner, Some(alice));
}

#[test]
fn test_registering_an_id_protects_it_from_other_payers() {
    let fx = setup_fixture();
    let owner = Address::generate(&fx.env);
    let payer = Address::generate(&fx.env);
    fx.token_admin.mint(&payer, &(100 * USDC));

    fx.vault.register_sub_account(&owner, &77);
    assert_eq!(
        fx.vault.try_register_sub_account(&payer, &77),
        Err(Ok(Error::SubAccountTaken))
    );

    fx.vault.deposit_for_id(&payer, &77, &(100 * USDC));
    assert_eq!(
        fx.vault.try_withdraw(&77, &payer, &(1 * USDC), &payer),
        Err(Ok(Error::Unauthorized))
    );
    fx.vault.withdraw(&77, &owner, &(100 * USDC), &owner);
    assert_eq!(fx.token.balance(&owner), 100 * USDC);
}

#[test]
fn test_funded_unowned_accounts_and_shared_id_zero_cannot_be_seized() {
    let fx = setup_fixture();
    let forwarder = Address::generate(&fx.env);
    let attacker = Address::generate(&fx.env);
    fx.token_admin.mint(&forwarder, &(1_000 * USDC));
    fx.token_admin.mint(&attacker, &(10 * USDC));

    // Bridged funds land in an account nobody owns yet
    fx.vault.set_cctp_forwarder(&Some(forwarder.clone()));
    let evm_sender = BytesN::from_array(&fx.env, &[0xCD; 32]);
    fx.vault
        .on_cctp_receive(&forwarder, &6, &evm_sender, &900, &(1_000 * USDC));
    assert_eq!(fx.vault.get_sub_account(&900).owner, None);

    // Neither a dust deposit nor registration may take it over
    fx.vault.deposit_for_id(&attacker, &900, &1);
    assert_eq!(fx.vault.get_sub_account(&900).owner, None);
    assert_eq!(
        fx.vault.try_register_sub_account(&attacker, &900),
        Err(Ok(Error::SubAccountTaken))
    );
    assert_eq!(
        fx.vault.try_withdraw(&900, &attacker, &1, &attacker),
        Err(Ok(Error::Unauthorized))
    );

    // ID 0 collects plain `C...` deposits from everyone, so nobody may own it
    fx.vault.deposit_for_id(&attacker, &0, &(1 * USDC));
    assert_eq!(fx.vault.get_sub_account(&0).owner, None);
    assert_eq!(
        fx.vault.try_register_sub_account(&attacker, &0),
        Err(Ok(Error::InvalidMuxedTarget))
    );
}

// =============================================================================
// Test 8: Exits Survive a Broken Oracle Contract
// =============================================================================

#[test]
fn test_withdraw_and_deposit_survive_a_failing_oracle_contract() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    fx.token_admin.mint(&alice, &(1_000 * USDC));
    fx.vault.deposit_for_id(&alice, &5, &(600 * USDC));

    // The token contract has no `is_safe`, so every guard call now fails
    fx.vault.update_oracle_guard(&fx.token_id);
    assert!(!fx.vault.get_vault_metrics().oracle_healthy);
    assert_eq!(
        fx.vault.try_sweep_to_yield(),
        Err(Ok(Error::OracleCircuitBreakerTripped))
    );

    fx.vault.deposit_for_id(&alice, &5, &(400 * USDC));
    fx.vault.withdraw(&5, &alice, &(1_000 * USDC), &alice);
    assert_eq!(fx.token.balance(&alice), 1_000 * USDC);
}

// =============================================================================
// Test 9: Funded Accounts Are Not Capped by One Ledger Entry
// =============================================================================

#[test]
fn test_vault_state_does_not_grow_with_the_number_of_accounts() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    fx.token_admin.mint(&alice, &(1_000 * USDC));

    let first_id = u64::MAX - 299;
    for i in 0..300u64 {
        fx.vault.deposit_for_id(&alice, &(first_id + i), &USDC);
    }
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 300);

    // Topping up does not double count; a full exit is counted once
    fx.vault.deposit_for_id(&alice, &first_id, &USDC);
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 300);
    fx.vault.withdraw(&first_id, &alice, &(2 * USDC), &alice);
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 299);

    // Config and VaultState are the only instance entries, whatever the account count
    fx.env.as_contract(&fx.vault_id, || {
        assert_eq!(fx.env.storage().instance().all().len(), 2);
    });
}
