#![no_std]
//! Try to fool the event oracle, without its keys.
//!
//! [`Rehearsal::run`] opens a made-up event on a deployed oracle, sends it the reads you
//! chose, one after another, and returns what the oracle answered to each. It is meant for
//! simulation: testnet runs the oracle's real code against its real settings and throws the
//! result away. Sent as a transaction it fails, because `open` needs the oracle admin's
//! signature and each `report` needs that reporter's.
use event_oracle_interface::EventData;
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, Address, BytesN, Env, String, Vec,
};

/// The oracle's answers, as `event-oracle` defines them.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReportResult {
    Waiting,
    Decided,
    RefusedStale,
    RefusedFuture,
    RefusedEarly,
    RefusedDisagree,
}

/// The oracle's errors that `report` can raise.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum OracleError {
    NotReporter = 2,
    NotOpen = 5,
}

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn open(env: Env, subject: String, not_before: u64, dispute_window: u64) -> BytesN<32>;
    fn report(
        env: Env,
        reporter: Address,
        event: BytesN<32>,
        value: i128,
        observed_at: u64,
    ) -> Result<ReportResult, OracleError>;
    fn outcome(env: Env, event: BytesN<32>) -> Option<EventData>;
}

/// One read to try on the oracle.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    pub reporter: Address,
    /// Seconds late, or the oracle's VOID value for a train that did not run.
    pub value: i128,
    /// How long ago the read says it was taken, in seconds. Negative is in the future.
    pub age: i64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Answer {
    Waiting,
    Decided,
    RefusedStale,
    RefusedFuture,
    RefusedEarly,
    RefusedDisagree,
    /// The sender is not one of the oracle's reporters.
    NotReporter,
    /// The event was already decided by an earlier read.
    NotOpen,
    /// Anything else, such as a missing signature.
    Failed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rehearsed {
    /// One answer per claim, in order.
    pub answers: Vec<Answer>,
    /// The value every contract that asks the oracle would now be told, if any.
    pub outcome: Option<i128>,
}

#[contract]
pub struct Rehearsal;

#[contractimpl]
impl Rehearsal {
    /// Opens `subject` on `oracle`, accepting reads from `starts_in` seconds from now (negative
    /// is already open), then sends each claim. For simulation only.
    pub fn run(env: Env, oracle: Address, subject: String, starts_in: i64, claims: Vec<Claim>) -> Rehearsed {
        let now = env.ledger().timestamp();
        let client = OracleClient::new(&env, &oracle);
        let event = client.open(&subject, &now.saturating_add_signed(starts_in), &0);
        let mut answers = Vec::new(&env);
        for c in claims.iter() {
            let observed_at = now.saturating_add_signed(c.age.saturating_neg());
            answers.push_back(match client.try_report(&c.reporter, &event, &c.value, &observed_at) {
                Ok(Ok(ReportResult::Waiting)) => Answer::Waiting,
                Ok(Ok(ReportResult::Decided)) => Answer::Decided,
                Ok(Ok(ReportResult::RefusedStale)) => Answer::RefusedStale,
                Ok(Ok(ReportResult::RefusedFuture)) => Answer::RefusedFuture,
                Ok(Ok(ReportResult::RefusedEarly)) => Answer::RefusedEarly,
                Ok(Ok(ReportResult::RefusedDisagree)) => Answer::RefusedDisagree,
                Err(Ok(OracleError::NotReporter)) => Answer::NotReporter,
                Err(Ok(OracleError::NotOpen)) => Answer::NotOpen,
                _ => Answer::Failed,
            });
        }
        Rehearsed { answers, outcome: client.outcome(&event).map(|o| o.value) }
    }
}

mod test;
