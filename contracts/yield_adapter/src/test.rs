#![cfg(test)]

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, IntoVal, Map, Vec,
};

#[contract]
pub struct MockBlendPool;

#[contracttype]
#[derive(Clone)]
enum PoolKey {
    BTokens(Address),
    BRate,
}

/// Index of the asset's reserve in the mock pool. Not 0, so a wrong lookup is noticed.
const RESERVE_INDEX: u32 = 3;

/// Keeps bTokens and rounds like Blend v2: supplying mints rounded down, withdrawing burns
/// rounded up, and asking for more than the position pays out the whole position.
#[contractimpl]
impl MockBlendPool {
    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        spender.require_auth();
        let pool_addr = env.current_contract_address();
        let store = env.storage().instance();
        let rate = Self::b_rate(env.clone());

        for req in requests.iter() {
            let token_client = TokenClient::new(&env, &req.address);
            let key = PoolKey::BTokens(from.clone());
            let held: i128 = store.get(&key).unwrap_or(0);

            if req.request_type == BLEND_REQ_SUPPLY {
                token_client.transfer(&spender, &pool_addr, &req.amount);
                store.set(&key, &(held + req.amount * BLEND_RATE_SCALE / rate));
            } else if req.request_type == BLEND_REQ_WITHDRAW {
                let mut burn = (req.amount * BLEND_RATE_SCALE + rate - 1) / rate;
                let mut paid = req.amount;
                if burn > held {
                    burn = held;
                    paid = held * rate / BLEND_RATE_SCALE;
                }
                token_client.transfer(&pool_addr, &to, &paid);
                store.set(&key, &(held - burn));
            } else {
                panic!("unexpected request type");
            }
        }
        Self::get_positions(env, from)
    }

    pub fn get_positions(env: Env, address: Address) -> Positions {
        let held: i128 = env
            .storage()
            .instance()
            .get(&PoolKey::BTokens(address))
            .unwrap_or(0);
        let mut supply = Map::new(&env);
        supply.set(RESERVE_INDEX, held);
        Positions {
            collateral: Map::new(&env),
            liabilities: Map::new(&env),
            supply,
        }
    }

    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        Reserve {
            asset,
            config: ReserveConfig {
                c_factor: 0,
                decimals: 7,
                enabled: true,
                index: RESERVE_INDEX,
                l_factor: 0,
                max_util: 0,
                r_base: 0,
                r_one: 0,
                r_three: 0,
                r_two: 0,
                reactivity: 0,
                supply_cap: 0,
                util: 0,
            },
            data: ReserveData {
                b_rate: Self::b_rate(env.clone()),
                b_supply: 0,
                backstop_credit: 0,
                d_rate: 0,
                d_supply: 0,
                ir_mod: 0,
                last_time: 0,
            },
            scalar: 10_000_000,
        }
    }

    pub fn b_rate(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&PoolKey::BRate)
            .unwrap_or(BLEND_RATE_SCALE)
    }

    pub fn set_b_rate(env: Env, rate: i128) {
        env.storage().instance().set(&PoolKey::BRate, &rate);
    }
}

struct TestFixture<'a> {
    env: &'a Env,
    admin: Address,
    vault: Address,
    funder: Address,
    token: TokenClient<'a>,
    token_admin: StellarAssetClient<'a>,
    blend_pool: MockBlendPoolClient<'a>,
    adapter: YieldAdapterContractClient<'a>,
}

fn setup<'a>(env: &'a Env, apy_bps: u32) -> TestFixture<'a> {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(env);
    let vault = Address::generate(env);
    let funder = Address::generate(env);
    let token_issuer = Address::generate(env);

    let token_contract = env.register_stellar_asset_contract_v2(token_issuer);
    let token_id = token_contract.address();
    let token = TokenClient::new(env, &token_id);
    let token_admin = StellarAssetClient::new(env, &token_id);

    let blend_pool_id = env.register(MockBlendPool, ());
    let blend_pool = MockBlendPoolClient::new(env, &blend_pool_id);

    let adapter_id = env.register(YieldAdapterContract, ());
    let adapter = YieldAdapterContractClient::new(env, &adapter_id);

    adapter.initialize(&admin, &vault, &token_id, &blend_pool_id, &apy_bps);

    // Mint 10,000,000 USDC (7 decimals = 100_000_000_000_000 stroops) to vault & funder
    token_admin.mint(&vault, &100_000_000_000_000);
    token_admin.mint(&funder, &100_000_000_000_000);

    TestFixture {
        env,
        admin,
        vault,
        funder,
        token,
        token_admin,
        blend_pool,
        adapter,
    }
}

