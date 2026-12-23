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
}

/// Strategy telemetry returned by `get_strategy_info`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyInfo {
    pub apy_bps: u32,
    pub principal: i128,
    pub accrued_yield: i128,
    pub last_harvest_ts: u64,
    pub target_pool: Address,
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
    /// Initialize the Blend v2.1 / DeFindex compatible yield adapter.
    /// Defaults to deterministic Testnet Yield Strategy mode (`apy_bps`, reserve-backed)
    /// while storing `target_pool`; call `set_blend_mode(true, ...)` to forward live
    /// deposits/withdrawals directly into a Blend v2.1 pool via `submit`.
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
                    address: asset,
                    amount,
                },
            ];
            BlendPoolClient::new(&env, &target_pool).submit(
                &self_addr,
                &self_addr,
                &to,
                &requests,
            );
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
    /// Only yield that can actually be paid is credited: in reserve mode, the amount is
    /// capped by the funded reserve and the remainder stays pending until the reserve is
    /// topped up. In Blend mode nothing is credited, because the pool's real earnings are
    /// not measured yet and the fixed `apy_bps` estimate is not money the pool owes us.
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
            0
        } else {
            unharvested
                .min(yield_reserve - (accrued_yield - unharvested))
                .max(0)
        };

        store.set(&DataKey::UnharvestedYield, &(unharvested - net_yield));
        store.set(&DataKey::LastHarvestTs, &now);

        StrategyHarvested {
            net_yield,
            total_managed: principal.saturating_add(accrued_yield),
            timestamp: now,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(net_yield)
    }

    /// Return live total managed assets: principal + stored accrued yield + pending yield.
    pub fn total_managed_assets(env: Env) -> Result<i128, YieldAdapterError> {
        require_initialized(&env)?;
        let store = env.storage().instance();
        let principal: i128 = store.get(&DataKey::Principal).unwrap_or(0);
        let accrued_yield: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
        let pending = compute_pending_yield(&env);
        Ok(principal
            .saturating_add(accrued_yield)
            .saturating_add(pending))
    }

    /// Return live strategy telemetry (`apy_bps`, `principal`, `accrued_yield`, `last_harvest_ts`, `target_pool`).
    pub fn get_strategy_info(env: Env) -> Result<StrategyInfo, YieldAdapterError> {
        require_initialized(&env)?;
        let store = env.storage().instance();
        let accrued_yield: i128 = store.get(&DataKey::AccruedYield).unwrap_or(0);
        let pending = compute_pending_yield(&env);

        Ok(StrategyInfo {
            apy_bps: store.get(&DataKey::ApyBps).unwrap_or(0),
            principal: store.get(&DataKey::Principal).unwrap_or(0),
            accrued_yield: accrued_yield.saturating_add(pending),
            last_harvest_ts: store.get(&DataKey::LastHarvestTs).unwrap_or(0),
            target_pool: store.get(&DataKey::TargetPool).unwrap(),
        })
    }

    /// Fund the Testnet yield reserve with real `asset` tokens so withdrawals pay out
    /// genuine extra Testnet USDC yield on top of deposited principal.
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

    /// Return the remaining funded Testnet yield reserve balance.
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

    /// Admin-gated toggle between deterministic Testnet reserve mode and live Blend v2.1 pool forwarding.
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

fn compute_pending_yield(env: &Env) -> i128 {
    let store = env.storage().instance();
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
