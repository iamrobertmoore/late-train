#![no_std]
//! Example consumer of the event oracle, written against `event-oracle-interface` only.
//!
//! A sender locks tokens for a recipient on one event: "pay the courier 20 USDC if the
//! 14:04 arrives within 10 minutes of its scheduled time". Once the oracle's outcome is
//! final, anyone can call `release`: the recipient is paid if the delay was within
//! `max_delay` seconds, otherwise (late, or the train did not run) the sender is refunded.
//! It never sees a value that could still change, because the oracle only returns final
//! outcomes.
use event_oracle_interface::{EventOracleClient, VOID};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    Unknown = 2,
    NotFinal = 3,
    Released = 4,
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
    /// Locks `amount` from `sender` until `event` is decided. Returns the deal id.
    pub fn lock(
        env: Env,
        sender: Address,
        recipient: Address,
        token: Address,
        amount: i128,
        oracle: Address,
        event: BytesN<32>,
        max_delay: i128,
    ) -> u64 {
        sender.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        token::Client::new(&env, &token).transfer(&sender, &env.current_contract_address(), &amount);
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap_or(0);
        env.storage().instance().set(&Key::Next, &(id + 1));
        let deal = Deal { sender, recipient, token, amount, oracle, event, max_delay, released: false };
        env.storage().persistent().set(&Key::Deal(id), &deal);
        id
    }

    /// Pays the recipient or refunds the sender, from the oracle's final outcome.
    /// Returns the address that was paid.
    pub fn release(env: Env, id: u64) -> Address {
        let mut deal: Deal =
            env.storage().persistent().get(&Key::Deal(id)).unwrap_or_else(|| panic_with_error!(&env, Error::Unknown));
        if deal.released {
            panic_with_error!(&env, Error::Released);
        }
        let outcome = EventOracleClient::new(&env, &deal.oracle)
            .outcome(&deal.event)
            .unwrap_or_else(|| panic_with_error!(&env, Error::NotFinal));
        let in_time = outcome.value != VOID && outcome.value <= deal.max_delay;
        let to = if in_time { deal.recipient.clone() } else { deal.sender.clone() };
        token::Client::new(&env, &deal.token).transfer(&env.current_contract_address(), &to, &deal.amount);
        deal.released = true;
        env.storage().persistent().set(&Key::Deal(id), &deal);
        to
    }

    pub fn deal(env: Env, id: u64) -> Deal {
        env.storage().persistent().get(&Key::Deal(id)).unwrap_or_else(|| panic_with_error!(&env, Error::Unknown))
    }
}

mod test;