#[test]
fn test_time_weighted_apy_accrual_and_harvest() {
    let env = Env::default();
    // 6.45% APY = 645 bps
    let f = setup(&env, 645);
    let start_ts = f.env.ledger().timestamp();

    // Fund reserve with 100,000 USDC
    let reserve_amt: i128 = 100_000 * 10_000_000;
    f.adapter.fund_yield_reserve(&f.funder, &reserve_amt);
    assert_eq!(f.adapter.yield_reserve(), reserve_amt);

    // Deposit 1,000,000 USDC from vault
    let deposit_amt: i128 = 1_000_000 * 10_000_000;
    let deposited = f.adapter.deposit(&f.vault, &deposit_amt);
    assert_eq!(deposited, deposit_amt);
    assert_eq!(f.adapter.total_managed_assets(), deposit_amt);

    // Advance exactly 1 full year (31_536_000 seconds)
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);

    // Expected exact yield = 1_000_000 * 6.45% = 64_500 USDC
    let expected_year_yield: i128 = 64_500 * 10_000_000;
    assert_eq!(
        f.adapter.total_managed_assets(),
        deposit_amt + expected_year_yield
    );

    let info = f.adapter.get_strategy_info();
    assert_eq!(info.apy_bps, 645);
    assert_eq!(info.principal, deposit_amt);
    assert_eq!(info.accrued_yield, expected_year_yield);
    assert_eq!(info.last_harvest_ts, start_ts);
    assert_eq!(info.target_pool, f.blend_pool.address);

    // Harvest realizes yield and updates last_harvest_ts
    let harvested = f.adapter.harvest();
    assert_eq!(harvested, expected_year_yield);
    assert_eq!(
        f.adapter.get_strategy_info().last_harvest_ts,
        start_ts + SECONDS_PER_YEAR as u64
    );

    // Second immediate harvest returns 0
    assert_eq!(f.adapter.harvest(), 0);

    // Advance another 182.5 days (half a year = 15_768_000 seconds)
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64 + 15_768_000);
    let expected_half_year_yield = expected_year_yield / 2;
    let harvested2 = f.adapter.harvest();
    assert_eq!(harvested2, expected_half_year_yield);
    assert_eq!(
        f.adapter.total_managed_assets(),
        deposit_amt + expected_year_yield + expected_half_year_yield
    );
}

#[test]
fn test_partial_and_full_withdrawals_pay_real_reserve_backed_yield() {
    let env = Env::default();
    let f = setup(&env, 645);
    let start_ts = f.env.ledger().timestamp();

    let deposit_amt: i128 = 1_000_000 * 10_000_000;
    let reserve_amt: i128 = 100_000 * 10_000_000;
    let initial_vault_balance = f.token.balance(&f.vault);

    f.adapter.fund_yield_reserve(&f.funder, &reserve_amt);
    f.adapter.deposit(&f.vault, &deposit_amt);
    assert_eq!(f.token.balance(&f.vault), initial_vault_balance - deposit_amt);

    // Advance 1 year -> 64,500 USDC accrued yield
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);
    let expected_yield: i128 = 64_500 * 10_000_000;

    // 1. Partial withdrawal (30,000 USDC, less than accrued yield -> comes purely from yield)
    let partial1: i128 = 30_000 * 10_000_000;
    assert_eq!(f.adapter.withdraw(&f.vault, &partial1), partial1);
    let info1 = f.adapter.get_strategy_info();
    assert_eq!(info1.principal, deposit_amt);
    assert_eq!(info1.accrued_yield, expected_yield - partial1);
    assert_eq!(f.adapter.yield_reserve(), reserve_amt - partial1);

    // 2. Partial withdrawal (200,000 USDC -> consumes remaining 34,500 yield + 165,500 principal)
    let partial2: i128 = 200_000 * 10_000_000;
    assert_eq!(f.adapter.withdraw(&f.vault, &partial2), partial2);
    let info2 = f.adapter.get_strategy_info();
    let remaining_yield = expected_yield - partial1;
    let expected_principal_after = deposit_amt - (partial2 - remaining_yield);
    assert_eq!(info2.accrued_yield, 0);
    assert_eq!(info2.principal, expected_principal_after);
    assert_eq!(f.adapter.yield_reserve(), reserve_amt - expected_yield);

    // 3. Full withdrawal of remaining managed balance
    let remaining = f.adapter.total_managed_assets();
    assert_eq!(remaining, expected_principal_after);
    assert_eq!(f.adapter.withdraw(&f.vault, &remaining), remaining);
    assert_eq!(f.adapter.total_managed_assets(), 0);

    // Vault received back exact original principal + full 64,500 USDC real Testnet yield!
    assert_eq!(
        f.token.balance(&f.vault),
        initial_vault_balance + expected_yield
    );
}

