use soroban_sdk::{contractevent, Address, BytesN, Symbol};

/// Emitted when an account gets its owner, by a claim or by the first payment.
#[contractevent(topics = ["alcove", "owner_set"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnerSetEvent {
    #[topic]
    pub muxed_id: u64,
    pub owner: Address,
}

/// Emitted when someone deposits through the vault.
#[contractevent(topics = ["alcove", "deposit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositEvent {
    #[topic]
    pub muxed_id: u64,
    pub from: Address,
    pub amount: i128,
}

/// Emitted when a plain transfer to a `W...` address is credited. It names the transfer, so
/// anyone can compare the credit with the original transaction.
#[contractevent(topics = ["alcove", "transfer_credited"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TransferCreditedEvent {
    #[topic]
    pub muxed_id: u64,
    pub sender: Address,
    pub amount: i128,
    pub tx_hash: BytesN<32>,
    pub event_index: u32,
}

/// Emitted when an owner withdraws.
#[contractevent(topics = ["alcove", "withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawEvent {
    #[topic]
    pub muxed_id: u64,
    pub recipient: Address,
    pub amount: i128,
}

/// Emitted when an owner approves an amount for an order.
#[contractevent(topics = ["alcove", "hold_placed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HoldPlacedEvent {
    #[topic]
    pub muxed_id: u64,
    #[topic]
    pub platform: Address,
    pub order_id: u64,
    pub amount: i128,
    pub expires_at: u64,
}

/// Emitted when a platform collects a hold. `returned` is the part it did not take.
#[contractevent(topics = ["alcove", "hold_collected"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HoldCollectedEvent {
    #[topic]
    pub muxed_id: u64,
    #[topic]
    pub platform: Address,
    pub order_id: u64,
    pub recipient: Address,
    pub collected: i128,
    pub returned: i128,
}

/// Emitted when a platform gives up a hold before it expires.
#[contractevent(topics = ["alcove", "hold_released"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HoldReleasedEvent {
    #[topic]
    pub muxed_id: u64,
    #[topic]
    pub platform: Address,
    pub order_id: u64,
    pub amount: i128,
}

/// Emitted when the admin changes a setting.
#[contractevent(topics = ["alcove", "config"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ConfigUpdatedEvent {
    #[topic]
    pub field: Symbol,
}
