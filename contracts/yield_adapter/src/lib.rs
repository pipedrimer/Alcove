#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token, vec,
    Address, Env, IntoVal, Map, Symbol, Vec,
};

pub const SECONDS_PER_YEAR: u128 = 31_536_000; // 365 * 86_400
pub const BPS_DENOMINATOR: u128 = 10_000;

/// Blend v2.1 Pool RequestType discriminants.
pub const BLEND_REQ_SUPPLY: u32 = 0;
pub const BLEND_REQ_WITHDRAW: u32 = 1;
pub const BLEND_REQ_SUPPLY_COLLATERAL: u32 = 2;
pub const BLEND_REQ_WITHDRAW_COLLATERAL: u32 = 3;
/// Fixed-point scale of a Blend v2 reserve's `b_rate`.
pub const BLEND_RATE_SCALE: i128 = 1_000_000_000_000;

const TTL_THRESHOLD: u32 = 17_280; // ~1 day of ledgers
const TTL_BUMP: u32 = 518_400; // ~30 days of ledgers

/// Blend v2.1 `submit` request item.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub request_type: u32,
    pub address: Address,
    pub amount: i128,
}

/// Blend v2.1 `Positions` return structure from `submit`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Positions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

/// Blend v2.1 reserve settings, as returned by `get_reserve`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveConfig {
    pub c_factor: u32,
    pub decimals: u32,
    pub enabled: bool,
    pub index: u32,
    pub l_factor: u32,
    pub max_util: u32,
    pub r_base: u32,
    pub r_one: u32,
    pub r_three: u32,
    pub r_two: u32,
    pub reactivity: u32,
    pub supply_cap: i128,
    pub util: u32,
}

/// Blend v2.1 reserve balances. `b_rate` is what one supplied token is worth now.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveData {
    pub b_rate: i128,
    pub b_supply: i128,
    pub backstop_credit: i128,
    pub d_rate: i128,
    pub d_supply: i128,
    pub ir_mod: i128,
    pub last_time: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserve {
    pub asset: Address,
    pub config: ReserveConfig,
    pub data: ReserveData,
    pub scalar: i128,
}

/// Blend Protocol v2.1 Pool cross-contract interface.
#[contractclient(name = "BlendPoolClient")]
pub trait BlendPool {
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;

    fn get_positions(env: Env, address: Address) -> Positions;

    fn get_reserve(env: Env, asset: Address) -> Reserve;
}