#[test]
fn test_unfunded_yield_withdrawal_rejected_cleanly() {
    let env = Env::default();
    let f = setup(&env, 645);
    let start_ts = f.env.ledger().timestamp();

    let deposit_amt: i128 = 1_000_000 * 10_000_000;
    f.adapter.deposit(&f.vault, &deposit_amt);

    // Advance 1 year without funding yield reserve
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);
    let total = f.adapter.total_managed_assets();
    assert!(total > deposit_amt);

    // Trying to withdraw principal + unfunded yield returns InsufficientYieldReserve
    let res = f.adapter.try_withdraw(&f.vault, &total);
    assert_eq!(res, Err(Ok(YieldAdapterError::InsufficientYieldReserve)));

    // Harvest credits nothing that could not be paid out
    assert_eq!(f.adapter.harvest(), 0);

    // Trying to withdraw more than total managed returns InsufficientBalance
    let over = f.adapter.try_withdraw(&f.vault, &(total + 1));
    assert_eq!(over, Err(Ok(YieldAdapterError::InsufficientBalance)));
}

#[test]
fn test_apy_update_checkpoints_prior_accrual() {
    let env = Env::default();
    let f = setup(&env, 1_000); // 10% APY
    let start_ts = f.env.ledger().timestamp();

    let deposit_amt: i128 = 100_000 * 10_000_000;
    f.adapter
        .fund_yield_reserve(&f.funder, &(10_000 * 10_000_000));
    f.adapter.deposit(&f.vault, &deposit_amt);

    // Half year at 10% APY -> 5,000 USDC
    let half_year = (SECONDS_PER_YEAR / 2) as u64;
    f.env.ledger().set_timestamp(start_ts + half_year);
    f.adapter.set_apy_bps(&400); // Change to 4% APY

    // Second half year at 4% APY -> 2,000 USDC
    f.env.ledger().set_timestamp(start_ts + SECONDS_PER_YEAR as u64);

    let harvested = f.adapter.harvest();
    assert_eq!(harvested, 7_000 * 10_000_000);
}

#[test]
fn test_blend_mode_credits_only_what_the_pool_earned() {
    let env = Env::default();
    let f = setup(&env, 645);
    let start_ts = f.env.ledger().timestamp();
    let usdc: i128 = 10_000_000;
    let before = f.token.balance(&f.vault);
    f.adapter.set_blend_mode(&true, &false);

    f.adapter.deposit(&f.vault, &(500_000 * usdc));
    assert_eq!(f.token.balance(&f.adapter.address), 0);
    assert_eq!(f.token.balance(&f.blend_pool.address), 500_000 * usdc);

    // Time alone earns nothing: the fixed rate does not apply in Blend mode
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);
    assert_eq!(f.adapter.harvest(), 0);
    let info = f.adapter.get_strategy_info();
    assert!(info.blend_live);
    assert_eq!((info.apy_bps, info.accrued_yield), (0, 0));

    // Borrowers pay 4% interest
    f.token_admin.mint(&f.blend_pool.address, &(20_000 * usdc));
    f.blend_pool.set_b_rate(&(BLEND_RATE_SCALE * 104 / 100));
    assert_eq!(f.adapter.total_managed_assets(), 520_000 * usdc);
    assert_eq!(f.adapter.get_strategy_info().accrued_yield, 20_000 * usdc);
    assert_eq!(f.adapter.harvest(), 20_000 * usdc);
    assert_eq!(f.adapter.harvest(), 0);

    // Partial, then full exit. The partial one is rounded against us by a single unit.
    f.adapter.fund_yield_reserve(&f.funder, &10);
    f.adapter.withdraw(&f.vault, &(120_000 * usdc));
    assert_eq!(f.adapter.harvest(), 0);
    f.adapter.withdraw(&f.vault, &(400_000 * usdc));
    assert_eq!(f.token.balance(&f.vault), before + 20_000 * usdc);
    assert_eq!(f.adapter.yield_reserve(), 9);
    assert_eq!(f.adapter.total_managed_assets(), 0);
}

