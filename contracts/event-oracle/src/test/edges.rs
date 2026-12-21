//! Exact boundaries, the events each call publishes, and how long storage lives. Most of
//! these were written to catch a mutant that `cargo mutants` showed the other tests let
//! through (see "Quality" in AGENTS.md).
use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::Event as _;

fn reporters(env: &Env, n: usize) -> Vec<Address> {
    let mut v = Vec::new(env);
    for _ in 0..n {
        v.push_back(Address::generate(env));
    }
    v
}

/// Whether the constructor accepts `n` fresh reporters and this config.
fn accepts(n: usize, max_age: u64, tolerance: i128) -> bool {
    let env = Env::default();
    let (admin, r) = (Address::generate(&env), reporters(&env, n));
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        env.register(EventOracle, (admin, r, Config { max_age, tolerance }));
    }))
    .is_ok()
}

#[test]
fn the_reporter_set_holds_two_to_eight() {
    for (n, ok) in [(1, false), (2, true), (8, true), (9, false)] {
        assert_eq!(accepts(n, 60, 0), ok, "{n} reporters");
    }
    // Rotation is held to the same rule.
    let s = setup();
    assert_eq!(s.oracle.try_set_reporters(&reporters(&s.env, 9)), Err(Ok(Error::BadConfig.into())));
    assert_eq!(s.oracle.try_set_reporters(&reporters(&s.env, 8)), Ok(Ok(())));
}

#[test]
fn freshness_must_be_set_and_tolerance_cannot_be_negative() {
    assert!(!accepts(2, 0, 0));
    assert!(accepts(2, 1, 0));
    assert!(accepts(2, 60, 0));
    assert!(!accepts(2, 60, -1));
}

#[test]
fn void_value_is_the_interfaces() {
    let s = setup();
    assert_eq!(s.oracle.void_value(), VOID);
    assert_eq!(s.oracle.decimals(), 0);
}

#[test]
fn a_read_exactly_max_age_old_or_from_now_is_fresh() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 1_000);
    assert_eq!(s.oracle.report(&s.a, &ev, &10, &(T0 + 1_000 - MAX_AGE)), ReportResult::Waiting);
    assert_eq!(s.oracle.report(&s.b, &ev, &10, &(T0 + 1_000)), ReportResult::Decided);
    // And a read observed exactly at `not_before` counts.
    let ev2 = s.oracle.open(&String::from_str(&s.env, "gb-rail:edge"), &(T0 + 1_000), &0);
    assert_eq!(s.oracle.report(&s.a, &ev2, &10, &(T0 + 1_000)), ReportResult::Waiting);
}

#[test]
fn the_decided_event_says_when_the_outcome_becomes_final() {
    let s = setup();
    let ev = open(&s, 300);
    at(&s, T0 + 50);
    s.oracle.report(&s.a, &ev, &400, &(T0 + 50));
    s.oracle.report(&s.b, &ev, &410, &(T0 + 50));
    let events = s.env.events().all().filter_by_contract(&s.oracle.address);
    let decided = Decided { event: ev.clone(), value: 400, final_at: T0 + 350 };
    assert_eq!(events.events().last().unwrap(), &decided.to_xdr(&s.env, &s.oracle.address));
}

/// Events and the contract itself are kept alive for 60 days from their last write.
#[test]
fn storage_is_kept_for_sixty_days() {
    let s = setup();
    let ev = open(&s, 0);
    s.env.as_contract(&s.oracle.address, || {
        assert_eq!(s.env.storage().persistent().get_ttl(&Key::Event(ev.clone())), 60 * 17_280);
        assert_eq!(s.env.storage().instance().get_ttl(), 60 * 17_280);
    });
}
