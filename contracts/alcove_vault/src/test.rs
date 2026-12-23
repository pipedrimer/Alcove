extern crate std;

use soroban_sdk::{
    testutils::{
        storage::Instance as _, Address as _, Ledger as _, MockAuth, MockAuthInvoke,
        MuxedAddress as _,
    },
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env, IntoVal, MuxedAddress,
};
use std::vec::Vec as StdVec;

use crate::{
    types::{Error, MAX_HOLD_SECS, MAX_OPEN_HOLDS},
    AlcoveVault, AlcoveVaultClient,
};

const XLM: i128 = 10_000_000;
const NOW: u64 = 1_800_000_000;
const SOON: u64 = NOW + 3_600;

struct Fixture {
    env: Env,
    admin: Address,
    operator: Address,
    token: TokenClient<'static>,
    mint: StellarAssetClient<'static>,
    vault_id: Address,
    vault: AlcoveVaultClient<'static>,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(NOW);
        let admin = Address::generate(&env);
        let operator = Address::generate(&env);
        let asset = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let vault_id = env.register(AlcoveVault, (&admin, &operator, &asset));
        Fixture {
            token: TokenClient::new(&env, &asset),
            mint: StellarAssetClient::new(&env, &asset),
            vault: AlcoveVaultClient::new(&env, &vault_id),
            env,
            admin,
            operator,
            vault_id,
        }
    }

    fn wallet(&self, amount: i128) -> Address {
        let wallet = Address::generate(&self.env);
        self.mint.mint(&wallet, &amount);
        wallet
    }

    fn w_address(&self, id: u64) -> MuxedAddress {
        MuxedAddress::new(self.vault_id.clone(), id)
    }

    fn deposit(&self, from: &Address, id: u64, amount: i128) {
        self.vault.deposit_muxed(from, &self.w_address(id), &amount);
    }

    /// An owner with 100 XLM in account 7, plus a shop.
    fn with_customer() -> (Self, Address, Address) {
        let fx = Self::new();
        let owner = fx.wallet(100 * XLM);
        fx.deposit(&owner, 7, 100 * XLM);
        let shop = Address::generate(&fx.env);
        (fx, owner, shop)
    }
}

// ── Accounts and deposits ────────────────────────────────────────────────────

#[test]
fn test_a_w_address_deposit_reaches_only_the_account_it_names() {
    let fx = Fixture::new();
    for id in [1, 2, u64::MAX] {
        let customer = fx.wallet(500 * XLM);
        let amount = (id % 100 + 1) as i128 * XLM;
        assert_eq!(
            fx.vault
                .deposit_muxed(&customer, &fx.w_address(id), &amount),
            id
        );
        let account = fx.vault.get_sub_account(&id);
        assert_eq!(account.balance, amount);
        assert_eq!(account.owner, Some(customer));
    }
    assert_eq!(fx.vault.get_sub_account(&3).balance, 0);
    assert_eq!(fx.vault.get_vault_metrics().funded_accounts, 3);
}

