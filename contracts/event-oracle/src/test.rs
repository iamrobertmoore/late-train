#![cfg(test)]
extern crate std;

use super::*;
use event_oracle_interface::EventOracleClient as ReadClient;
use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec, Address, Env, String};

const T0: u64 = 1_766_300_000; // around 21 Dec 2026
const MAX_AGE: u64 = 120;
const TOL: i128 = 60;

mod auth;
mod edges;

mod props;

struct Setup {
    env: Env,
    oracle: EventOracleClient<'static>,
    admin: Address,
    a: Address,
    b: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let id = env.register(
        EventOracle,
        (admin.clone(), vec![&env, a.clone(), b.clone()], Config { max_age: MAX_AGE, tolerance: TOL }),
    );
    let oracle = EventOracleClient::new(&env, &id);
    Setup { env, oracle, admin, a, b }
}

fn open(s: &Setup, window: u64) -> BytesN<32> {
    s.oracle.open(&String::from_str(&s.env, "gb-rail:arr:202612218840589:KGX"), &T0, &window)
}

fn at(s: &Setup, t: u64) {
    s.env.ledger().set_timestamp(t);
}

#[test]
fn two_agreeing_fresh_reads_decide_at_once() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 600);
    assert_eq!(s.oracle.report(&s.a, &ev, &372, &(T0 + 590)), ReportResult::Waiting);
    assert_eq!(s.oracle.outcome(&ev), None);
    assert_eq!(s.oracle.report(&s.b, &ev, &360, &(T0 + 595)), ReportResult::Decided);
    assert_eq!(s.oracle.status(&ev), Status::Final);
    // Lower middle of two reads: the lower one.
    assert_eq!(s.oracle.outcome(&ev), Some(EventData { value: 360, timestamp: T0 + 600 }));
}

#[test]
fn disagreeing_reads_are_refused_and_cleared() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 600);
    s.oracle.report(&s.a, &ev, &60, &(T0 + 600));
    assert_eq!(s.oracle.report(&s.b, &ev, &400, &(T0 + 600)), ReportResult::RefusedDisagree);
    let e = s.oracle.event(&ev);
    assert_eq!(e.status, Status::Open);
    assert_eq!(e.reads.len(), 0);
    assert_eq!(e.refusals, 1);
    assert_eq!(s.oracle.outcome(&ev), None);

    // The market stays open; the next round agrees.
    at(&s, T0 + 700);
    s.oracle.report(&s.a, &ev, &400, &(T0 + 700));
    assert_eq!(s.oracle.report(&s.b, &ev, &410, &(T0 + 700)), ReportResult::Decided);
    assert_eq!(s.oracle.outcome(&ev).unwrap().value, 400);
}

#[test]
fn stale_future_and_early_reads_are_refused_on_chain() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 1_000);
    assert_eq!(s.oracle.report(&s.a, &ev, &10, &(T0 + 1_000 - MAX_AGE - 1)), ReportResult::RefusedStale);
    assert_eq!(s.oracle.report(&s.a, &ev, &10, &(T0 + 1_001)), ReportResult::RefusedFuture);
    assert_eq!(s.oracle.report(&s.a, &ev, &10, &(T0 - 1)), ReportResult::RefusedEarly);
    let e = s.oracle.event(&ev);
    assert_eq!(e.refusals, 3);
    assert_eq!(e.reads.len(), 0);
    // Exactly max_age old is still fresh.
    assert_eq!(s.oracle.report(&s.a, &ev, &10, &(T0 + 1_000 - MAX_AGE)), ReportResult::Waiting);
}

#[test]
fn a_read_that_goes_stale_while_waiting_does_not_count() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 100);
    s.oracle.report(&s.a, &ev, &30, &(T0 + 100));
    at(&s, T0 + 100 + MAX_AGE + 1);
    assert_eq!(s.oracle.report(&s.b, &ev, &30, &(T0 + 100 + MAX_AGE + 1)), ReportResult::Waiting);
    assert_eq!(s.oracle.status(&ev), Status::Open);
    // A fresh read from A completes it.
    assert_eq!(s.oracle.report(&s.a, &ev, &31, &(T0 + 100 + MAX_AGE + 1)), ReportResult::Decided);
}

#[test]
fn void_needs_every_reporter() {
    let s = setup();
    let ev = open(&s, 0);
    at(&s, T0 + 50);
    s.oracle.report(&s.a, &ev, &VOID, &(T0 + 50));
    assert_eq!(s.oracle.report(&s.b, &ev, &0, &(T0 + 50)), ReportResult::RefusedDisagree);
    s.oracle.report(&s.a, &ev, &VOID, &(T0 + 50));
    assert_eq!(s.oracle.report(&s.b, &ev, &VOID, &(T0 + 50)), ReportResult::Decided);
    assert_eq!(s.oracle.outcome(&ev).unwrap().value, VOID);
}

