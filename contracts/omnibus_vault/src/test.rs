#![cfg(test)]

extern crate std;

use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short,
    testutils::{storage::Instance as _, Address as _, Ledger as _, MockAuth, MockAuthInvoke, MuxedAddress as _},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, MuxedAddress,
};

use crate::{
    interfaces::SafetyReport,
    math::{mul_div_ceil, mul_div_floor},
    types::{Error, MAX_HOLD_SECS, MAX_OPEN_HOLDS, RAY},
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
    operator: Address,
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
    setup_fixture_with_oracle(None)
}

/// `oracle_override` replaces the working mock oracle, to test a broken one.
fn setup_fixture_with_oracle(
    oracle_override: Option<fn(&Env, &Address) -> Address>,
) -> VaultFixture<'static> {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let operator = Address::generate(&env);
    let token_issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_issuer);
    let token_id = sac.address();

    let oracle_id = env.register(MockOracleGuard, ());
    let adapter_id = env.register(MockYieldAdapter, ());
    let vault_id = env.register(OmnibusVault, ());

    let token = TokenClient::new(&env, &token_id);
    let token_admin = StellarAssetClient::new(&env, &token_id);
    let oracle = MockOracleGuardClient::new(&env, &oracle_id);
    let adapter = MockYieldAdapterClient::new(&env, &adapter_id);
    let vault = OmnibusVaultClient::new(&env, &vault_id);

    oracle.set_safe(&true);
    adapter.init(&token_id);

    let vault_oracle = oracle_override.map_or(oracle_id.clone(), |make| make(&env, &token_id));
    // 10% idle reserve buffer (1000 bps)
    vault.initialize(&admin, &operator, &token_id, &adapter_id, &vault_oracle, &1000);

    VaultFixture {
        env,
        admin,
        operator,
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

    // A plain C... address and ID 0 name no account, so nothing may be credited to them
    let plain_vault_muxed: MuxedAddress = fx.vault_id.clone().into();
    assert_eq!(plain_vault_muxed.id(), None);
    assert_eq!(
        fx.vault
            .try_deposit_muxed(&depositor, &plain_vault_muxed, &(2_000 * USDC)),
        Err(Ok(Error::InvalidMuxedTarget))
    );
    assert_eq!(
        fx.vault.try_deposit_for_id(&depositor, &0, &(2_000 * USDC)),
        Err(Ok(Error::InvalidMuxedTarget))
    );
    assert_eq!(fx.vault.get_vault_metrics().active_sub_accounts_count, 12);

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

    // Bridged money is refused while nobody owns the account, because nobody could withdraw it
    fx.token_admin.mint(&cctp_forwarder, &bridged_amount);
    assert_eq!(
        fx.vault.try_on_cctp_receive(
            &cctp_forwarder,
            &base_sepolia_domain,
            &evm_sender,
            &target_muxed_id,
            &bridged_amount,
        ),
        Err(Ok(Error::SubAccountUnclaimed))
    );
    let customer = Address::generate(&fx.env);
    fx.vault.register_sub_account(&customer, &target_muxed_id);

    // Authorized CctpForwarder settles bridged USDC directly into sub_account[27_000_042]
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
// Test 3: Plain W... Transfers Are Credited Once, And Only If The Money Arrived
// =============================================================================

#[test]
fn test_plain_transfers_are_credited_once_and_only_if_received() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    let sender = Address::generate(&fx.env);
    let tx = BytesN::from_array(&fx.env, &[7; 32]);

    fx.token_admin.mint(&alice, &(10_000 * USDC));
    fx.vault.deposit_for_id(&alice, &101, &(10_000 * USDC));

    // Nothing was sent, so nothing can be credited
    assert_eq!(
        fx.vault.try_credit_transfer(&777, &sender, &USDC, &tx, &0),
        Err(Ok(Error::InsufficientUnallocatedSurplus))
    );

    let amount = 25_000 * USDC;
    fx.token_admin.mint(&sender, &(2 * amount));
    let w_target = MuxedAddress::new(fx.vault_id.clone(), 777);
    fx.token.transfer(&sender, &w_target, &amount);
    assert_eq!(fx.vault.get_vault_metrics().unallocated_surplus, amount);

    // Not even one unit more than what arrived
    assert_eq!(
        fx.vault
            .try_credit_transfer(&777, &sender, &(amount + 1), &tx, &0),
        Err(Ok(Error::InsufficientUnallocatedSurplus))
    );

    assert!(!fx.vault.is_transfer_credited(&tx, &0));
    assert_eq!(
        fx.vault.credit_transfer(&777, &sender, &amount, &tx, &0),
        amount
    );
    assert!(fx.vault.is_transfer_credited(&tx, &0));
    assert_eq!(fx.vault.get_sub_account_value(&777), amount);
    assert_eq!(fx.vault.get_vault_metrics().unallocated_surplus, 0);

    // A second transfer is waiting. Reporting the first one again must not consume it.
    fx.token.transfer(&sender, &w_target, &amount);
    assert_eq!(
        fx.vault
            .try_credit_transfer(&777, &sender, &amount, &tx, &0),
        Err(Ok(Error::TransferAlreadyCredited))
    );
    fx.vault.credit_transfer(&777, &sender, &amount, &tx, &1);

    // The sender owns an account nobody had claimed
    fx.vault.withdraw(&777, &sender, &(2 * amount), &sender);
    assert_eq!(fx.token.balance(&sender), 2 * amount);
}