#[test]
fn test_deposits_to_other_contracts_or_without_a_number_are_refused() {
    let fx = Fixture::new();
    let customer = fx.wallet(10 * XLM);
    let elsewhere = MuxedAddress::new(Address::generate(&fx.env), 1);
    let no_number: MuxedAddress = fx.vault_id.clone().into();
    for target in [elsewhere, no_number, fx.w_address(0)] {
        assert_eq!(
            fx.vault.try_deposit_muxed(&customer, &target, &XLM),
            Err(Ok(Error::InvalidMuxedTarget))
        );
    }
    for wrong in [0, -1] {
        assert_eq!(
            fx.vault
                .try_deposit_muxed(&customer, &fx.w_address(1), &wrong),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(fx.token.balance(&customer), 10 * XLM);
}

#[test]
fn test_the_first_payer_owns_an_unclaimed_account_for_good() {
    let fx = Fixture::new();
    let alice = fx.wallet(100 * XLM);
    let bob = fx.wallet(100 * XLM);
    fx.deposit(&alice, 42, 100 * XLM);
    fx.deposit(&bob, 42, 50 * XLM);
    assert_eq!(
        fx.vault.try_withdraw(&42, &bob, &XLM, &bob),
        Err(Ok(Error::Unauthorized))
    );
    fx.vault.withdraw(&42, &alice, &(150 * XLM), &alice);
    assert_eq!(fx.token.balance(&alice), 150 * XLM);

    // Emptying the account does not free it for someone else
    fx.deposit(&bob, 42, 10 * XLM);
    assert_eq!(fx.vault.get_sub_account(&42).owner, Some(alice));
}

#[test]
fn test_claiming_first_keeps_control_away_from_payers() {
    let fx = Fixture::new();
    let owner = fx.wallet(0);
    let payer = fx.wallet(100 * XLM);
    fx.vault.register_sub_account(&owner, &77);
    assert_eq!(
        fx.vault.try_register_sub_account(&payer, &77),
        Err(Ok(Error::SubAccountTaken))
    );
    assert_eq!(
        fx.vault.try_register_sub_account(&owner, &0),
        Err(Ok(Error::InvalidMuxedTarget))
    );
    fx.deposit(&payer, 77, 100 * XLM);
    assert_eq!(
        fx.vault.try_withdraw(&77, &payer, &XLM, &payer),
        Err(Ok(Error::Unauthorized))
    );
    fx.vault.withdraw(&77, &owner, &(100 * XLM), &owner);
}

#[test]
fn test_vault_state_does_not_grow_with_the_number_of_accounts() {
    let fx = Fixture::new();
    let customer = fx.wallet(1_000 * XLM);
    for id in 1..=300u64 {
        fx.deposit(&customer, id, XLM);
    }
    fx.deposit(&customer, 1, XLM);
    assert_eq!(fx.vault.get_vault_metrics().funded_accounts, 300);
    fx.vault.withdraw(&1, &customer, &(2 * XLM), &customer);
    assert_eq!(fx.vault.get_vault_metrics().funded_accounts, 299);
    fx.env.as_contract(&fx.vault_id, || {
        assert_eq!(fx.env.storage().instance().all().len(), 2);
    });
}

// ── Plain transfers ──────────────────────────────────────────────────────────

#[test]
fn test_plain_transfers_are_credited_once_and_only_if_received() {
    let (fx, _, _) = Fixture::with_customer();
    let sender = fx.wallet(50 * XLM);
    let tx = BytesN::from_array(&fx.env, &[7; 32]);
    let credit = |amount: i128, index: u32| {
        fx.vault
            .try_credit_transfer(&777, &sender, &amount, &tx, &index)
    };

    // Nothing was sent. The other customer's 100 XLM cannot be handed out.
    assert_eq!(
        credit(1, 0),
        Err(Ok(Error::InsufficientUnallocatedSurplus))
    );
    fx.token
        .transfer(&sender, &fx.w_address(777), &(25 * XLM));
    assert_eq!(fx.vault.get_vault_metrics().unallocated, 25 * XLM);
    assert_eq!(
        credit(25 * XLM + 1, 0),
        Err(Ok(Error::InsufficientUnallocatedSurplus))
    );
    assert_eq!(credit(-1, 0), Err(Ok(Error::InvalidAmount)));

    assert!(!fx.vault.is_transfer_credited(&tx, &0));
    assert_eq!(credit(25 * XLM, 0), Ok(Ok(())));
    assert!(fx.vault.is_transfer_credited(&tx, &0));
    assert_eq!(fx.vault.get_sub_account(&777).balance, 25 * XLM);

    // A second transfer is waiting. Reporting the first one again must not consume it.
    fx.token
        .transfer(&sender, &fx.w_address(777), &(25 * XLM));
    assert_eq!(
        credit(25 * XLM, 0),
        Err(Ok(Error::TransferAlreadyCredited))
    );
    assert_eq!(credit(25 * XLM, 1), Ok(Ok(())));
    fx.vault.withdraw(&777, &sender, &(50 * XLM), &sender);
}

#[test]
fn test_a_plain_transfer_to_a_claimed_account_belongs_to_its_owner() {
    let fx = Fixture::new();
    let owner = fx.wallet(0);
    let payer = fx.wallet(50 * XLM);
    fx.vault.register_sub_account(&owner, &2024);
    fx.token.transfer(&payer, &fx.w_address(2024), &(50 * XLM));
    let tx = BytesN::from_array(&fx.env, &[9; 32]);
    fx.vault
        .credit_transfer(&2024, &payer, &(50 * XLM), &tx, &0);
    assert_eq!(
        fx.vault.try_withdraw(&2024, &payer, &XLM, &payer),
        Err(Ok(Error::Unauthorized))
    );
    fx.vault.withdraw(&2024, &owner, &(50 * XLM), &owner);
    assert_eq!(fx.token.balance(&owner), 50 * XLM);
}

#[test]
#[should_panic(expected = "Auth")]
fn test_only_the_operator_can_credit_transfers() {
    let fx = Fixture::new();
    let sender = fx.wallet(XLM);
    let tx = BytesN::from_array(&fx.env, &[1; 32]);
    fx.token.transfer(&sender, &fx.w_address(5), &XLM);
    // Signed by the admin instead of the operator
    fx.vault
        .mock_auths(&[MockAuth {
            address: &fx.admin,
            invoke: &MockAuthInvoke {
                contract: &fx.vault_id,
                fn_name: "credit_transfer",
                args: (5u64, sender.clone(), XLM, tx.clone(), 0u32).into_val(&fx.env),
                sub_invokes: &[],
            },
        }])
        .credit_transfer(&5, &sender, &XLM, &tx, &0);
}

// ── Withdrawals and admin powers ─────────────────────────────────────────────

#[test]
fn test_nobody_but_the_owner_can_withdraw() {
    let (fx, owner, shop) = Fixture::with_customer();
    for outsider in [&shop, &fx.admin, &fx.operator] {
        assert_eq!(
            fx.vault.try_withdraw(&7, outsider, &1, outsider),
            Err(Ok(Error::Unauthorized))
        );
    }
    // Naming the owner without their signature does not help
    fx.env.set_auths(&[]);
    assert!(fx.vault.try_withdraw(&7, &owner, &1, &shop).is_err());
    assert_eq!(fx.vault.get_sub_account(&7).balance, 100 * XLM);
}

#[test]
fn test_withdrawals_are_exact() {
    let (fx, owner, _) = Fixture::with_customer();
    let other = Address::generate(&fx.env);
    for wrong in [0, -1] {
        assert_eq!(
            fx.vault.try_withdraw(&7, &owner, &wrong, &owner),
            Err(Ok(Error::InvalidAmount))
        );
    }
    assert_eq!(
        fx.vault.try_withdraw(&7, &owner, &(100 * XLM + 1), &owner),
        Err(Ok(Error::InsufficientBalance))
    );
    fx.vault.withdraw(&7, &owner, &1, &other);
    assert_eq!(fx.token.balance(&other), 1);
    fx.vault.withdraw(&7, &owner, &(100 * XLM - 1), &owner);
    assert_eq!(fx.token.balance(&fx.vault_id), 0);
}

#[test]
fn test_a_pause_stops_new_deposits_and_nothing_else() {
    let (fx, owner, shop) = Fixture::with_customer();
    let payer = fx.wallet(20 * XLM);
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(30 * XLM), &SOON);
    fx.token.transfer(&payer, &fx.w_address(7), &(10 * XLM));

    fx.vault.set_paused(&true);
    assert_eq!(
        fx.vault.try_deposit_muxed(&payer, &fx.w_address(7), &XLM),
        Err(Ok(Error::VaultPaused))
    );
    let tx = BytesN::from_array(&fx.env, &[3; 32]);
    fx.vault.credit_transfer(&7, &payer, &(10 * XLM), &tx, &0);
    fx.vault.collect_hold(&shop, &7, &1, &(30 * XLM), &shop);
    fx.vault.place_hold(&7, &owner, &shop, &2, &XLM, &SOON);
    fx.vault.release_hold(&shop, &7, &2);
    fx.vault.withdraw(&7, &owner, &(80 * XLM), &owner);
    assert_eq!(fx.token.balance(&fx.vault_id), 0);

    fx.vault.set_paused(&false);
    fx.deposit(&payer, 7, XLM);
}

#[test]
fn test_the_admin_can_only_pause_and_replace_the_operator() {
    let fx = Fixture::new();
    let before = fx.vault.get_config();
    let operator = Address::generate(&fx.env);
    fx.vault.set_operator(&operator);
    let after = fx.vault.get_config();
    assert_eq!(after.operator, operator);
    assert_eq!((after.admin, after.asset), (before.admin, before.asset));

    fx.env.set_auths(&[]);
    assert!(fx.vault.try_set_operator(&fx.operator).is_err());
    assert!(fx.vault.try_set_paused(&true).is_err());
}

// ── Holds ────────────────────────────────────────────────────────────────────

#[test]
fn test_hold_reserves_only_the_approved_amount() {
    let (fx, owner, shop) = Fixture::with_customer();
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(30 * XLM), &SOON);
    assert_eq!(fx.vault.get_holds(&7).len(), 1);
    assert_eq!(fx.vault.get_available(&7), 70 * XLM);
    assert_eq!(fx.vault.get_sub_account(&7).balance, 100 * XLM);
    assert_eq!(
        fx.vault.try_withdraw(&7, &owner, &(70 * XLM + 1), &owner),
        Err(Ok(Error::FundsOnHold))
    );
    fx.vault.withdraw(&7, &owner, &(70 * XLM), &owner);

    // The shop can still be paid in full, and only once
    fx.vault.collect_hold(&shop, &7, &1, &(30 * XLM), &shop);
    assert_eq!(fx.token.balance(&shop), 30 * XLM);
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &1, &shop),
        Err(Ok(Error::HoldNotFound))
    );
}