/// Strategy telemetry returned by `get_strategy_info`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyInfo {
    /// Fixed yearly rate in reserve mode. Always 0 in Blend mode, where the pool sets the rate.
    pub apy_bps: u32,
    pub principal: i128,
    pub accrued_yield: i128,
    pub last_harvest_ts: u64,
    pub target_pool: Address,
    /// `true` when deposits are supplied to `target_pool`.
    pub blend_live: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum YieldAdapterError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    InvalidConfig = 4,
    InsufficientBalance = 5,
    InsufficientYieldReserve = 6,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Initialized,
    Admin,
    Vault,
    Asset,
    TargetPool,
    ApyBps,
    BlendLive,
    UseSupplyCollateral,
    Principal,
    AccruedYield,
    UnharvestedYield,
    YieldReserve,
    LastAccrualTs,
    LastHarvestTs,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyDeposited {
    pub from: Address,
    pub amount: i128,
    pub total_principal: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyWithdrawn {
    pub to: Address,
    pub amount: i128,
    pub principal_paid: i128,
    pub yield_paid: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyHarvested {
    pub net_yield: i128,
    pub total_managed: i128,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct YieldReserveFunded {
    pub from: Address,
    pub amount: i128,
    pub total_reserve: i128,
}

#[contract]
pub struct YieldAdapterContract;

#[contractimpl]
impl YieldAdapterContract {
    /// Initialize the yield adapter in reserve mode (fixed `apy_bps`, paid from the reserve).
    /// Call `set_blend_mode(true, ...)` before the first deposit to supply deposits to the
    /// Blend v2.1 `target_pool` instead. The vault and the pool can never be changed.
    pub fn initialize(
        env: Env,
        admin: Address,
        vault: Address,
        asset: Address,
        target_pool: Address,
        apy_bps: u32,
    ) -> Result<(), YieldAdapterError> {
        let store = env.storage().instance();
        if store.has(&DataKey::Initialized) {
            return Err(YieldAdapterError::AlreadyInitialized);
        }
        if apy_bps > 100_000 {
            return Err(YieldAdapterError::InvalidConfig);
        }

        let now = env.ledger().timestamp();
        store.set(&DataKey::Initialized, &true);
        store.set(&DataKey::Admin, &admin);
        store.set(&DataKey::Vault, &vault);
        store.set(&DataKey::Asset, &asset);
        store.set(&DataKey::TargetPool, &target_pool);
        store.set(&DataKey::ApyBps, &apy_bps);
        store.set(&DataKey::BlendLive, &false);
        store.set(&DataKey::UseSupplyCollateral, &true);
        store.set(&DataKey::Principal, &0i128);
        store.set(&DataKey::AccruedYield, &0i128);
        store.set(&DataKey::UnharvestedYield, &0i128);
        store.set(&DataKey::YieldReserve, &0i128);
        store.set(&DataKey::LastAccrualTs, &now);
        store.set(&DataKey::LastHarvestTs, &now);

        bump_instance(&env);
        Ok(())
    }

    /// Deposit `amount` of `asset` from `from` into the yield strategy.
    /// Only callable with authorization from the registered `vault`.
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        if amount <= 0 {
            return Err(YieldAdapterError::InvalidAmount);
        }

        let vault = get_vault(&env);
        vault.require_auth();

        accrue(&env);

        let asset = get_asset(&env);
        let self_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&from, &self_addr, &amount);

        let store = env.storage().instance();
        let blend_live: bool = store.get(&DataKey::BlendLive).unwrap_or(false);
        if blend_live {
            let target_pool: Address = store.get(&DataKey::TargetPool).unwrap();
            let use_collateral: bool = store.get(&DataKey::UseSupplyCollateral).unwrap_or(true);
            let req_type = if use_collateral {
                BLEND_REQ_SUPPLY_COLLATERAL
            } else {
                BLEND_REQ_SUPPLY
            };

            env.authorize_as_current_contract(vec![
                &env,
                InvokerContractAuthEntry::Contract(SubContractInvocation {
                    context: ContractContext {
                        contract: asset.clone(),
                        fn_name: Symbol::new(&env, "transfer"),
                        args: (self_addr.clone(), target_pool.clone(), amount).into_val(&env),
                    },
                    sub_invocations: vec![&env],
                }),
            ]);

            let requests = vec![
                &env,
                Request {
                    request_type: req_type,
                    address: asset,
                    amount,
                },
            ];
            BlendPoolClient::new(&env, &target_pool).submit(
                &self_addr,
                &self_addr,
                &self_addr,
                &requests,
            );
        }

        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
        let new_principal = principal
            .checked_add(amount)
            .ok_or(YieldAdapterError::InvalidAmount)?;
        store.set(&DataKey::Principal, &new_principal);

        StrategyDeposited {
            from,
            amount,
            total_principal: new_principal,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(amount)
    }

    /// Withdraw `amount` of `asset` (principal + accrued yield) back to `to`.
    /// Only callable with authorization from the registered `vault`.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        if amount <= 0 {
            return Err(YieldAdapterError::InvalidAmount);
        }

        let vault = get_vault(&env);
        vault.require_auth();

        accrue(&env);

        let store = env.storage().instance();
        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
        let accrued_yield: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
        let total_managed = principal.saturating_add(accrued_yield);

        if amount > total_managed {
            return Err(YieldAdapterError::InsufficientBalance);
        }

        let asset = get_asset(&env);
        let self_addr = env.current_contract_address();
        let blend_live: bool = store.get(&DataKey::BlendLive).unwrap_or(false);
        let yield_reserve: i128 = store.get(&DataKey::YieldReserve).unwrap_or(0);

        // Pay yield first, but in reserve mode only as much as the reserve really holds.
        // The rest comes from principal, so an empty reserve never blocks principal exits.
        let mut yield_paid = amount.min(accrued_yield);
        if !blend_live {
            yield_paid = yield_paid.min(yield_reserve);
        }
        let principal_paid = amount - yield_paid;
        if principal_paid > principal {
            return Err(YieldAdapterError::InsufficientYieldReserve);
        }

        if blend_live {
            let target_pool: Address = store.get(&DataKey::TargetPool).unwrap();
            let use_collateral: bool = store.get(&DataKey::UseSupplyCollateral).unwrap_or(true);
            let req_type = if use_collateral {
                BLEND_REQ_WITHDRAW_COLLATERAL
            } else {
                BLEND_REQ_WITHDRAW
            };

            let requests = vec![
                &env,
                Request {
                    request_type: req_type,
                    address: asset.clone(),
                    amount,
                },
            ];
            let token_client = token::Client::new(&env, &asset);
            let before = token_client.balance(&self_addr);
            BlendPoolClient::new(&env, &target_pool).submit(
                &self_addr,
                &self_addr,
                &self_addr,
                &requests,
            );
            // Blend rounds in its own favour, so emptying the position can return a few
            // units less than was supplied. The reserve covers that difference.
            let received = token_client.balance(&self_addr).saturating_sub(before);
            let missing = amount.saturating_sub(received).max(0);
            if missing > yield_reserve {
                return Err(YieldAdapterError::InsufficientYieldReserve);
            }
            store.set(&DataKey::YieldReserve, &(yield_reserve - missing));
            token_client.transfer(&self_addr, &to, &amount);
        } else {
            store.set(&DataKey::YieldReserve, &(yield_reserve - yield_paid));
            token::Client::new(&env, &asset).transfer(&self_addr, &to, &amount);
        }

        store.set(&DataKey::AccruedYield, &(accrued_yield - yield_paid));
        store.set(&DataKey::Principal, &(principal - principal_paid));

        StrategyWithdrawn {
            to,
            amount,
            principal_paid,
            yield_paid,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(amount)
    }

    /// Realize accrued yield and return the net yield credited by this harvest.
    ///
    /// Only yield that can actually be paid is credited. In reserve mode, the amount is
    /// capped by the funded reserve and the remainder stays pending until the reserve is
    /// topped up. In Blend mode, it is what the pool position is worth now, minus what is
    /// already owed to the vault. If the pool lost money, nothing is credited until the
    /// position is worth more than the debt again; the loss is not spread over accounts.
    /// Only callable with authorization from the registered `vault`.
    pub fn harvest(env: Env) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        let vault = get_vault(&env);
        vault.require_auth();

        accrue(&env);

        let store = env.storage().instance();
        let now = env.ledger().timestamp();
        let unharvested: i128 = store.get(&DataKey::UnharvestedYield).unwrap_or(0);
        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
        let accrued_yield: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
        let yield_reserve: i128 = store.get(&DataKey::YieldReserve).unwrap_or(0);
        let blend_live: bool = store.get(&DataKey::BlendLive).unwrap_or(false);

        // Yield already credited to the vault but not yet paid out is
        // `accrued_yield - unharvested`; the reserve must cover that first.
        let net_yield = if blend_live {
            let owed = principal.saturating_add(accrued_yield);
            let earned = blend_position_value(&env).saturating_sub(owed).max(0);
            store.set(&DataKey::AccruedYield, &accrued_yield.saturating_add(earned));
            earned
        } else {
            let payable = unharvested
                .min(yield_reserve - (accrued_yield - unharvested))
                .max(0);
            store.set(&DataKey::UnharvestedYield, &(unharvested - payable));
            payable
        };
        store.set(&DataKey::LastHarvestTs, &now);

        StrategyHarvested {
            net_yield,
            total_managed: total_managed(&env),
            timestamp: now,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(net_yield)
    }

    /// Return what the strategy is worth now: the pool position in Blend mode, otherwise
    /// principal + accrued yield + pending yield.
    pub fn total_managed_assets(env: Env) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        Ok(total_managed(&env))
    }

    /// Return live strategy telemetry.
    pub fn get_strategy_info(env: Env) -> Result<StrategyInfo, YieldAdapterError> {
        require_initialized(&env)?;
        let store = env.storage().instance();
        let blend_live: bool = store.get(&DataKey::BlendLive).unwrap_or(false);
        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);

        Ok(StrategyInfo {
            apy_bps: if blend_live {
                0
            } else {
                store.get(&DataKey::ApyBps).unwrap_or(0)
            },
            principal,
            accrued_yield: total_managed(&env).saturating_sub(principal).max(0),
            last_harvest_ts: store.get(&DataKey::LastHarvestTs).unwrap_or(0),
            target_pool: store.get(&DataKey::TargetPool).unwrap(),
            blend_live,
        })
    }

    /// Add `asset` tokens to the reserve. In reserve mode it pays the fixed yield; in Blend
    /// mode it only covers the pool's rounding. Nobody can take tokens back out of it.
    pub fn fund_yield_reserve(
        env: Env,
        from: Address,
        amount: i128,
    ) -> Result<(), YieldAdapterError> {
        require_initialized(&env)?;
        if amount <= 0 {
            return Err(YieldAdapterError::InvalidAmount);
        }
        from.require_auth();

        let asset = get_asset(&env);
        let self_addr = env.current_contract_address();
        token::Client::new(&env, &asset).transfer(&from, &self_addr, &amount);

        let store = env.storage().instance();
        let current_reserve: i128 = store.get(&DataKey::YieldReserve).unwrap_or(0);
        let new_reserve = current_reserve
            .checked_add(amount)
            .ok_or(YieldAdapterError::InvalidAmount)?;
        store.set(&DataKey::YieldReserve, &new_reserve);

        YieldReserveFunded {
            from,
            amount,
            total_reserve: new_reserve,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Return the remaining reserve balance.
    pub fn yield_reserve(env: Env) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        Ok(env
            .storage()
            .instance()
            .get(&DataKey::YieldReserve)
            .unwrap_or(0))
    }

    /// Admin-gated APY update (checkpoints pending yield at the old APY first).
    pub fn set_apy_bps(env: Env, apy_bps: u32) -> Result<(), YieldAdapterError> {
        require_initialized(&env)?;
        if apy_bps > 100_000 {
            return Err(YieldAdapterError::InvalidConfig);
        }
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();

        accrue(&env);
        env.storage().instance().set(&DataKey::ApyBps, &apy_bps);
        bump_instance(&env);
        Ok(())
    }

    /// Admin-gated toggle between reserve mode and supplying deposits to the Blend v2.1 pool.
    /// Refused while principal is deployed: existing funds are not migrated between modes,
    /// so switching would make withdrawals look for them in the wrong place.
    pub fn set_blend_mode(
        env: Env,
        enabled: bool,
        use_supply_collateral: bool,
    ) -> Result<(), YieldAdapterError> {
        require_initialized(&env)?;
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();

        let store = env.storage().instance();
        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
        if principal > 0 {
            return Err(YieldAdapterError::InvalidConfig);
        }
        store.set(&DataKey::BlendLive, &enabled);
        store.set(&DataKey::UseSupplyCollateral, &use_supply_collateral);
        bump_instance(&env);
        Ok(())
    }
}