#[test]
fn test_blend_rounding_is_covered_by_the_reserve() {
    let env = Env::default();
    let f = setup(&env, 0);
    let before = f.token.balance(&f.vault);
    f.adapter.set_blend_mode(&true, &false);
    // Near the live Testnet pool's rate, where one bToken is worth about 3.5 units
    f.blend_pool.set_b_rate(&3_499_654_446_180);

    let amount: i128 = 900_000_000;
    f.adapter.deposit(&f.vault, &amount);
    let shortfall = amount - f.adapter.total_managed_assets();
    assert!(shortfall > 0 && shortfall < 5);
    assert_eq!(f.adapter.harvest(), 0);

    // Without a reserve, an immediate full exit cannot be paid exactly
    assert_eq!(
        f.adapter.try_withdraw(&f.vault, &amount),
        Err(Ok(YieldAdapterError::InsufficientYieldReserve))
    );

    f.adapter.fund_yield_reserve(&f.funder, &100);
    f.adapter.withdraw(&f.vault, &amount);
    assert_eq!(f.token.balance(&f.vault), before);
    assert_eq!(f.adapter.yield_reserve(), 100 - shortfall);
}

#[test]
fn test_blend_loss_is_never_reported_as_yield() {
    let env = Env::default();
    let f = setup(&env, 645);
    f.adapter.set_blend_mode(&true, &false);
    f.adapter.deposit(&f.vault, &1_000_000);

    f.blend_pool.set_b_rate(&(BLEND_RATE_SCALE * 9 / 10));
    assert_eq!(f.adapter.total_managed_assets(), 900_000);
    assert_eq!(f.adapter.harvest(), 0);

    // Recovering to the old value is not yield either
    f.blend_pool.set_b_rate(&BLEND_RATE_SCALE);
    assert_eq!(f.adapter.harvest(), 0);
}

#[test]
#[should_panic]
fn test_unauthorized_caller_cannot_deposit() {
    let env = Env::default();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(&env);
    let vault = Address::generate(&env);
    let attacker = Address::generate(&env);
    let issuer = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(issuer).address();
    let pool_id = env.register(MockBlendPool, ());
    let adapter_id = env.register(YieldAdapterContract, ());
    let adapter = YieldAdapterContractClient::new(&env, &adapter_id);

    adapter.initialize(&admin, &vault, &token_id, &pool_id, &645);

    // Only attacker signs — vault did NOT authorize, so deposit must panic!
    adapter
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &adapter_id,
                fn_name: "deposit",
                args: (attacker.clone(), 1_000i128).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .deposit(&attacker, &1_000);
}

#[test]
#[should_panic]
fn test_unauthorized_caller_cannot_withdraw() {
    let env = Env::default();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(&env);
    let vault = Address::generate(&env);
    let attacker = Address::generate(&env);
    let issuer = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(issuer).address();
    let pool_id = env.register(MockBlendPool, ());
    let adapter_id = env.register(YieldAdapterContract, ());
    let adapter = YieldAdapterContractClient::new(&env, &adapter_id);

    adapter.initialize(&admin, &vault, &token_id, &pool_id, &645);

    // No vault auth -> must panic
    adapter.withdraw(&attacker, &1_000);
}