#[test]
fn test_platform_cannot_take_more_than_the_hold() {
    let (fx, owner, shop) = Fixture::with_customer();
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &XLM, &shop),
        Err(Ok(Error::HoldNotFound))
    );
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(30 * XLM), &SOON);
    for wrong in [0, -1, 30 * XLM + 1] {
        assert_eq!(
            fx.vault.try_collect_hold(&shop, &7, &1, &wrong, &shop),
            Err(Ok(Error::InvalidAmount))
        );
    }
    let other = Address::generate(&fx.env);
    assert_eq!(
        fx.vault.try_collect_hold(&other, &7, &1, &XLM, &other),
        Err(Ok(Error::HoldNotFound))
    );

    // Failed attempts leave the hold in place; a smaller collection frees the rest
    fx.vault.collect_hold(&shop, &7, &1, &(20 * XLM), &shop);
    assert_eq!(fx.token.balance(&shop), 20 * XLM);
    assert_eq!(fx.vault.get_available(&7), 80 * XLM);
}

#[test]
fn test_a_hold_does_not_touch_another_account_of_the_same_owner() {
    let (fx, owner, shop) = Fixture::with_customer();
    fx.mint.mint(&owner, &(50 * XLM));
    fx.deposit(&owner, 8, 50 * XLM);
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(30 * XLM), &SOON);
    assert_eq!(fx.vault.get_available(&8), 50 * XLM);
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &8, &1, &XLM, &shop),
        Err(Ok(Error::HoldNotFound))
    );
}

