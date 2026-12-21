#![no_std]
//! Guarded event oracle.
//!
//! An admin opens an event (for example a train's arrival at a station). Each reporter
//! reads its own source and calls [`EventOracle::report`]. The oracle refuses a read that
//! is stale, from the future, or from before the event could have happened. Once every
//! reporter has a read in, it compares them: if they agree within `tolerance` the outcome
//! is decided, otherwise all reads are cleared, the refusal is recorded, and the event
//! stays open for fresh reads. Refusals are recorded on chain rather than reverted, so
//! anyone can see the oracle saying no.
//!
//! An event can ask for a dispute window. Its outcome is then "proposed" and becomes final
//! only when the window has passed with no dispute. A dispute freezes it until the admin
//! settles it. Consumers read [`EventOracle::outcome`], which returns only final values.
use event_oracle_interface::{event_id, EventData, VOID};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    Address, BytesN, Env, Map, String, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 60 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    NotReporter = 2,
    UnknownEvent = 3,
    EventExists = 4,
    NotOpen = 5,
    NotDisputable = 6,
    NotDisputed = 7,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    /// Waiting for agreeing, fresh reads.
    Open,
    /// Reporters agreed; final when the dispute window ends.
    Proposed,
    /// Final. `outcome` returns it.
    Final,
    /// Frozen by a dispute until the admin settles it.
    Disputed,
}

