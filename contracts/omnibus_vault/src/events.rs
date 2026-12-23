use soroban_sdk::{contractevent, Address, BytesN, Symbol};

/// Emitted whenever a deposit is credited to a virtual `W...` sub-account.
#[contractevent(topics = ["alcove", "deposit_muxed"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositMuxedEvent {
    #[topic]
    pub muxed_id: u64,
    pub from: Address,
    pub amount: i128,
    pub shares_minted: i128,
    pub share_price_ray: i128,
}

/// Emitted when Circle CCTP `CctpForwarder` settles bridged USDC into a sub-account.
#[contractevent(topics = ["alcove", "cctp_settled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpSettledEvent {
    #[topic]
    pub source_domain: u32,
    #[topic]
    pub muxed_id: u64,
    pub sender_bytes: BytesN<32>,
    pub relayer: Address,
    pub amount: i128,
    pub shares_minted: i128,
}

/// Emitted when a plain transfer to a `W...` address is credited to `muxed_id`. It names the
/// transfer, so anyone can compare the credit with the original transaction.
#[contractevent(topics = ["alcove", "reconciled"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DirectMuxedReconciledEvent {
    #[topic]
    pub muxed_id: u64,
    pub sender: Address,
    pub amount: i128,
    pub shares_minted: i128,
    pub tx_hash: BytesN<32>,
    pub event_index: u32,
}

/// Emitted when idle liquidity above the reserve buffer is swept to `yield_adapter`.
#[contractevent(topics = ["alcove", "sweep"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SweepToYieldEvent {
    pub amount_swept: i128,
    pub deployed_principal: i128,
    pub idle_remaining: i128,
}

/// Emitted when an automatic post-deposit sweep is safely skipped (e.g., Oracle
/// Circuit Breaker tripped), retaining funds in the idle buffer.
#[contractevent(topics = ["alcove", "sweep_skipped"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AutoSweepSkippedEvent {
    #[topic]
    pub reason: Symbol,
    pub idle_retained: i128,
}

/// Emitted when yield is harvested from `yield_adapter`, raising the global share price
/// for all virtual `W...` sub-accounts simultaneously in O(1) gas.
#[contractevent(topics = ["alcove", "harvest"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct YieldHarvestedEvent {
    pub yield_amount: i128,
    pub total_managed_assets: i128,
    pub share_price_ray: i128,
}

/// Emitted when a sub-account withdraws principal and/or accrued yield.
#[contractevent(topics = ["alcove", "withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawEvent {
    #[topic]
    pub muxed_id: u64,
    pub recipient: Address,
    pub amount: i128,
    pub shares_burned: i128,
    pub oracle_healthy_at_exit: bool,
}

/// Emitted when a sub-account gets its owner, by registration or by the first payment.
#[contractevent(topics = ["alcove", "owner_set"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubAccountOwnerUpdatedEvent {
    #[topic]
    pub muxed_id: u64,
    pub owner: Address,
}

/// Emitted on admin configuration updates (pause state, operator, sweep threshold, CCTP forwarder).
#[contractevent(topics = ["alcove", "config_updated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfigUpdatedEvent {
    #[topic]
    pub field: Symbol,
    pub admin: Address,
}

/// Emitted when an owner approves a hold for `platform`.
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