#[test]
fn test_hold_ends_by_itself_when_it_expires() {
    let (fx, owner, shop) = Fixture::with_customer();
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(100 * XLM), &SOON);
    fx.env.ledger().set_timestamp(SOON - 1);
    assert_eq!(
        fx.vault.try_withdraw(&7, &owner, &XLM, &owner),
        Err(Ok(Error::FundsOnHold))
    );
    fx.env.ledger().set_timestamp(SOON);
    assert_eq!(
        fx.vault.try_collect_hold(&shop, &7, &1, &XLM, &shop),
        Err(Ok(Error::HoldNotFound))
    );
    assert_eq!(fx.vault.get_holds(&7).len(), 0);
    fx.vault.withdraw(&7, &owner, &(100 * XLM), &owner);
}

#[test]
fn test_platform_can_release_a_hold_early() {
    let (fx, owner, shop) = Fixture::with_customer();
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(60 * XLM), &SOON);
    // The owner cannot, or the platform could not rely on the hold
    assert_eq!(
        fx.vault.try_release_hold(&owner, &7, &1),
        Err(Ok(Error::HoldNotFound))
    );
    fx.vault.release_hold(&shop, &7, &1);
    assert_eq!(fx.vault.get_available(&7), 100 * XLM);
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(10 * XLM), &SOON);
    assert_eq!(fx.vault.get_available(&7), 90 * XLM);
}

