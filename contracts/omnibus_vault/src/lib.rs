#![no_std]

//! # MuxSweep `omnibus_vault` (Protocol 30 / CAP-0084)
//!
//! Institutional Soroban omnibus treasury vault providing:
//! - **CAP-0084 `MuxedAddress` (`W...`) Native Sub-Account Accounting**:
//!   Extracts the `u64` muxed ID from incoming `W...` addresses and stores
//!   sub-account share ledgers strictly under `DataKey::SubAccount(u64)`,
//!   respecting CAP-0084's rule that `MuxedAddress` cannot be a raw storage key.
//! - **O(1) Share-Index Yield Accrual**:
//!   Harvesting yield from `yield_adapter` increases `total_managed_assets`
//!   against constant `total_shares`, appreciating the global RAY (`1e18`) share
//!   price for all virtual `W...` sub-accounts in constant O(1) gas.
//! - **Circle CCTP Settlement Hook (`on_cctp_receive`)**:
//!   Credits cross-chain bridged USDC directly to `sub_account[muxed_id]` and
//!   sweeps into yield when `oracle_guard` reports healthy.
//! - **Surplus-Verified Direct `W...` Reconciliation (`reconcile_direct_muxed`)**:
//!   Allows attributing direct SAC transfers sent to `W...` strictly against
//!   verified unallocated token surplus (`contract_balance - expected_idle`),
//!   eliminating any fake-credit or inflation exploit.
//! - **YieldBlox-Style Oracle Circuit Breaker with Unconditional Exit Hatch**:
//!   If `oracle_guard.check_safety(&asset)` returns `false`, `sweep_to_yield`
//!   halts with `Error::OracleCircuitBreakerTripped` and auto-sweeps keep funds
//!   safely in the vault's idle buffer, while `withdraw` ALWAYS remains open.

pub mod events;
pub mod interfaces;
pub mod math;
pub mod types;

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractimpl, symbol_short, token, vec, Address, BytesN, Env, IntoVal, MuxedAddress,
    Symbol,
};

use crate::{
    events::{
        AutoSweepSkippedEvent, CctpSettledEvent, DepositMuxedEvent, DirectMuxedReconciledEvent,
        SubAccountOwnerUpdatedEvent, SweepToYieldEvent, VaultConfigUpdatedEvent, WithdrawEvent,
        YieldHarvestedEvent,
    },
    interfaces::{OracleGuardClient, YieldAdapterClient},
    math::{
        assets_to_shares_ceil, assets_to_shares_floor, compute_share_price_ray, mul_div_floor,
        shares_to_assets_floor,
    },
    types::{
        DataKey, Error, SubAccount, VaultConfig, VaultMetrics, VaultState, BPS_DENOMINATOR,
        INSTANCE_BUMP_AMOUNT, INSTANCE_LIFETIME_THRESHOLD, PERSISTENT_BUMP_AMOUNT,
        PERSISTENT_LIFETIME_THRESHOLD, RAY,
    },
};

#[contract]
pub struct OmnibusVault;

#[contractimpl]
impl OmnibusVault {
    // =========================================================================
    // Initialization
    // =========================================================================

    /// Initializes the `OmnibusVault` with admin, underlying asset (e.g., USDC SAC),
    /// pluggable `yield_adapter`, `oracle_guard` circuit breaker, idle reserve threshold
    /// (`sweep_threshold_bps`), and configured oracle deviation limit (`max_deviation_bps`).
    #[allow(clippy::too_many_arguments)]
    pub fn initialize(
        env: Env,
        admin: Address,
        asset: Address,
        yield_adapter: Address,
        oracle_guard: Address,
        sweep_threshold_bps: u32,
        max_deviation_bps: u32,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        if sweep_threshold_bps as i128 > BPS_DENOMINATOR
            || max_deviation_bps as i128 > BPS_DENOMINATOR
        {
            return Err(Error::InvalidConfig);
        }

        admin.require_auth();

        let config = VaultConfig {
            admin,
            asset,
            yield_adapter,
            oracle_guard,
            cctp_forwarder: None,
            sweep_threshold_bps,
            max_deviation_bps,
            paused: false,
        };

        let state = VaultState {
            total_shares: 0,
            total_managed_assets: 0,
            deployed_principal: 0,
            total_yield_harvested: 0,
            last_harvest_ts: env.ledger().timestamp(),
            active_sub_accounts_count: 0,
        };

        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::VaultState, &state);
        bump_instance(&env);