#[test]
#[should_panic]
fn test_unauthorized_caller_cannot_harvest() {
    let env = Env::default();
    env.ledger().set_timestamp(1_770_000_000);

    let admin = Address::generate(&env);
    let vault = Address::generate(&env);
    let issuer = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract_v2(issuer).address();
    let pool_id = env.register(MockBlendPool, ());
    let adapter_id = env.register(YieldAdapterContract, ());
    let adapter = YieldAdapterContractClient::new(&env, &adapter_id);

    adapter.initialize(&admin, &vault, &token_id, &pool_id, &645);

    // No vault auth -> must panic
    adapter.harvest();
}

#[test]
fn test_double_initialize_and_invalid_amount_rejected() {
    let env = Env::default();
    let f = setup(&env, 645);

    let dup = f.adapter.try_initialize(
        &f.admin,
        &f.vault,
        &f.token.address,
        &f.blend_pool.address,
        &645,
    );
    assert_eq!(dup, Err(Ok(YieldAdapterError::AlreadyInitialized)));

    assert_eq!(
        f.adapter.try_deposit(&f.vault, &0),
        Err(Ok(YieldAdapterError::InvalidAmount))
    );
    assert_eq!(
        f.adapter.try_withdraw(&f.vault, &-10),
        Err(Ok(YieldAdapterError::InvalidAmount))
    );
    assert_eq!(
        f.adapter.try_fund_yield_reserve(&f.funder, &0),
        Err(Ok(YieldAdapterError::InvalidAmount))
    );
}

#[test]
fn test_principal_can_exit_when_yield_exceeds_the_reserve() {
    let env = Env::default();
    let f = setup(&env, 1_000); // 10% APY
    let start_ts = f.env.ledger().timestamp();
    let usdc: i128 = 10_000_000;
    let before = f.token.balance(&f.vault);

    // Reserve covers only 2,000 of the 10,000 USDC that will accrue
    f.adapter.fund_yield_reserve(&f.funder, &(2_000 * usdc));
    f.adapter.deposit(&f.vault, &(100_000 * usdc));
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);

    // Only the funded part is credited, and only once
    assert_eq!(f.adapter.harvest(), 2_000 * usdc);
    assert_eq!(f.adapter.harvest(), 0);

    // Everything credited so far (principal + funded yield) can leave
    f.adapter.withdraw(&f.vault, &(60_000 * usdc));
    f.adapter.withdraw(&f.vault, &(42_000 * usdc));
    assert_eq!(f.token.balance(&f.vault), before + 2_000 * usdc);

    // Topping the reserve up releases the yield that was still pending
    f.adapter.fund_yield_reserve(&f.funder, &(8_000 * usdc));
    assert_eq!(f.adapter.harvest(), 8_000 * usdc);
    f.adapter.withdraw(&f.vault, &(8_000 * usdc));
    assert_eq!(f.token.balance(&f.vault), before + 10_000 * usdc);
    assert_eq!(f.adapter.total_managed_assets(), 0);
}

#[test]
fn test_harvest_stays_backed_after_withdrawing_unharvested_yield() {
    let env = Env::default();
    let f = setup(&env, 1_000);
    let start_ts = f.env.ledger().timestamp();
    let usdc: i128 = 10_000_000;

    f.adapter.fund_yield_reserve(&f.funder, &(10_000 * usdc));
    f.adapter.deposit(&f.vault, &(100_000 * usdc));
    f.env
        .ledger()
        .set_timestamp(start_ts + SECONDS_PER_YEAR as u64);

    // The vault redeems principal before harvesting; the adapter pays it out of yield
    f.adapter.withdraw(&f.vault, &(4_000 * usdc));
    assert_eq!(f.adapter.harvest(), 10_000 * usdc);

    // 100,000 - 4,000 + 10,000 is owed, and all of it is payable
    assert_eq!(f.adapter.total_managed_assets(), 106_000 * usdc);
    f.adapter.withdraw(&f.vault, &(106_000 * usdc));
    assert_eq!(f.adapter.total_managed_assets(), 0);
}

#[test]
fn test_blend_mode_cannot_change_while_funds_are_deployed() {
    let env = Env::default();
    let f = setup(&env, 645);
    f.adapter.deposit(&f.vault, &1_000);
    assert_eq!(
        f.adapter.try_set_blend_mode(&true, &false),
        Err(Ok(YieldAdapterError::InvalidConfig))
    );
    f.adapter.withdraw(&f.vault, &1_000);
    f.adapter.set_blend_mode(&true, &false);
}