/// What happened to one call to `report`.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReportResult {
    /// Stored; waiting for the other reporters.
    Waiting,
    /// All reads agreed: the outcome is proposed or final.
    Decided,
    /// Refused: the read was older than `max_age`.
    RefusedStale,
    /// Refused: the read claims a time in the future.
    RefusedFuture,
    /// Refused: the read is from before the event could have happened.
    RefusedEarly,
    /// Refused: the reads disagreed. All reads were cleared.
    RefusedDisagree,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// Oldest a read may be, in seconds, when it reaches the contract.
    pub max_age: u64,
    /// Largest gap between reads that still counts as agreement, in value units.
    pub tolerance: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Read {
    pub value: i128,
    pub observed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Event {
    pub subject: String,
    /// No read observed before this time is accepted.
    pub not_before: u64,
    /// Seconds a decided outcome stays disputable. Zero means final at once.
    pub dispute_window: u64,
    pub status: Status,
    pub reads: Map<Address, Read>,
    pub value: i128,
    pub decided_at: u64,
    pub refusals: u32,
}

#[contracttype]
enum Key {
    Admin,
    Reporters,
    Config,
    Event(BytesN<32>),
}

#[contractevent]
pub struct Opened {
    #[topic]
    pub event: BytesN<32>,
    pub subject: String,
}

#[contractevent]
pub struct Reported {
    #[topic]
    pub event: BytesN<32>,
    pub reporter: Address,
    pub value: i128,
    pub observed_at: u64,
}

#[contractevent]
pub struct Refused {
    #[topic]
    pub event: BytesN<32>,
    pub reporter: Address,
    pub result: ReportResult,
}

#[contractevent]
pub struct Decided {
    #[topic]
    pub event: BytesN<32>,
    pub value: i128,
    pub final_at: u64,
}

#[contractevent]
pub struct Disputed {
    #[topic]
    pub event: BytesN<32>,
    pub by: Address,
}

#[contract]
pub struct EventOracle;

#[contractimpl]
impl EventOracle {
    pub fn __constructor(env: Env, admin: Address, reporters: Vec<Address>, config: Config) {
        check_config(&env, &reporters, &config);
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Reporters, &reporters);
        env.storage().instance().set(&Key::Config, &config);
    }

    /// Opens an event. Returns its id, the SHA-256 of `subject`. Admin only.
    pub fn open(env: Env, subject: String, not_before: u64, dispute_window: u64) -> BytesN<32> {
        admin(&env).require_auth();
        let id = event_id(&env, &subject);
        if env.storage().persistent().has(&Key::Event(id.clone())) {
            panic_with_error!(&env, Error::EventExists);
        }
        let ev = Event {
            subject: subject.clone(),
            not_before,
            dispute_window,
            status: Status::Open,
            reads: Map::new(&env),
            value: 0,
            decided_at: 0,
            refusals: 0,
        };
        save(&env, &id, &ev);
        Opened { event: id.clone(), subject }.publish(&env);
        id
    }

    /// A reporter's read of `event`: `value` as seen in its source at `observed_at`.
    pub fn report(env: Env, reporter: Address, event: BytesN<32>, value: i128, observed_at: u64) -> ReportResult {
        reporter.require_auth();
        let reporters = reporters(&env);
        if !reporters.contains(&reporter) {
            panic_with_error!(&env, Error::NotReporter);
        }
        let mut ev = load(&env, &event);
        if ev.status != Status::Open {
            panic_with_error!(&env, Error::NotOpen);
        }
        let now = env.ledger().timestamp();
        let cfg = config(&env);

        let refused = if observed_at > now {
            Some(ReportResult::RefusedFuture)
        } else if observed_at < ev.not_before {
            Some(ReportResult::RefusedEarly)
        } else if now - observed_at > cfg.max_age {
            Some(ReportResult::RefusedStale)
        } else {
            None
        };
        if let Some(result) = refused {
            ev.refusals += 1;
            save(&env, &event, &ev);
            Refused { event, reporter, result }.publish(&env);
            return result;
        }

        ev.reads.set(reporter.clone(), Read { value, observed_at });
        Reported { event: event.clone(), reporter: reporter.clone(), value, observed_at }.publish(&env);

        // Reads from earlier rounds can go stale while a slower reporter catches up.
        // Only reads that are fresh now count towards agreement.
        let mut fresh: Vec<i128> = Vec::new(&env);
        for r in reporters.iter() {
            if let Some(read) = ev.reads.get(r) {
                if now - read.observed_at <= cfg.max_age {
                    fresh.push_back(read.value);
                }
            }
        }
        if fresh.len() < reporters.len() {
            save(&env, &event, &ev);
            return ReportResult::Waiting;
        }

        match agreed(&fresh, cfg.tolerance) {
            Some(v) => {
                ev.value = v;
                ev.decided_at = now;
                ev.status = if ev.dispute_window == 0 { Status::Final } else { Status::Proposed };
                save(&env, &event, &ev);
                Decided { event, value: v, final_at: now + ev.dispute_window }.publish(&env);
                ReportResult::Decided
            }
            None => {
                ev.reads = Map::new(&env);
                ev.refusals += 1;
                save(&env, &event, &ev);
                Refused { event, reporter, result: ReportResult::RefusedDisagree }.publish(&env);
                ReportResult::RefusedDisagree
            }
        }
    }

    /// Freezes a proposed outcome inside its dispute window. Admin or a reporter.
    pub fn dispute(env: Env, by: Address, event: BytesN<32>) {
        by.require_auth();
        if by != admin(&env) && !reporters(&env).contains(&by) {
            panic_with_error!(&env, Error::NotReporter);
        }
        let mut ev = load(&env, &event);
        if view_status(&env, &ev) != Status::Proposed {
            panic_with_error!(&env, Error::NotDisputable);
        }
        ev.status = Status::Disputed;
        save(&env, &event, &ev);
        Disputed { event, by }.publish(&env);
    }

    /// Settles a disputed event with the admin's value. Admin only.
    pub fn settle_dispute(env: Env, event: BytesN<32>, value: i128) {
        admin(&env).require_auth();
        let mut ev = load(&env, &event);
        if ev.status != Status::Disputed {
            panic_with_error!(&env, Error::NotDisputed);
        }
        let now = env.ledger().timestamp();
        ev.status = Status::Final;
        ev.value = value;
        ev.decided_at = now;
        ev.dispute_window = 0;
        save(&env, &event, &ev);
        Decided { event, value, final_at: now }.publish(&env);
    }

    /// Replaces the reporter set, for key rotation. Admin only.
    pub fn set_reporters(env: Env, reporters: Vec<Address>) {
        admin(&env).require_auth();
        check_config(&env, &reporters, &config(&env));
        env.storage().instance().set(&Key::Reporters, &reporters);
    }

    pub fn outcome(env: Env, event: BytesN<32>) -> Option<EventData> {
        let ev: Event = env.storage().persistent().get(&Key::Event(event))?;
        if view_status(&env, &ev) != Status::Final {
            return None;
        }
        Some(EventData { value: ev.value, timestamp: ev.decided_at + ev.dispute_window })
    }

    pub fn decimals(_env: Env) -> u32 {
        0
    }

    pub fn status(env: Env, event: BytesN<32>) -> Status {
        view_status(&env, &load(&env, &event))
    }

    pub fn event(env: Env, event: BytesN<32>) -> Event {
        load(&env, &event)
    }

    pub fn id_of(env: Env, subject: String) -> BytesN<32> {
        event_id(&env, &subject)
    }

    pub fn reporters(env: Env) -> Vec<Address> {
        reporters(&env)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    /// The value consumers should treat as "did not happen".
    pub fn void_value(_env: Env) -> i128 {
        VOID
    }
}

/// All values VOID, or all non-VOID within `tolerance`: the agreed value (the lower
/// middle of the reads, so one high read never moves the result up). Otherwise `None`.
fn agreed(values: &Vec<i128>, tolerance: i128) -> Option<i128> {
    let mut sorted: [i128; 8] = [0; 8];
    let n = values.len() as usize;
    if n == 0 || n > sorted.len() {
        return None;
    }
    let voids = values.iter().filter(|v| *v == VOID).count();
    if voids == n {
        return Some(VOID);
    }
    if voids > 0 {
        return None;
    }
    for (i, v) in values.iter().enumerate() {
        sorted[i] = v;
    }
    let s = &mut sorted[..n];
    s.sort_unstable();
    if s[n - 1] - s[0] > tolerance {
        return None;
    }
    Some(s[(n - 1) / 2])
}

fn check_config(env: &Env, reporters: &Vec<Address>, config: &Config) {
    let mut unique = true;
    for (i, a) in reporters.iter().enumerate() {
        for b in reporters.iter().skip(i + 1) {
            if a == b {
                unique = false;
            }
        }
    }
    if reporters.len() < 2 || reporters.len() > 8 || !unique || config.max_age == 0 || config.tolerance < 0 {
        panic_with_error!(env, Error::BadConfig);
    }
}

fn view_status(env: &Env, ev: &Event) -> Status {
    if ev.status == Status::Proposed && env.ledger().timestamp() >= ev.decided_at + ev.dispute_window {
        Status::Final
    } else {
        ev.status
    }
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&Key::Admin).unwrap()
}

fn reporters(env: &Env) -> Vec<Address> {
    env.storage().instance().get(&Key::Reporters).unwrap()
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn load(env: &Env, id: &BytesN<32>) -> Event {
    match env.storage().persistent().get(&Key::Event(id.clone())) {
        Some(ev) => ev,
        None => panic_with_error!(env, Error::UnknownEvent),
    }
}

fn save(env: &Env, id: &BytesN<32>, ev: &Event) {
    let key = Key::Event(id.clone());
    env.storage().persistent().set(&key, ev);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS / 2, KEEP_LEDGERS);
    env.storage().instance().extend_ttl(KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

mod test;
