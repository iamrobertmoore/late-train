#![no_std]
//! Read interface for a guarded real-world event oracle.
//!
//! It follows the shape of SEP-40 (`lastprice(asset) -> Option<PriceData>`), but the thing
//! being reported is an event outcome, not a price: "how many seconds late did this train
//! arrive?" A consumer contract depends on this crate only, and calls any oracle that
//! implements it through [`EventOracleClient`].
//!
//! ```ignore
//! let oracle = EventOracleClient::new(&env, &oracle_id);
//! match oracle.outcome(&event_id(&env, &subject)) {
//!     Some(o) if o.value == VOID => { /* the event did not happen: refund */ }
//!     Some(o) => { /* o.value is final: settle */ }
//!     None => { /* not decided yet: stay open */ }
//! }
//! ```
use soroban_sdk::{contractclient, contracttype, BytesN, Env, String};

/// Value reported when the event did not happen (for a train: cancelled, or did not call
/// at the station). Consumers should refund rather than settle.
pub const VOID: i128 = i128::MIN;

/// A final outcome. `value` is in the unit the oracle documents (for trains: seconds of
/// arrival delay, negative when early). `timestamp` is the ledger time it became final.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EventData {
    pub value: i128,
    pub timestamp: u64,
}

/// The id of an event is the SHA-256 of its subject string, for example
/// `"gb-rail:arr:202612218840589:KGX"`. Anyone can compute it.
pub fn event_id(env: &Env, subject: &String) -> BytesN<32> {
    let mut buf = [0u8; 256];
    let n = subject.len() as usize;
    assert!(n <= buf.len(), "subject too long");
    subject.copy_into_slice(&mut buf[..n]);
    env.crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(env, &buf[..n]))
        .into()
}

#[contractclient(name = "EventOracleClient")]
pub trait EventOracle {
    /// The final outcome of `event`, or `None` while it is open, refused, proposed inside
    /// its dispute window, or disputed. A consumer never sees a value that could change.
    fn outcome(env: Env, event: BytesN<32>) -> Option<EventData>;

    /// Decimal places of `value`. Zero for whole seconds.
    fn decimals(env: Env) -> u32;
}