        Ok(())
    }

    // =========================================================================
    // CAP-0084 Muxed Deposits, Direct ID Deposits, CCTP & Reconciliation
    // =========================================================================

    /// Deposits `amount` of the underlying asset from `from` into the virtual
    /// sub-account encoded in the CAP-0084 `MuxedAddress` (`W...`).
    ///
    /// - Verifies `to.address() == env.current_contract_address()`.
    /// - Extracts `muxed_id = to.id().unwrap_or(0)` (so plain `C...` routes to ID `0`).
    /// - Mints pro-rata vault shares under `DataKey::SubAccount(muxed_id)`.
    /// - Makes `from` the withdrawal owner if the account is empty and unowned
    ///   (never for the shared ID `0`). See `register_sub_account` to claim an ID
    ///   before anyone else pays into it.
    /// - Emits `DepositMuxedEvent`.
    /// - Automatically sweeps excess idle liquidity to `yield_adapter` when
    ///   `oracle_guard.check_safety(&asset)` is healthy; otherwise safely retains
    ///   the deposit in the idle vault buffer.
    pub fn deposit_muxed(
        env: Env,
        from: Address,
        to: MuxedAddress,
        amount: i128,
    ) -> Result<u64, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if to.address() != env.current_contract_address() {
            return Err(Error::InvalidMuxedTarget);
        }

        from.require_auth();

        let muxed_id = to.id().unwrap_or(0);
        let token_client = token::Client::new(&env, &config.asset);
        token_client.transfer(&from, &env.current_contract_address(), &amount);

        let (shares_minted, share_price_ray) =
            credit_sub_account(&env, muxed_id, amount, Some(&from))?;

        DepositMuxedEvent {
            muxed_id,
            from,
            amount,
            shares_minted,
            share_price_ray,
        }
        .publish(&env);

        try_auto_sweep(&env, &config)?;
        bump_instance(&env);

        Ok(muxed_id)
    }

    /// Deposits `amount` directly for a numeric `u64` sub-account ID.
    /// Returns the number of vault shares minted.
    pub fn deposit_for_id(
        env: Env,
        from: Address,
        muxed_id: u64,
        amount: i128,
    ) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        from.require_auth();

        let token_client = token::Client::new(&env, &config.asset);
        token_client.transfer(&from, &env.current_contract_address(), &amount);

        let (shares_minted, share_price_ray) =
            credit_sub_account(&env, muxed_id, amount, Some(&from))?;

        DepositMuxedEvent {
            muxed_id,
            from,
            amount,
            shares_minted,
            share_price_ray,
        }
        .publish(&env);

        try_auto_sweep(&env, &config)?;
        bump_instance(&env);

        Ok(shares_minted)
    }

    /// Circle CCTP `CctpForwarder` settlement hook.
    ///
    /// Receives bridged USDC (e.g., from Base Sepolia / Domain 6 or Ethereum / Domain 0
    /// settling onto Stellar Domain 27) via `relayer`, credits `sub_account[muxed_id]`,
    /// emits `CctpSettledEvent`, and sweeps excess liquidity to yield when the oracle
    /// guard is healthy.
    pub fn on_cctp_receive(
        env: Env,
        relayer: Address,
        source_domain: u32,
        sender_bytes: BytesN<32>,
        muxed_id: u64,
        amount: i128,
    ) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        relayer.require_auth();
        if let Some(ref forwarder) = config.cctp_forwarder {
            if &relayer != forwarder {
                return Err(Error::Unauthorized);
            }
        }

        let token_client = token::Client::new(&env, &config.asset);
        token_client.transfer(&relayer, &env.current_contract_address(), &amount);

        // The relayer is not the beneficiary, so it never becomes the owner.
        let (shares_minted, _share_price_ray) =
            credit_sub_account(&env, muxed_id, amount, None)?;

        CctpSettledEvent {
            source_domain,
            muxed_id,
            sender_bytes,
            relayer,
            amount,
            shares_minted,
        }
        .publish(&env);

        try_auto_sweep(&env, &config)?;
        bump_instance(&env);

        Ok(shares_minted)
    }

    /// Reconciles direct Stellar Asset Contract (SAC) transfers sent directly to
    /// a `W...` muxed vault address (without invoking `deposit_muxed`).
    ///
    /// **Exploit Prevention**: Strictly verifies that `amount <= unallocated_surplus`,
    /// where:
    /// ```text
    /// expected_idle       = total_managed_assets - deployed_principal
    /// unallocated_surplus = contract_token_balance - expected_idle
    /// ```
    /// Any attempt to credit more than the verified on-chain surplus fails with
    /// `Error::InsufficientUnallocatedSurplus`.
    pub fn reconcile_direct_muxed(
        env: Env,
        operator: Address,
        muxed_id: u64,
        amount: i128,
    ) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        operator.require_auth();
        if operator != config.admin {
            return Err(Error::Unauthorized);
        }

        let state = load_state(&env)?;
        let surplus = compute_unallocated_surplus(&env, &config, &state)?;
        if amount > surplus {
            return Err(Error::InsufficientUnallocatedSurplus);
        }

        let (shares_minted, _share_price_ray) =
            credit_sub_account(&env, muxed_id, amount, None)?;

        DirectMuxedReconciledEvent {
            muxed_id,
            operator,
            amount,
            shares_minted,
        }
        .publish(&env);

        try_auto_sweep(&env, &config)?;
        bump_instance(&env);

        Ok(shares_minted)
    }

    // =========================================================================
    // Treasury Sweep & O(1) Yield Harvesting
    // =========================================================================

    /// Sweeps idle liquidity above the configured reserve buffer (`sweep_threshold_bps`)
    /// into `yield_adapter`.
    ///
    /// **Oracle Circuit Breaker**: Queries `oracle_guard.is_safe()`.
    /// If YieldBlox-style price deviation, divergence, or staleness is detected,
    /// this halts immediately with `Error::OracleCircuitBreakerTripped`.
    pub fn sweep_to_yield(env: Env) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }

        if !oracle_is_healthy(&env, &config) {
            return Err(Error::OracleCircuitBreakerTripped);
        }

        let swept = execute_sweep(&env, &config)?;
        bump_instance(&env);

        Ok(swept)
    }

    /// Harvests accrued yield from `yield_adapter`, increasing `total_managed_assets`
    /// while keeping `total_shares` constant.
    ///
    /// Supports both compounding adapters (where harvested yield remains deployed inside
    /// `yield_adapter` and is redeemed on `withdraw`) and push-transfer adapters (if tokens
    /// are transferred directly back to the vault).
    ///
    /// This appreciates the RAY share price for EVERY virtual `W...` sub-account
    /// simultaneously in O(1) gas without iterating over sub-account storage entries.
    pub fn harvest_yield(env: Env) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if config.paused {
            return Err(Error::VaultPaused);
        }

        let vault = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.asset);
        let yield_client = YieldAdapterClient::new(&env, &config.yield_adapter);

        let bal_before = token_client.balance(&vault);
        let harvested = yield_client.harvest();
        if harvested < 0 {
            return Err(Error::InvalidAmount);
        }
        let bal_after = token_client.balance(&vault);
        let tokens_returned_to_vault = bal_after.saturating_sub(bal_before);

        // Compounded portion stays inside `yield_adapter` (tracked in `deployed_principal`),
        // keeping `expected_idle = total_managed_assets - deployed_principal` exact!
        let compounded_in_adapter = harvested.saturating_sub(tokens_returned_to_vault);

        let mut state = load_state(&env)?;
        if harvested > 0 {
            state.total_managed_assets = state
                .total_managed_assets
                .checked_add(harvested)
                .ok_or(Error::MathOverflow)?;
            state.deployed_principal = state
                .deployed_principal
                .checked_add(compounded_in_adapter)
                .ok_or(Error::MathOverflow)?;
            state.total_yield_harvested = state
                .total_yield_harvested
                .checked_add(harvested)
                .ok_or(Error::MathOverflow)?;
        }
        state.last_harvest_ts = env.ledger().timestamp();
        save_state(&env, &state);

        let share_price_ray =
            compute_share_price_ray(state.total_shares, state.total_managed_assets)?;

        YieldHarvestedEvent {
            yield_amount: harvested,
            total_managed_assets: state.total_managed_assets,
            share_price_ray,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(harvested)
    }

    // =========================================================================
    // Unconditional Withdrawal Exit Hatch
    // =========================================================================

    /// Withdraws `amount` (principal + accrued yield) from `sub_account[muxed_id]`
    /// to `recipient`, burning pro-rata vault shares.
    ///
    /// **CRITICAL SAFETY INVARIANT**:
    /// Withdrawals ALWAYS remain open — even when the Oracle Circuit Breaker is
    /// tripped or deposits/sweeps are paused! Liquidity is pulled from the vault's
    /// idle buffer first, redeeming only the shortfall from `yield_adapter`.
    pub fn withdraw(
        env: Env,
        muxed_id: u64,
        recipient: Address,
        amount: i128,
        owner_auth: Address,
    ) -> Result<i128, Error> {
        let config = load_config(&env)?;
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        owner_auth.require_auth();

        let mut sub = load_sub_account(&env, muxed_id);
        let is_authorized = match &sub.owner {
            Some(owner) => &owner_auth == owner || owner_auth == config.admin,
            None => owner_auth == config.admin,
        };
        if !is_authorized {
            return Err(Error::Unauthorized);
        }

        let mut state = load_state(&env)?;
        let max_withdrawable =
            shares_to_assets_floor(sub.shares, state.total_shares, state.total_managed_assets)?;
        if amount > max_withdrawable || sub.shares <= 0 {
            return Err(Error::InsufficientBalance);
        }

        let shares_to_burn = if amount == max_withdrawable {
            sub.shares
        } else {
            assets_to_shares_ceil(amount, state.total_shares, state.total_managed_assets)?
                .min(sub.shares)
        };

        let vault = env.current_contract_address();
        let token_client = token::Client::new(&env, &config.asset);
        let idle = token_client.balance(&vault);

        if idle < amount {
            let shortfall = amount.checked_sub(idle).ok_or(Error::MathOverflow)?;
            let yield_client = YieldAdapterClient::new(&env, &config.yield_adapter);
            let bal_before = token_client.balance(&vault);
            let redeemed = yield_client.withdraw(&vault, &shortfall);
            let bal_after = token_client.balance(&vault);
            if redeemed < 0 || bal_after < amount {
                return Err(Error::InsufficientLiquidity);
            }
            let actual_pulled = bal_after.saturating_sub(bal_before);
            state.deployed_principal = state.deployed_principal.saturating_sub(actual_pulled);
        }

        sub.shares = sub
            .shares
            .checked_sub(shares_to_burn)
            .ok_or(Error::MathOverflow)?;
        sub.total_withdrawn = sub
            .total_withdrawn
            .checked_add(amount)
            .ok_or(Error::MathOverflow)?;
        sub.last_activity_ts = env.ledger().timestamp();

        state.total_shares = state
            .total_shares
            .checked_sub(shares_to_burn)
            .ok_or(Error::MathOverflow)?;
        state.total_managed_assets = state
            .total_managed_assets
            .checked_sub(amount)
            .ok_or(Error::MathOverflow)?;

        if sub.shares == 0 {
            state.active_sub_accounts_count = state.active_sub_accounts_count.saturating_sub(1);
        }
        save_sub_account(&env, &sub);
        save_state(&env, &state);

        token_client.transfer(&vault, &recipient, &amount);

        // Informational only: a failing oracle must never be able to revert an exit.
        let oracle_healthy_at_exit = oracle_is_healthy(&env, &config);

        WithdrawEvent {
            muxed_id,
            recipient,
            amount,
            shares_burned: shares_to_burn,
            oracle_healthy_at_exit,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(shares_to_burn)
    }

    // =========================================================================
    // Sub-Account Ownership & Admin / Emergency Controls
    // =========================================================================

    /// Claims an unused `muxed_id` for `owner`, so that only `owner` (or the admin) can
    /// withdraw whatever is later paid into it by anyone. Permissionless, but refused if
    /// the account already has an owner or holds funds. ID `0` is shared and unclaimable.
    pub fn register_sub_account(env: Env, owner: Address, muxed_id: u64) -> Result<(), Error> {
        load_config(&env)?;
        owner.require_auth();
        if muxed_id == 0 {
            return Err(Error::InvalidMuxedTarget);
        }

        let mut sub = load_sub_account(&env, muxed_id);
        if sub.owner.is_some() || sub.shares > 0 {
            return Err(Error::SubAccountTaken);
        }

        let now = env.ledger().timestamp();
        if sub.created_ts == 0 {
            sub.created_ts = now;
        }
        sub.owner = Some(owner.clone());
        sub.last_activity_ts = now;
        save_sub_account(&env, &sub);

        SubAccountOwnerUpdatedEvent { muxed_id, owner }.publish(&env);
        bump_instance(&env);
        Ok(())
    }

    /// Assigns or updates the authorized withdrawal owner for `muxed_id`.
    /// Only callable by vault `admin`. Can pre-register an owner before deposits arrive.
    pub fn set_sub_account_owner(
        env: Env,
        muxed_id: u64,
        owner: Address,
    ) -> Result<(), Error> {
        let config = load_config(&env)?;
        config.admin.require_auth();

        let now = env.ledger().timestamp();
        let mut sub = load_sub_account(&env, muxed_id);
        if sub.created_ts == 0 {
            sub.created_ts = now;
        }
        sub.owner = Some(owner.clone());
        sub.last_activity_ts = now;
        save_sub_account(&env, &sub);

        SubAccountOwnerUpdatedEvent { muxed_id, owner }.publish(&env);
        bump_instance(&env);
        Ok(())
    }

    /// Pauses or unpauses inflows, sweeps, and harvests.
    /// Withdrawals ALWAYS remain open as an emergency exit hatch.
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.admin.require_auth();

        config.paused = paused;
        env.storage().instance().set(&DataKey::Config, &config);

        VaultConfigUpdatedEvent {
            field: symbol_short!("paused"),
            admin: config.admin,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Replaces the `oracle_guard` contract address. Admin only.
    pub fn update_oracle_guard(env: Env, new_oracle_guard: Address) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.admin.require_auth();

        config.oracle_guard = new_oracle_guard;
        env.storage().instance().set(&DataKey::Config, &config);

        VaultConfigUpdatedEvent {
            field: symbol_short!("oracle"),
            admin: config.admin,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Replaces the `yield_adapter` contract address. Admin only.
    pub fn update_yield_adapter(env: Env, new_yield_adapter: Address) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.admin.require_auth();

        config.yield_adapter = new_yield_adapter;
        env.storage().instance().set(&DataKey::Config, &config);

        VaultConfigUpdatedEvent {
            field: symbol_short!("adapter"),
            admin: config.admin,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Sets or clears the allowlisted Circle CCTP forwarder address. Admin only.
    pub fn set_cctp_forwarder(env: Env, forwarder: Option<Address>) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.admin.require_auth();

        config.cctp_forwarder = forwarder;
        env.storage().instance().set(&DataKey::Config, &config);

        VaultConfigUpdatedEvent {
            field: symbol_short!("cctp_fwd"),
            admin: config.admin,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    /// Updates the idle reserve buffer (`sweep_threshold_bps`, 0..=10_000). Admin only.
    pub fn set_sweep_threshold_bps(env: Env, sweep_threshold_bps: u32) -> Result<(), Error> {
        let mut config = load_config(&env)?;
        config.admin.require_auth();
        if sweep_threshold_bps as i128 > BPS_DENOMINATOR {
            return Err(Error::InvalidConfig);
        }

        config.sweep_threshold_bps = sweep_threshold_bps;
        env.storage().instance().set(&DataKey::Config, &config);

        VaultConfigUpdatedEvent {
            field: symbol_short!("sweep_bps"),
            admin: config.admin,
        }
        .publish(&env);

        bump_instance(&env);
        Ok(())
    }

    // =========================================================================
    // Read / View Suite
    // =========================================================================

    /// Returns the stored `SubAccount` record for `muxed_id` (or a zeroed default).
    pub fn get_sub_account(env: Env, muxed_id: u64) -> SubAccount {
        load_sub_account(&env, muxed_id)
    }

    /// Returns the current redeemable asset value (principal + accrued yield)
    /// for `muxed_id` based on the live global share price.
    pub fn get_sub_account_value(env: Env, muxed_id: u64) -> i128 {
        let sub = load_sub_account(&env, muxed_id);
        let Ok(state) = load_state(&env) else {
            return 0;
        };
        shares_to_assets_floor(sub.shares, state.total_shares, state.total_managed_assets)
            .unwrap_or(0)
    }

    /// Returns the current global share price scaled by `RAY` (`1e18`).
    pub fn get_share_price_ray(env: Env) -> i128 {
        let Ok(state) = load_state(&env) else {
            return RAY;
        };
        compute_share_price_ray(state.total_shares, state.total_managed_assets).unwrap_or(RAY)
    }

    /// Returns a full real-time snapshot of vault TVL, liquidity distribution,
    /// share price, yield, oracle circuit breaker status, and unallocated surplus.
    pub fn get_vault_metrics(env: Env) -> Result<VaultMetrics, Error> {
        let config = load_config(&env)?;
        let state = load_state(&env)?;

        let token_client = token::Client::new(&env, &config.asset);
        let idle_balance = token_client.balance(&env.current_contract_address());
        let unallocated_surplus = compute_unallocated_surplus(&env, &config, &state)?;
        let share_price_ray =
            compute_share_price_ray(state.total_shares, state.total_managed_assets)?;
        let oracle_healthy = oracle_is_healthy(&env, &config);

        Ok(VaultMetrics {
            total_managed_assets: state.total_managed_assets,
            idle_balance,
            deployed_principal: state.deployed_principal,
            total_shares: state.total_shares,
            share_price_ray,
            total_yield_harvested: state.total_yield_harvested,
            active_sub_accounts_count: state.active_sub_accounts_count,
            sweep_threshold_bps: config.sweep_threshold_bps,
            max_deviation_bps: config.max_deviation_bps,
            paused: config.paused,
            oracle_healthy,
            unallocated_surplus,
            last_harvest_ts: state.last_harvest_ts,
        })
    }

    /// Returns the vault's current `VaultConfig`.
    pub fn get_config(env: Env) -> Result<VaultConfig, Error> {
        load_config(&env)
    }
}

// =============================================================================
// Internal Helpers
// =============================================================================

fn load_config(env: &Env) -> Result<VaultConfig, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)
}

fn load_state(env: &Env) -> Result<VaultState, Error> {
    env.storage()
        .instance()
        .get(&DataKey::VaultState)
        .ok_or(Error::NotInitialized)
}

fn save_state(env: &Env, state: &VaultState) {
    env.storage().instance().set(&DataKey::VaultState, state);
}

fn load_sub_account(env: &Env, muxed_id: u64) -> SubAccount {
    let key = DataKey::SubAccount(muxed_id);
    env.storage()
        .persistent()
        .get(&key)
        .unwrap_or(SubAccount {
            muxed_id,
            shares: 0,
            principal_deposited: 0,
            total_withdrawn: 0,
            owner: None,
            created_ts: 0,
            last_activity_ts: 0,
        })
}

fn save_sub_account(env: &Env, sub: &SubAccount) {
    let key = DataKey::SubAccount(sub.muxed_id);
    env.storage().persistent().set(&key, sub);
    env.storage().persistent().extend_ttl(
        &key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

/// Returns the oracle guard's verdict, treating a failing or unreachable guard as unhealthy.
/// This keeps deposits and withdrawals working when the guard itself is broken.
fn oracle_is_healthy(env: &Env, config: &VaultConfig) -> bool {
    matches!(
        OracleGuardClient::new(env, &config.oracle_guard).try_is_safe(),
        Ok(Ok(true))
    )
}

/// Credits `amount` of assets to `sub_account[muxed_id]`, minting pro-rata shares
/// and updating global vault state. Returns `(shares_minted, share_price_ray)`.
///
/// `depositor` becomes the owner only if the account has no owner AND no shares.
/// The shares check matters: without it, a dust deposit could seize an unowned
/// account already funded through CCTP or reconciliation.
fn credit_sub_account(
    env: &Env,
    muxed_id: u64,
    amount: i128,
    depositor: Option<&Address>,
) -> Result<(i128, i128), Error> {
    let mut state = load_state(env)?;
    let shares_minted =
        assets_to_shares_floor(amount, state.total_shares, state.total_managed_assets)?;
    if shares_minted <= 0 {
        return Err(Error::ZeroShares);
    }

    let now = env.ledger().timestamp();
    let mut sub = load_sub_account(env, muxed_id);
    let was_inactive = sub.shares == 0;
    if sub.created_ts == 0 {
        sub.created_ts = now;
    }
    if let Some(owner) = depositor {
        if was_inactive && sub.owner.is_none() && muxed_id != 0 {
            sub.owner = Some(owner.clone());
            SubAccountOwnerUpdatedEvent {
                muxed_id,
                owner: owner.clone(),
            }
            .publish(env);
        }
    }
    sub.shares = sub
        .shares
        .checked_add(shares_minted)
        .ok_or(Error::MathOverflow)?;
    sub.principal_deposited = sub
        .principal_deposited
        .checked_add(amount)
        .ok_or(Error::MathOverflow)?;
    sub.last_activity_ts = now;

    state.total_shares = state
        .total_shares
        .checked_add(shares_minted)
        .ok_or(Error::MathOverflow)?;
    state.total_managed_assets = state
        .total_managed_assets
        .checked_add(amount)
        .ok_or(Error::MathOverflow)?;

    if was_inactive {
        state.active_sub_accounts_count = state
            .active_sub_accounts_count
            .checked_add(1)
            .ok_or(Error::MathOverflow)?;
    }
    save_sub_account(env, &sub);
    save_state(env, &state);

    let share_price_ray = compute_share_price_ray(state.total_shares, state.total_managed_assets)?;
    Ok((shares_minted, share_price_ray))
}

/// Computes verified unallocated token surplus sitting inside the vault contract:
/// `max(0, contract_token_balance - (total_managed_assets - deployed_principal))`.
fn compute_unallocated_surplus(
    env: &Env,
    config: &VaultConfig,
    state: &VaultState,
) -> Result<i128, Error> {
    let token_client = token::Client::new(env, &config.asset);
    let actual_balance = token_client.balance(&env.current_contract_address());
    let expected_idle = state
        .total_managed_assets
        .checked_sub(state.deployed_principal)
        .ok_or(Error::MathOverflow)?;
    Ok(actual_balance.saturating_sub(expected_idle))
}

/// Checks `oracle_guard.is_safe()` and sweeps excess idle liquidity
/// if healthy; if unhealthy, safely skips sweeping and retains funds in the idle buffer.
fn try_auto_sweep(env: &Env, config: &VaultConfig) -> Result<(), Error> {
    if oracle_is_healthy(env, config) {
        let _ = execute_sweep(env, config)?;
    } else {
        let token_client = token::Client::new(env, &config.asset);
        let idle_retained = token_client.balance(&env.current_contract_address());
        AutoSweepSkippedEvent {
            reason: symbol_short!("oracle"),
            idle_retained,
        }
        .publish(env);
    }
    Ok(())
}

/// Executes the liquidity sweep from the vault's idle buffer into `yield_adapter`,
/// preserving `sweep_threshold_bps` of `total_managed_assets` as an instant-withdrawal
/// reserve buffer and leaving any unallocated direct-transfer surplus untouched.
fn execute_sweep(env: &Env, config: &VaultConfig) -> Result<i128, Error> {
    let mut state = load_state(env)?;
    let vault = env.current_contract_address();
    let token_client = token::Client::new(env, &config.asset);

    let actual_idle = token_client.balance(&vault);
    let accounted_idle = state
        .total_managed_assets
        .checked_sub(state.deployed_principal)
        .ok_or(Error::MathOverflow)?;
    // Only sweep accounted vault liquidity (never sweep unallocated surplus before reconciliation)
    let available_idle = actual_idle.min(accounted_idle);

    let target_reserve = mul_div_floor(
        state.total_managed_assets,
        config.sweep_threshold_bps as i128,
        BPS_DENOMINATOR,
    )?;

    if available_idle <= target_reserve {
        return Ok(0);
    }

    let sweepable = available_idle
        .checked_sub(target_reserve)
        .ok_or(Error::MathOverflow)?;

    let bal_before = actual_idle;

    // Authorize `yield_adapter` to pull `sweepable` from this vault contract via SEP-41 transfer.
    // Must be called immediately before `yield_client.deposit(...)` with no intervening contract calls.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: config.asset.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (vault.clone(), config.yield_adapter.clone(), sweepable).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);

    let yield_client = YieldAdapterClient::new(env, &config.yield_adapter);
    let _accepted = yield_client.deposit(&vault, &sweepable);
    let bal_after = token_client.balance(&vault);
    let actual_swept = bal_before.saturating_sub(bal_after);

    if actual_swept > 0 {
        state.deployed_principal = state
            .deployed_principal
            .checked_add(actual_swept)
            .ok_or(Error::MathOverflow)?;
        save_state(env, &state);

        SweepToYieldEvent {
            amount_swept: actual_swept,
            deployed_principal: state.deployed_principal,
            idle_remaining: bal_after,
        }
        .publish(env);
    }

    Ok(actual_swept)
}

#[cfg(test)]
mod test;