fn require_initialized(env: &Env) -> Result<(), YieldAdapterError> {
    if !env.storage().instance().has(&DataKey::Initialized) {
        return Err(YieldAdapterError::NotInitialized);
    }
    Ok(())
}

fn get_vault(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Vault).unwrap()
}

fn get_asset(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Asset).unwrap()
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

/// What the adapter's position in the Blend pool can be redeemed for now, interest included.
fn blend_position_value(env: &Env) -> i128 {
    let pool: Address = env.storage().instance().get(&DataKey::TargetPool).unwrap();
    let client = BlendPoolClient::new(env, &pool);
    let positions = client.get_positions(&env.current_contract_address());
    let reserve = client.get_reserve(&get_asset(env));
    let index = reserve.config.index;
    let b_tokens = positions.supply.get(index).unwrap_or(0)
        + positions.collateral.get(index).unwrap_or(0);
    b_tokens * reserve.data.b_rate / BLEND_RATE_SCALE
}

fn total_managed(env: &Env) -> i128 {
    let store = env.storage().instance();
    if store.get(&DataKey::BlendLive).unwrap_or(false) {
        return blend_position_value(env);
    }
    let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
    let accrued_yield: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
    principal
        .saturating_add(accrued_yield)
        .saturating_add(compute_pending_yield(env))
}