#[test]
fn test_hold_limits() {
    let (fx, owner, shop) = Fixture::with_customer();
    let place = |who: &Address, order: u64, amount: i128, at: u64| {
        fx.vault
            .try_place_hold(&7, who, &shop, &order, &amount, &at)
    };
    assert_eq!(place(&shop, 1, XLM, SOON), Err(Ok(Error::Unauthorized)));
    assert_eq!(place(&owner, 1, 0, SOON), Err(Ok(Error::InvalidAmount)));
    assert_eq!(place(&owner, 1, XLM, NOW), Err(Ok(Error::InvalidHold)));
    assert_eq!(
        place(&owner, 1, XLM, NOW + MAX_HOLD_SECS + 1),
        Err(Ok(Error::InvalidHold))
    );
    assert_eq!(
        place(&owner, 1, 100 * XLM + 1, SOON),
        Err(Ok(Error::InsufficientBalance))
    );

    // Holds add up and can never exceed the balance
    assert_eq!(place(&owner, 1, 95 * XLM, SOON), Ok(Ok(())));
    assert_eq!(place(&owner, 1, XLM, SOON), Err(Ok(Error::InvalidHold)));
    assert_eq!(
        place(&owner, 2, 6 * XLM, SOON),
        Err(Ok(Error::InsufficientBalance))
    );
    fx.vault.release_hold(&shop, &7, &1);

    for order in 0..MAX_OPEN_HOLDS as u64 {
        assert_eq!(place(&owner, order, XLM, SOON), Ok(Ok(())));
    }
    assert_eq!(place(&owner, 99, XLM, SOON), Err(Ok(Error::TooManyHolds)));
    // Expired holds make room without anyone cleaning up
    fx.env.ledger().set_timestamp(SOON);
    assert_eq!(place(&owner, 99, XLM, SOON + 60), Ok(Ok(())));
    assert_eq!(fx.vault.get_holds(&7).len(), 1);
}

#[test]
fn test_only_the_right_signatures_move_held_money() {
    let (fx, owner, shop) = Fixture::with_customer();
    fx.vault
        .place_hold(&7, &owner, &shop, &1, &(30 * XLM), &SOON);
    fx.env.set_auths(&[]);
    assert!(fx
        .vault
        .try_place_hold(&7, &owner, &shop, &2, &XLM, &SOON)
        .is_err());
    assert!(fx
        .vault
        .try_collect_hold(&shop, &7, &1, &XLM, &shop)
        .is_err());
    assert!(fx.vault.try_release_hold(&shop, &7, &1).is_err());
    assert_eq!(fx.vault.get_available(&7), 70 * XLM);
}

// ── Everything together ──────────────────────────────────────────────────────

