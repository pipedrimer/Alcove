#![no_std]

//! # Alcove vault
//!
//! One contract that holds many customers' balances of one token.
//!
//! - Every account has one owner, set once. Only the owner's signature can withdraw.
//! - To pay a platform, the owner approves an amount for one order (`place_hold`). That platform
//!   can collect up to the amount, once, before it expires. Everything else stays withdrawable.
//! - Accounts are numbers inside the vault's `W...` addresses (CAP-0084), so a customer needs no
//!   contract of their own and a payment needs no memo.
//! - The tokens never leave the vault except by `withdraw` and `collect_hold`. Nothing is lent
//!   or invested, and balances are exact.
//! - The admin can pause new deposits and replace the operator. It cannot move money, change an
//!   owner, stop withdrawals or replace this code.

pub mod events;
pub mod types;

use soroban_sdk::{
    contract, contractimpl, symbol_short, token, Address, BytesN, Env, MuxedAddress, Symbol, Vec,
};

use crate::{
    events::{
        ConfigUpdatedEvent, DepositEvent, HoldCollectedEvent, HoldPlacedEvent, HoldReleasedEvent,
        OwnerSetEvent, TransferCreditedEvent, WithdrawEvent,
    },
    types::{
        DataKey, Error, Hold, SubAccount, VaultConfig, VaultMetrics, VaultTotals,
        CREDITED_TRANSFER_TTL, INSTANCE_BUMP_AMOUNT, INSTANCE_LIFETIME_THRESHOLD, MAX_HOLD_SECS,
        MAX_OPEN_HOLDS, PERSISTENT_BUMP_AMOUNT, PERSISTENT_LIFETIME_THRESHOLD,
    },
};

#[contract]
pub struct AlcoveVault;

