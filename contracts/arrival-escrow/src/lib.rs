#![no_std]
//! Pay on arrival: an example consumer of the event oracle, written against
//! `event-oracle-interface` only.
//!
//! A sender locks tokens for a recipient on one event: "pay the driver 20 USDC if the
//! 14:04 arrives within 10 minutes of its scheduled time". Once the oracle's outcome is
//! final, anyone can call `release`: the recipient is paid if the delay was within
//! `max_delay` seconds, otherwise (late, or the train did not run) the sender is refunded.
//! It never sees a value that could still change, because the oracle only returns final
//! outcomes.
//!
//! An oracle that waits for two sources to agree may never answer. So every deal has a
//! `refund_at`: after it, a deal with no outcome goes back to the sender. `GRACE` later the
//! oracle is not asked at all, so even one that is broken cannot hold the money. There is no
//! admin and no upgrade; nobody can move a deal's money any other way.
use event_oracle_interface::{EventOracleClient, VOID};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env};

/// The longest a deal may wait for an outcome before the sender can have the money back.
pub const MAX_WAIT: u64 = 30 * 24 * 60 * 60;
/// This long after `refund_at` the sender is refunded without asking the oracle.
pub const GRACE: u64 = 7 * 24 * 60 * 60;
const DAY_LEDGERS: u32 = 17_280;
/// Storage is bought for longer than the longest deal.
const KEEP_LEDGERS: u32 = 45 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    Unknown = 2,
    /// No final outcome yet and `refund_at` has not come, or the oracle could not be asked.
    NotFinal = 3,
    Released = 4,
    /// `refund_at` must be in the future and at most `MAX_WAIT` away.
    BadDeadline = 5,
    /// The recipient cannot receive the token yet. After `refund_at` the sender gets it back.
    Unpayable = 6,
    /// The escrow itself cannot be the recipient: nothing could move the money again.
    BadRecipient = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deal {
    pub sender: Address,
    pub recipient: Address,
    pub token: Address,
    pub amount: i128,
    pub oracle: Address,
    pub event: BytesN<32>,
    /// Pay the recipient if the delay is at most this many seconds.
    pub max_delay: i128,
    /// From this time a deal that still cannot pay the recipient refunds the sender.
    pub refund_at: u64,
    pub released: bool,
}

#[contracttype]
enum Key {
    Next,
    Deal(u64),
}

#[contract]
pub struct ArrivalEscrow;

#[contractimpl]
impl ArrivalEscrow {
    /// `first_id` is the id of the first deal, so that a new deployment can carry on from the
    /// numbers an earlier one used.
    pub fn __constructor(env: Env, first_id: u64) {
        env.storage().instance().set(&Key::Next, &first_id);
    }

    /// Locks `amount` from `sender` until `event` is decided or `refund_at` passes.
    /// Returns the deal id.
    #[allow(clippy::too_many_arguments)]
    pub fn lock(
        env: Env,
        sender: Address,
        recipient: Address,
        token: Address,
        amount: i128,
        oracle: Address,
        event: BytesN<32>,
        max_delay: i128,
        refund_at: u64,
    ) -> u64 {
        sender.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        if recipient == env.current_contract_address() {
            panic_with_error!(&env, Error::BadRecipient);
        }
        let now = env.ledger().timestamp();
        if refund_at <= now || refund_at > now + MAX_WAIT {
            panic_with_error!(&env, Error::BadDeadline);
        }
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap();
        env.storage().instance().set(&Key::Next, &(id + 1));
        token::Client::new(&env, &token).transfer(&sender, &env.current_contract_address(), &amount);
        save(
            &env,
            id,
            &Deal { sender, recipient, token, amount, oracle, event, max_delay, refund_at, released: false },
        );
        id
    }

    /// Pays the recipient or refunds the sender. Anyone can call. Returns the address paid.
    pub fn release(env: Env, id: u64) -> Address {
        let mut deal = load(&env, id);
        if deal.released {
            panic_with_error!(&env, Error::Released);
        }
        deal.released = true;
        save(&env, id, &deal);

        let now = env.ledger().timestamp();
        let expired = now >= deal.refund_at;
        let in_time = now < deal.refund_at + GRACE
            && match EventOracleClient::new(&env, &deal.oracle).try_outcome(&deal.event) {
                Ok(Ok(Some(outcome))) => outcome.value != VOID && outcome.value <= deal.max_delay,
                Ok(Ok(None)) if expired => false,
                // No outcome yet, or a failed call. A caller could have forced the failure, so
                // it is not taken as an answer.
                _ => panic_with_error!(&env, Error::NotFinal),
            };
        let token = token::Client::new(&env, &deal.token);
        let me = env.current_contract_address();
        if in_time {
            if token.try_transfer(&me, &deal.recipient, &deal.amount).is_ok() {
                return deal.recipient;
            }
            if !expired {
                panic_with_error!(&env, Error::Unpayable);
            }
        }
        token.transfer(&me, &deal.sender, &deal.amount);
        deal.sender
    }

    pub fn deal(env: Env, id: u64) -> Deal {
        load(&env, id)
    }
}

fn load(env: &Env, id: u64) -> Deal {
    env.storage().persistent().get(&Key::Deal(id)).unwrap_or_else(|| panic_with_error!(env, Error::Unknown))
}

fn save(env: &Env, id: u64, deal: &Deal) {
    let key = Key::Deal(id);
    env.storage().persistent().set(&key, deal);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS / 2, KEEP_LEDGERS);
    env.storage().instance().extend_ttl(KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

mod test;