#[test]
fn test_plain_transfer_to_a_claimed_account_belongs_to_its_owner() {
    let fx = setup_fixture();
    let business = Address::generate(&fx.env);
    let payer = Address::generate(&fx.env);
    let tx = BytesN::from_array(&fx.env, &[9; 32]);
    fx.token_admin.mint(&payer, &(50 * USDC));

    fx.vault.register_sub_account(&business, &2024);
    fx.token.transfer(
        &payer,
        &MuxedAddress::new(fx.vault_id.clone(), 2024),
        &(50 * USDC),
    );
    fx.vault
        .credit_transfer(&2024, &payer, &(50 * USDC), &tx, &0);

    assert_eq!(
        fx.vault.try_withdraw(&2024, &payer, &USDC, &payer),
        Err(Ok(Error::Unauthorized))
    );
    fx.vault
        .withdraw(&2024, &business, &(50 * USDC), &business);
    assert_eq!(fx.token.balance(&business), 50 * USDC);
}

#[test]
#[should_panic(expected = "Auth")]
fn test_only_the_operator_can_credit_transfers() {
    let fx = setup_fixture();
    let sender = Address::generate(&fx.env);
    let tx = BytesN::from_array(&fx.env, &[1; 32]);
    fx.token_admin.mint(&sender, &USDC);
    fx.token
        .transfer(&sender, &MuxedAddress::new(fx.vault_id.clone(), 5), &USDC);

    // Signed by the admin instead of the operator
    fx.vault
        .mock_auths(&[MockAuth {
            address: &fx.admin,
            invoke: &MockAuthInvoke {
                contract: &fx.vault_id,
                fn_name: "credit_transfer",
                args: (5u64, sender.clone(), USDC, tx.clone(), 0u32).into_val(&fx.env),
                sub_invokes: &[],
            },
        }])
        .credit_transfer(&5, &sender, &USDC, &tx, &0);
}

// =============================================================================
// Test 4: Oracle Circuit Breaker — Halts Sweep, Withdraws Stay Open!
// =============================================================================