#[contractimpl]
impl AlcoveVault {
    /// Runs once, inside the transaction that deploys the vault.
    pub fn __constructor(env: Env, admin: Address, operator: Address, asset: Address) {
        let config = VaultConfig {
            admin,
            operator,
            asset,
            paused: false,
        };
        let totals = VaultTotals {
            balance: 0,
            funded_accounts: 0,
        };
        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::Totals, &totals);
        bump_instance(&env);
    }

    // ── Paying in ────────────────────────────────────────────────────────────

    /// Claims an unused account number for `owner`, so that whoever pays in later gets no
    /// control over the money. Anyone can claim a free number. Ownership is permanent. Number
    /// `0` cannot be claimed.
    pub fn register_sub_account(env: Env, owner: Address, muxed_id: u64) -> Result<(), Error> {
        owner.require_auth();
        if muxed_id == 0 {
            return Err(Error::InvalidMuxedTarget);
        }
        let mut sub = load_sub_account(&env, muxed_id);
        if sub.owner.is_some() {
            return Err(Error::SubAccountTaken);
        }
        set_owner(&env, &mut sub, owner);
        save_sub_account(&env, &sub);
        bump_instance(&env);
        Ok(())
    }

    /// Moves `amount` from `from` into the account named by the `W...` address `to`. Anyone can
    /// pay into any account. If the account has no owner yet, `from` becomes the owner.
    pub fn deposit_muxed(
        env: Env,
        from: Address,
        to: MuxedAddress,
        amount: i128,
    ) -> Result<u64, Error> {
        let config = load_config(&env);
        if config.paused {
            return Err(Error::VaultPaused);
        }
        if to.address() != env.current_contract_address() {
            return Err(Error::InvalidMuxedTarget);
        }
        from.require_auth();

        let muxed_id = to.id().unwrap_or(0);
        credit(&env, muxed_id, amount, &from)?;
        token::Client::new(&env, &config.asset).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );

        DepositEvent {
            muxed_id,
            from,
            amount,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(muxed_id)
    }

    /// Credits a plain token transfer that was sent to a `W...` address of this vault without
    /// calling the vault. Token contracts do not notify the receiver, so an off-chain operator
    /// has to report the transfer.
    ///
    /// The contract limits what the operator can do: `(tx_hash, event_index)` is accepted once,
    /// and the total credited can never exceed the tokens that arrived. It cannot verify the
    /// account or sender itself, so those are published in the event for anyone to compare.
    /// `sender` becomes the owner if the account has none.
    pub fn credit_transfer(
        env: Env,
        muxed_id: u64,
        sender: Address,
        amount: i128,
        tx_hash: BytesN<32>,
        event_index: u32,
    ) -> Result<(), Error> {
        let config = load_config(&env);
        config.operator.require_auth();

        let key = DataKey::CreditedTransfer(tx_hash.clone(), event_index);
        if env.storage().temporary().has(&key) {
            return Err(Error::TransferAlreadyCredited);
        }
        if amount > unallocated(&env, &config) {
            return Err(Error::InsufficientUnallocatedSurplus);
        }
        credit(&env, muxed_id, amount, &sender)?;
        env.storage().temporary().set(&key, &true);
        env.storage()
            .temporary()
            .extend_ttl(&key, CREDITED_TRANSFER_TTL, CREDITED_TRANSFER_TTL);

        TransferCreditedEvent {
            muxed_id,
            sender,
            amount,
            tx_hash,
            event_index,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(())
    }

    /// Whether a plain transfer was already credited (remembered for about 30 days).
    pub fn is_transfer_credited(env: Env, tx_hash: BytesN<32>, event_index: u32) -> bool {
        env.storage()
            .temporary()
            .has(&DataKey::CreditedTransfer(tx_hash, event_index))
    }

    // ── Taking money out ─────────────────────────────────────────────────────

    /// Pays `amount` to `recipient`. Needs the signature of the account's owner and nothing
    /// else, and works while the vault is paused. Amounts on hold cannot be withdrawn until the
    /// hold is collected, released or expires.
    pub fn withdraw(
        env: Env,
        muxed_id: u64,
        owner: Address,
        amount: i128,
        recipient: Address,
    ) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let sub = load_owned(&env, muxed_id, &owner)?;
        if amount > sub.balance {
            return Err(Error::InsufficientBalance);
        }
        if amount > sub.balance - held_amount(&open_holds(&env, muxed_id)) {
            return Err(Error::FundsOnHold);
        }
        pay_out(&env, sub, &recipient, amount)?;

        WithdrawEvent {
            muxed_id,
            recipient,
            amount,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(())
    }

    // ── Holds: pay a platform without handing it the balance ─────────────────

    /// Reserves `amount` of the owner's balance for `platform` until `expires_at` (Unix seconds,
    /// at most 30 days ahead). Only the owner can approve a hold, and cannot take it back before
    /// it expires, so the platform knows it can be paid. `order_id` is the platform's own number
    /// for the order.
    pub fn place_hold(
        env: Env,
        muxed_id: u64,
        owner: Address,
        platform: Address,
        order_id: u64,
        amount: i128,
        expires_at: u64,
    ) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let sub = load_owned(&env, muxed_id, &owner)?;
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now.saturating_add(MAX_HOLD_SECS) {
            return Err(Error::InvalidHold);
        }

        let mut holds = open_holds(&env, muxed_id);
        if holds.len() >= MAX_OPEN_HOLDS {
            return Err(Error::TooManyHolds);
        }
        if holds
            .iter()
            .any(|h| h.order_id == order_id && h.platform == platform)
        {
            return Err(Error::InvalidHold);
        }
        if amount > sub.balance - held_amount(&holds) {
            return Err(Error::InsufficientBalance);
        }

        holds.push_back(Hold {
            platform: platform.clone(),
            order_id,
            amount,
            expires_at,
        });
        save_holds(&env, muxed_id, &holds);
        // Keeps the account record alive at least as long as the hold.
        save_sub_account(&env, &sub);

        HoldPlacedEvent {
            muxed_id,
            platform,
            order_id,
            amount,
            expires_at,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(())
    }

    /// Pays `amount` of an open hold to `recipient`. Only the platform named in the hold can call
    /// this, once, for at most the approved amount. Whatever it leaves is free again at once.
    /// Works while the vault is paused, like `withdraw`.
    pub fn collect_hold(
        env: Env,
        platform: Address,
        muxed_id: u64,
        order_id: u64,
        amount: i128,
        recipient: Address,
    ) -> Result<(), Error> {
        platform.require_auth();
        let hold = take_hold(&env, muxed_id, &platform, order_id)?;
        if amount <= 0 || amount > hold.amount {
            return Err(Error::InvalidAmount);
        }
        pay_out(&env, load_sub_account(&env, muxed_id), &recipient, amount)?;

        HoldCollectedEvent {
            muxed_id,
            platform,
            order_id,
            recipient,
            collected: amount,
            returned: hold.amount - amount,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(())
    }

    /// Ends an open hold without taking anything, for example when an order is cancelled.
    /// Only the platform named in the hold can call this.
    pub fn release_hold(
        env: Env,
        platform: Address,
        muxed_id: u64,
        order_id: u64,
    ) -> Result<(), Error> {
        platform.require_auth();
        let hold = take_hold(&env, muxed_id, &platform, order_id)?;

        HoldReleasedEvent {
            muxed_id,
            platform,
            order_id,
            amount: hold.amount,
        }
        .publish(&env);
        bump_instance(&env);
        Ok(())
    }

    // ── Admin ────────────────────────────────────────────────────────────────

    /// Pauses or resumes new deposits. Everything else keeps working.
    pub fn set_paused(env: Env, paused: bool) {
        let mut config = load_config(&env);
        config.admin.require_auth();
        config.paused = paused;
        save_config(&env, &config, symbol_short!("paused"));
    }

    /// Replaces the operator that credits plain transfers.
    pub fn set_operator(env: Env, operator: Address) {
        let mut config = load_config(&env);
        config.admin.require_auth();
        config.operator = operator;
        save_config(&env, &config, symbol_short!("operator"));
    }

    // ── Reading ──────────────────────────────────────────────────────────────

    /// The account's owner and balance. An unused number has no owner and a zero balance.
    pub fn get_sub_account(env: Env, muxed_id: u64) -> SubAccount {
        load_sub_account(&env, muxed_id)
    }

    /// The account's open holds. Expired holds are not listed.
    pub fn get_holds(env: Env, muxed_id: u64) -> Vec<Hold> {
        open_holds(&env, muxed_id)
    }

    /// What the owner can withdraw now: the balance minus the open holds.
    pub fn get_available(env: Env, muxed_id: u64) -> i128 {
        load_sub_account(&env, muxed_id).balance - held_amount(&open_holds(&env, muxed_id))
    }

    pub fn get_vault_metrics(env: Env) -> VaultMetrics {
        let config = load_config(&env);
        let totals = load_totals(&env);
        let token_balance = vault_tokens(&env, &config);
        VaultMetrics {
            total_balance: totals.balance,
            token_balance,
            unallocated: token_balance - totals.balance,
            funded_accounts: totals.funded_accounts,
            paused: config.paused,
        }
    }

    pub fn get_config(env: Env) -> VaultConfig {
        load_config(&env)
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// The constructor writes both records, so they always exist.
fn load_config(env: &Env) -> VaultConfig {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn load_totals(env: &Env) -> VaultTotals {
    env.storage().instance().get(&DataKey::Totals).unwrap()
}

fn save_config(env: &Env, config: &VaultConfig, field: Symbol) {
    env.storage().instance().set(&DataKey::Config, config);
    ConfigUpdatedEvent { field }.publish(env);
    bump_instance(env);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
}

fn load_sub_account(env: &Env, muxed_id: u64) -> SubAccount {
    env.storage()
        .persistent()
        .get(&DataKey::SubAccount(muxed_id))
        .unwrap_or(SubAccount {
            muxed_id,
            owner: None,
            balance: 0,
        })
}

/// Loads an account for an action that only its owner may take.
fn load_owned(env: &Env, muxed_id: u64, owner: &Address) -> Result<SubAccount, Error> {
    owner.require_auth();
    let sub = load_sub_account(env, muxed_id);
    if sub.owner.as_ref() != Some(owner) {
        return Err(Error::Unauthorized);
    }
    Ok(sub)
}

fn save_sub_account(env: &Env, sub: &SubAccount) {
    save_persistent(env, &DataKey::SubAccount(sub.muxed_id), sub);
}

fn save_persistent<V>(env: &Env, key: &DataKey, value: &V)
where
    V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>,
{
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(
        key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn set_owner(env: &Env, sub: &mut SubAccount, owner: Address) {
    sub.owner = Some(owner.clone());
    OwnerSetEvent {
        muxed_id: sub.muxed_id,
        owner,
    }
    .publish(env);
}

/// The holds that still count. Expired ones are left out, so they need no transaction to end.
fn open_holds(env: &Env, muxed_id: u64) -> Vec<Hold> {
    let stored: Vec<Hold> = env
        .storage()
        .persistent()
        .get(&DataKey::Holds(muxed_id))
        .unwrap_or(Vec::new(env));
    let now = env.ledger().timestamp();
    let mut open = Vec::new(env);
    for hold in stored.iter() {
        if hold.expires_at > now {
            open.push_back(hold);
        }
    }
    open
}

/// Never more than the account's balance, because `place_hold` checks the sum and `withdraw`
/// leaves it in place.
fn held_amount(holds: &Vec<Hold>) -> i128 {
    holds.iter().map(|h| h.amount).sum()
}

fn save_holds(env: &Env, muxed_id: u64, holds: &Vec<Hold>) {
    let key = DataKey::Holds(muxed_id);
    if holds.is_empty() {
        env.storage().persistent().remove(&key);
    } else {
        save_persistent(env, &key, holds);
    }
}

/// Takes the hold of `platform` for `order_id` out of the account's open holds.
fn take_hold(env: &Env, muxed_id: u64, platform: &Address, order_id: u64) -> Result<Hold, Error> {
    let mut holds = open_holds(env, muxed_id);
    let index = holds
        .iter()
        .position(|h| h.order_id == order_id && &h.platform == platform)
        .ok_or(Error::HoldNotFound)? as u32;
    let hold = holds.get(index).ok_or(Error::HoldNotFound)?;
    holds.remove(index);
    save_holds(env, muxed_id, &holds);
    Ok(hold)
}

/// Adds `amount` to an account. `payer` becomes the owner if the account has none, because
/// nobody, not even the admin, could withdraw money without an owner.
fn credit(env: &Env, muxed_id: u64, amount: i128, payer: &Address) -> Result<(), Error> {
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }
    if muxed_id == 0 {
        return Err(Error::InvalidMuxedTarget);
    }
    let mut sub = load_sub_account(env, muxed_id);
    if sub.owner.is_none() {
        set_owner(env, &mut sub, payer.clone());
    }
    let mut totals = load_totals(env);
    if sub.balance == 0 {
        totals.funded_accounts += 1;
    }
    sub.balance = sub
        .balance
        .checked_add(amount)
        .ok_or(Error::MathOverflow)?;
    totals.balance = totals
        .balance
        .checked_add(amount)
        .ok_or(Error::MathOverflow)?;
    save_sub_account(env, &sub);
    env.storage().instance().set(&DataKey::Totals, &totals);
    Ok(())
}

/// Takes `amount` out of an account and sends the tokens. Callers check who may move the money.
fn pay_out(
    env: &Env,
    mut sub: SubAccount,
    recipient: &Address,
    amount: i128,
) -> Result<(), Error> {
    if amount > sub.balance {
        return Err(Error::InsufficientBalance);
    }
    let mut totals = load_totals(env);
    sub.balance -= amount;
    totals.balance -= amount;
    if sub.balance == 0 {
        totals.funded_accounts -= 1;
    }
    save_sub_account(env, &sub);
    env.storage().instance().set(&DataKey::Totals, &totals);
    token::Client::new(env, &load_config(env).asset).transfer(
        &env.current_contract_address(),
        recipient,
        &amount,
    );
    Ok(())
}

fn vault_tokens(env: &Env, config: &VaultConfig) -> i128 {
    token::Client::new(env, &config.asset).balance(&env.current_contract_address())
}

/// Tokens that arrived by plain transfer and belong to no account yet.
fn unallocated(env: &Env, config: &VaultConfig) -> i128 {
    vault_tokens(env, config) - load_totals(env).balance
}

#[cfg(test)]
mod test;