/// Yield of the fixed-rate reserve mode since the last checkpoint. Always 0 in Blend mode.
fn compute_pending_yield(env: &Env) -> i128 {
    let store = env.storage().instance();
    if store.get(&DataKey::BlendLive).unwrap_or(false) {
        return 0;
    }
    let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
    let apy_bps: u32 = store.get(&DataKey::ApyBps).unwrap_or(0);
    let last_ts: u64 = store.get(&DataKey::LastAccrualTs).unwrap_or(0);
    let now = env.ledger().timestamp();

    if principal <= 0 || apy_bps == 0 || now <= last_ts {
        return 0;
    }

    let elapsed = (now - last_ts) as u128;
    let p = principal as u128;
    let rate = apy_bps as u128;

    // yield = principal * apy_bps * elapsed / (10_000 * 31_536_000)
    let numerator = p.saturating_mul(rate).saturating_mul(elapsed);
    let denominator = BPS_DENOMINATOR * SECONDS_PER_YEAR;
    let yield_u128 = numerator / denominator;

    if yield_u128 > i128::MAX as u128 {
        i128::MAX
    } else {
        yield_u128 as i128
    }
}

fn accrue(env: &Env) {
    let store = env.storage().instance();
    let now = env.ledger().timestamp();
    let pending = compute_pending_yield(env);

    if pending > 0 {
        let accrued: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
        let unharvested: i128 = store.get(&DataKey::UnharvestedYield).unwrap_or(0);
        store.set(&DataKey::AccruedYield, &accrued.saturating_add(pending));
        store.set(
            &DataKey::UnharvestedYield,
            &unharvested.saturating_add(pending),
        );
    }

    let last_ts: u64 = store.get(&DataKey::LastAccrualTs).unwrap_or(0);
    if now > last_ts {
        store.set(&DataKey::LastAccrualTs, &now);
    }
}

#[cfg(test)]
mod test;