#[test]
fn test_oracle_circuit_breaker_halts_sweep_while_keeping_withdraw_open() {
    let fx = setup_fixture();
    let treasury_user = Address::generate(&fx.env);
    let recipient = Address::generate(&fx.env);
    let sub_id: u64 = 8080;

    // Claim the sub-account and deposit 20,000 USDC while oracle is healthy
    fx.vault.register_sub_account(&treasury_user, &sub_id);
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

    // === TRIP ORACLE CIRCUIT BREAKER (simulated price manipulation / depeg) ===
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
        &fx.operator,
        &fx.token_id,
        &fx.adapter_id,
        &fx.oracle_id,
        &1000,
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

    // Neither can the admin or the operator, even with their own valid signature
    for insider in [&fx.admin, &fx.operator] {
        assert_eq!(
            fx.vault.try_withdraw(&555, insider, &1, insider),
            Err(Ok(Error::Unauthorized))
        );
    }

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

    // The admin can change the operator and unpause; the contracts stay the same
    let new_operator = Address::generate(&fx.env);
    fx.vault.set_operator(&new_operator);
    fx.vault.set_paused(&false);

    let cfg = fx.vault.get_config();
    assert_eq!(cfg.operator, new_operator);
    assert_eq!(cfg.oracle_guard, fx.oracle_id);
    assert_eq!(cfg.yield_adapter, fx.adapter_id);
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
fn test_id_zero_cannot_be_claimed() {
    let fx = setup_fixture();
    let anyone = Address::generate(&fx.env);
    assert_eq!(
        fx.vault.try_register_sub_account(&anyone, &0),
        Err(Ok(Error::InvalidMuxedTarget))
    );
}

#[test]
fn test_new_deposits_get_no_share_of_earlier_yield() {
    let fx = setup_fixture();
    let alice = Address::generate(&fx.env);
    let late = Address::generate(&fx.env);
    fx.token_admin.mint(&alice, &(1_000 * USDC));
    fx.token_admin.mint(&late, &(1_000 * USDC));
    fx.vault.deposit_for_id(&alice, &1, &(1_000 * USDC));

    // 100 USDC was earned but nobody has harvested it yet
    fx.token_admin.mint(&fx.adapter_id, &(100 * USDC));
    fx.adapter.accrue_yield(&(100 * USDC));

    fx.vault.deposit_for_id(&late, &2, &(1_000 * USDC));
    assert_eq!(fx.vault.get_sub_account_value(&1), 1_100 * USDC);
    let late_value = fx.vault.get_sub_account_value(&2);
    assert!(late_value <= 1_000 * USDC && late_value >= 1_000 * USDC - 2);
}

#[test]
fn test_leftover_yield_cannot_inflate_a_dust_share() {
    let fx = setup_fixture();
    let attacker = Address::generate(&fx.env);
    let victim = Address::generate(&fx.env);
    fx.token_admin.mint(&attacker, &USDC);
    fx.token_admin.mint(&victim, &(100 * USDC));

    // Yield is left in the adapter and the only share in the vault is worth one unit
    fx.token_admin.mint(&fx.adapter_id, &(30 * USDC));
    fx.adapter.accrue_yield(&(30 * USDC));
    fx.vault.deposit_for_id(&attacker, &1, &1);
    assert_eq!(fx.vault.harvest_yield(), 0);

    fx.vault.deposit_for_id(&victim, &2, &(100 * USDC));
    assert_eq!(fx.vault.get_sub_account_value(&2), 100 * USDC);
}

// =============================================================================
// Test 8: Exits Survive a Broken Oracle Contract
// =============================================================================

#[test]
fn test_withdraw_and_deposit_survive_a_failing_oracle_contract() {
    // The token contract has no `is_safe`, so every guard call fails
    let fx = setup_fixture_with_oracle(Some(|_, token| token.clone()));
    let alice = Address::generate(&fx.env);
    fx.token_admin.mint(&alice, &(1_000 * USDC));
    fx.vault.deposit_for_id(&alice, &5, &(600 * USDC));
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

// =============================================================================
// Holds
// =============================================================================

/// An owner with 100 USDC in account 7, plus a shop.
fn setup_hold_fixture() -> (VaultFixture<'static>, Address, Address) {
    let fx = setup_fixture();
    fx.env.ledger().set_timestamp(1_800_000_000);
    let owner = Address::generate(&fx.env);
    let shop = Address::generate(&fx.env);
    fx.token_admin.mint(&owner, &(100 * USDC));
    fx.vault.deposit_for_id(&owner, &7, &(100 * USDC));
    (fx, owner, shop)
}

#[test]
fn test_hold_reserves_only_the_approved_amount() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    fx.vault.place_hold(&7, &owner, &shop, &1, &(30 * USDC), &soon);

    assert_eq!(fx.vault.get_holds(&7).len(), 1);
    assert_eq!(fx.vault.get_available(&7), 70 * USDC);
    assert_eq!(fx.vault.get_sub_account_value(&7), 100 * USDC);
    assert_eq!(
        fx.vault.try_withdraw(&7, &owner, &(70 * USDC + 1), &owner),
        Err(Ok(Error::FundsOnHold))
    );
    fx.vault.withdraw(&7, &owner, &(70 * USDC), &owner);
    assert_eq!(fx.token.balance(&owner), 70 * USDC);

    // The shop can still be paid in full, and only once
    assert_eq!(
        fx.vault.collect_hold(&shop, &7, &1, &(30 * USDC), &shop),
        30 * USDC
    );
    assert_eq!(fx.token.balance(&shop), 30 * USDC);
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &1, &shop),
        Err(Ok(Error::HoldNotFound))
    );
}