#[test]
fn dispute_window_holds_the_outcome_back() {
    let s = setup();
    let ev = open(&s, 300);
    at(&s, T0 + 600);
    s.oracle.report(&s.a, &ev, &200, &(T0 + 600));
    s.oracle.report(&s.b, &ev, &200, &(T0 + 600));
    assert_eq!(s.oracle.status(&ev), Status::Proposed);
    assert_eq!(s.oracle.outcome(&ev), None);
    at(&s, T0 + 899);
    assert_eq!(s.oracle.outcome(&ev), None);
    at(&s, T0 + 900);
    assert_eq!(s.oracle.status(&ev), Status::Final);
    assert_eq!(s.oracle.outcome(&ev), Some(EventData { value: 200, timestamp: T0 + 900 }));
}

#[test]
fn a_dispute_freezes_until_the_admin_settles() {
    let s = setup();
    let ev = open(&s, 300);
    at(&s, T0 + 600);
    s.oracle.report(&s.a, &ev, &200, &(T0 + 600));
    s.oracle.report(&s.b, &ev, &200, &(T0 + 600));
    s.oracle.dispute(&s.b, &ev);
    at(&s, T0 + 5_000);
    assert_eq!(s.oracle.status(&ev), Status::Disputed);
    assert_eq!(s.oracle.outcome(&ev), None);
    s.oracle.settle_dispute(&ev, &90);
    assert_eq!(s.oracle.outcome(&ev), Some(EventData { value: 90, timestamp: T0 + 5_000 }));
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn no_dispute_after_the_window() {
    let s = setup();
    let ev = open(&s, 300);
    at(&s, T0 + 600);
    s.oracle.report(&s.a, &ev, &200, &(T0 + 600));
    s.oracle.report(&s.b, &ev, &200, &(T0 + 600));
    at(&s, T0 + 900);
    s.oracle.dispute(&s.admin, &ev);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn strangers_cannot_report() {
    let s = setup();
    let ev = open(&s, 0);
    let stranger = Address::generate(&s.env);
    s.oracle.report(&stranger, &ev, &0, &T0);
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn no_reports_after_final() {
    let s = setup();
    let ev = open(&s, 0);
    s.oracle.report(&s.a, &ev, &0, &T0);
    s.oracle.report(&s.b, &ev, &0, &T0);
    s.oracle.report(&s.a, &ev, &999, &T0);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn an_event_opens_once() {
    let s = setup();
    open(&s, 0);
    open(&s, 0);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn one_reporter_is_not_enough() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(EventOracle, (a.clone(), vec![&env, a.clone()], Config { max_age: 60, tolerance: 0 }));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn duplicate_reporters_are_rejected() {
    let env = Env::default();
    let a = Address::generate(&env);
    env.register(EventOracle, (a.clone(), vec![&env, a.clone(), a.clone()], Config { max_age: 60, tolerance: 0 }));
}

#[test]
fn only_the_admin_opens_events() {
    let s = setup();
    open(&s, 0);
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.admin);
}

#[test]
fn ids_match_the_interface_and_consumers_read_through_it() {
    let s = setup();
    let subject = String::from_str(&s.env, "gb-rail:arr:202612218840589:KGX");
    let ev = open(&s, 0);
    assert_eq!(ev, event_oracle_interface::event_id(&s.env, &subject));
    assert_eq!(s.oracle.id_of(&subject), ev);
    s.oracle.report(&s.a, &ev, &-30, &T0);
    s.oracle.report(&s.b, &ev, &-25, &T0);
    let reader = ReadClient::new(&s.env, &s.oracle.address);
    assert_eq!(reader.outcome(&ev), Some(EventData { value: -30, timestamp: T0 }));
    assert_eq!(reader.decimals(), 0);
}

#[test]
fn agreed_takes_the_lower_middle_and_respects_tolerance() {
    let env = Env::default();
    assert_eq!(agreed(&vec![&env, 5, 1, 3], 4), Some(3));
    assert_eq!(agreed(&vec![&env, 5, 1, 3, 4], 4), Some(3));
    assert_eq!(agreed(&vec![&env, 0, 61], 60), None);
    assert_eq!(agreed(&vec![&env, 0, 60], 60), Some(0));
    assert_eq!(agreed(&vec![&env, VOID, VOID], 0), Some(VOID));
    assert_eq!(agreed(&vec![&env, VOID, 0], i128::MAX), None);
}