/// Thousands of random actions, valid and invalid. After each one, the balances must match a
/// separate model, holds must be covered, and the vault must hold exactly what it owes.
#[test]
fn test_random_actions_never_create_or_lose_money() {
    #[derive(Clone)]
    struct ModelHold {
        order: u64,
        amount: i128,
        ends: u64,
    }
    let fx = Fixture::new();
    fx.env.cost_estimate().disable_resource_limits();
    let shop = fx.wallet(0);
    let owners: StdVec<Address> = (0..3).map(|_| fx.wallet(1_000)).collect();
    let mut balances = [0i128; 3];
    let mut holds: [StdVec<ModelHold>; 3] = Default::default();
    let (mut collected, mut now, mut seed) = (0i128, NOW, 0x9e37_79b9_7f4a_7c15u64);
    let mut random = |limit: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % limit
    };
    let mut done = [0u32; 5];

    for step in 0..3_000u64 {
        let i = random(3) as usize;
        let id = i as u64 + 1;
        let owner = &owners[i];
        let amount = random(400) as i128;
        holds[i].retain(|h| h.ends > now);
        let held: i128 = holds[i].iter().map(|h| h.amount).sum();

        let action = random(5) as usize;
        let ok = match action {
            0 => {
                let expected = amount > 0 && amount <= fx.token.balance(owner);
                let ok = matches!(
                    fx.vault
                        .try_deposit_muxed(owner, &fx.w_address(id), &amount),
                    Ok(Ok(_))
                );
                assert_eq!(ok, expected);
                if ok {
                    balances[i] += amount;
                }
                ok
            }
            1 => {
                let expected = amount > 0 && amount <= balances[i] - held;
                let ok = fx.vault.try_withdraw(&id, owner, &amount, owner) == Ok(Ok(()));
                assert_eq!(ok, expected);
                if ok {
                    balances[i] -= amount;
                }
                ok
            }
            2 => {
                let ends = now + 1 + random(500);
                let expected =
                    amount > 0 && amount <= balances[i] - held && holds[i].len() < 10;
                let ok = fx
                    .vault
                    .try_place_hold(&id, owner, &shop, &step, &amount, &ends)
                    == Ok(Ok(()));
                assert_eq!(ok, expected);
                if ok {
                    holds[i].push(ModelHold {
                        order: step,
                        amount,
                        ends,
                    });
                }
                ok
            }
            _ if holds[i].is_empty() => {
                assert!(fx
                    .vault
                    .try_collect_hold(&shop, &id, &step, &1, &shop)
                    .is_err());
                false
            }
            3 => {
                let at = random(holds[i].len() as u64) as usize;
                let hold = holds[i][at].clone();
                let expected = amount > 0 && amount <= hold.amount;
                let ok = fx
                    .vault
                    .try_collect_hold(&shop, &id, &hold.order, &amount, &shop)
                    == Ok(Ok(()));
                assert_eq!(ok, expected);
                if ok {
                    holds[i].remove(at);
                    balances[i] -= amount;
                    collected += amount;
                }
                ok
            }
            _ => {
                let at = random(holds[i].len() as u64) as usize;
                let hold = holds[i].remove(at);
                fx.vault.release_hold(&shop, &id, &hold.order);
                true
            }
        };
        done[action] += ok as u32;

        let held: i128 = holds[i].iter().map(|h| h.amount).sum();
        assert_eq!(fx.vault.get_sub_account(&id).balance, balances[i]);
        assert_eq!(fx.vault.get_available(&id), balances[i] - held);
        assert!(held <= balances[i]);
        assert_eq!(fx.token.balance(&shop), collected);
        let metrics = fx.vault.get_vault_metrics();
        assert_eq!(metrics.total_balance, balances.iter().sum::<i128>());
        assert_eq!(metrics.token_balance, metrics.total_balance);
        assert_eq!(
            metrics.funded_accounts,
            balances.iter().filter(|b| **b > 0).count() as u32
        );

        now += random(40);
        fx.env.ledger().set_timestamp(now);
    }
    // Every kind of action really happened many times
    assert!(done.iter().all(|n| *n > 20), "{done:?}");
}