#[test]
fn test_platform_cannot_take_more_than_the_hold() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &(1 * USDC), &shop),
        Err(Ok(Error::HoldNotFound))
    );
    fx.vault.place_hold(&7, &owner, &shop, &1, &(30 * USDC), &soon);

    for wrong in [0, -1, 30 * USDC + 1] {
        assert_eq!(
            fx.vault.try_collect_hold(&shop, &7, &1, &wrong, &shop),
            Err(Ok(Error::InvalidAmount))
        );
    }
    // Another platform cannot use this hold
    let other = Address::generate(&fx.env);
    assert_eq!(
        fx.vault.try_collect_hold(&other, &7, &1, &(1 * USDC), &other),
        Err(Ok(Error::HoldNotFound))
    );
    // The shop cannot withdraw like an owner
    assert_eq!(
        fx.vault.try_withdraw(&7, &shop, &(1 * USDC), &shop),
        Err(Ok(Error::Unauthorized))
    );

    // A failed attempt leaves the hold in place; a smaller collection frees the rest
    fx.vault.collect_hold(&shop, &7, &1, &(20 * USDC), &shop);
    assert_eq!(fx.token.balance(&shop), 20 * USDC);
    assert_eq!(fx.vault.get_available(&7), 80 * USDC);
}

#[test]
fn test_hold_ends_by_itself_when_it_expires() {
    let (fx, owner, shop) = setup_hold_fixture();
    let expires_at = fx.env.ledger().timestamp() + 3_600;
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(100 * USDC), &expires_at);
    fx.env.ledger().set_timestamp(expires_at - 1);
    assert_eq!(
        fx.vault.try_withdraw(&7, &owner, &(1 * USDC), &owner),
        Err(Ok(Error::FundsOnHold))
    );

    fx.env.ledger().set_timestamp(expires_at);
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &(1 * USDC), &shop),
        Err(Ok(Error::HoldNotFound))
    );
    assert_eq!(fx.vault.get_holds(&7).len(), 0);
    fx.vault.withdraw(&7, &owner, &(100 * USDC), &owner);
    assert_eq!(fx.token.balance(&owner), 100 * USDC);
}

#[test]
fn test_platform_can_release_a_hold_early() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    fx.vault.place_hold(&7, &owner, &shop, &1, &(60 * USDC), &soon);
    assert_eq!(
        fx.vault.try_release_hold(&owner, &7, &1),
        Err(Ok(Error::HoldNotFound))
    );
    fx.vault.release_hold(&shop, &7, &1);
    assert_eq!(fx.vault.get_available(&7), 100 * USDC);
    // The same order can be approved again
    fx.vault.place_hold(&7, &owner, &shop, &1, &(10 * USDC), &soon);
    assert_eq!(fx.vault.get_available(&7), 90 * USDC);
}

#[test]
fn test_hold_limits() {
    let (fx, owner, shop) = setup_hold_fixture();
    let now = fx.env.ledger().timestamp();
    let soon = now + 3_600;
    let place = |who: &Address, order: u64, amount: i128, at: u64| {
        fx.vault.try_place_hold(&7, who, &shop, &order, &amount, &at)
    };
    assert_eq!(place(&shop, 1, USDC, soon), Err(Ok(Error::Unauthorized)));
    assert_eq!(place(&owner, 1, 0, soon), Err(Ok(Error::InvalidAmount)));
    assert_eq!(place(&owner, 1, USDC, now), Err(Ok(Error::InvalidHold)));
    assert_eq!(
        place(&owner, 1, USDC, now + MAX_HOLD_SECS + 1),
        Err(Ok(Error::InvalidHold))
    );
    assert_eq!(
        place(&owner, 1, 100 * USDC + 1, soon),
        Err(Ok(Error::InsufficientBalance))
    );

    // Holds add up and can never exceed the balance
    assert_eq!(place(&owner, 1, 95 * USDC, soon), Ok(Ok(())));
    assert_eq!(place(&owner, 1, USDC, soon), Err(Ok(Error::InvalidHold)));
    assert_eq!(
        place(&owner, 2, 6 * USDC, soon),
        Err(Ok(Error::InsufficientBalance))
    );
    fx.vault.release_hold(&shop, &7, &1);

    for order in 0..MAX_OPEN_HOLDS as u64 {
        assert_eq!(place(&owner, order, USDC, soon), Ok(Ok(())));
    }
    assert_eq!(place(&owner, 99, USDC, soon), Err(Ok(Error::TooManyHolds)));
    // Expired holds make room without anyone cleaning up
    fx.env.ledger().set_timestamp(soon);
    assert_eq!(place(&owner, 99, USDC, soon + 60), Ok(Ok(())));
    assert_eq!(fx.vault.get_holds(&7).len(), 1);
}

#[test]
fn test_holds_earn_yield_and_can_be_collected_while_paused_or_tripped() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    fx.vault.place_hold(&7, &owner, &shop, &1, &(100 * USDC), &soon);
    fx.token_admin.mint(&fx.adapter_id, &(10 * USDC));
    fx.adapter.accrue_yield(&(10 * USDC));
    fx.vault.harvest_yield();
    // The yield on the held money belongs to the owner and is free
    assert_eq!(fx.vault.get_available(&7), 10 * USDC);

    fx.vault.set_paused(&true);
    fx.oracle.set_safe(&false);
    fx.vault.collect_hold(&shop, &7, &1, &(100 * USDC), &shop);
    assert_eq!(fx.token.balance(&shop), 100 * USDC);
    fx.vault.withdraw(&7, &owner, &(10 * USDC), &owner);
    assert_eq!(fx.token.balance(&fx.vault_id), 0);
}

#[test]
fn test_rounding_cannot_block_a_collection() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    // An uneven share price makes withdrawals round
    let other = Address::generate(&fx.env);
    fx.token_admin.mint(&other, &(33 * USDC));
    fx.vault.deposit_for_id(&other, &8, &(33 * USDC));
    fx.token_admin.mint(&fx.adapter_id, &7_777_777);
    fx.adapter.accrue_yield(&7_777_777);
    fx.vault.harvest_yield();

    let hold = 30 * USDC + 1;
    fx.vault.place_hold(&7, &owner, &shop, &1, &hold, &soon);
    for _ in 0..20 {
        fx.vault.withdraw(&7, &owner, &1_234_567, &owner);
    }
    let rest = fx.vault.get_available(&7);
    fx.vault.withdraw(&7, &owner, &rest, &owner);
    let paid = fx.vault.collect_hold(&shop, &7, &1, &hold, &shop);
    assert!(paid == hold || paid == hold - 1, "paid {paid} of {hold}");
}

#[test]
fn test_only_the_right_signatures_move_held_money() {
    let (fx, owner, shop) = setup_hold_fixture();
    let soon = fx.env.ledger().timestamp() + 3_600;
    fx.vault.place_hold(&7, &owner, &shop, &1, &(30 * USDC), &soon);

    // Nobody signs: neither a new hold nor a collection goes through
    fx.env.set_auths(&[]);
    assert!(fx
        .vault
        .try_place_hold(&7, &owner, &shop, &2, &(1 * USDC), &soon)
        .is_err());
    assert!(fx
        .vault
        .try_collect_hold(&shop, &7, &1, &(1 * USDC), &shop)
        .is_err());
    assert!(fx.vault.try_release_hold(&shop, &7, &1).is_err());
    assert_eq!(fx.vault.get_available(&7), 70 * USDC);
}
