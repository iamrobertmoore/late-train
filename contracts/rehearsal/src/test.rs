#![cfg(test)]
extern crate std;
use super::*;
use event_oracle::{Config, EventOracle};
use event_oracle_interface::VOID;
use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec};
use std::vec as list;

const T0: u64 = 1_766_300_000;

struct S {
    env: Env,
    rehearsal: RehearsalClient<'static>,
    oracle: Address,
    a: Address,
    b: Address,
}

fn setup() -> S {
    let env = Env::default();
    // What a simulation in "record" mode does: note which signatures would be needed.
    env.mock_all_auths_allowing_non_root_auth();
    env.ledger().set_timestamp(T0);
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    let config = Config { max_age: 180, tolerance: 60 };
    let oracle = env.register(EventOracle, (Address::generate(&env), vec![&env, a.clone(), b.clone()], config));
    let rehearsal = RehearsalClient::new(&env, &env.register(Rehearsal, ()));
    S { env, rehearsal, oracle, a, b }
}

fn run(
    s: &S,
    subject: &str,
    starts_in: i64,
    claims: &[(&Address, i128, i64)],
) -> (std::vec::Vec<Answer>, Option<i128>) {
    let mut list = Vec::new(&s.env);
    for (reporter, value, age) in claims {
        list.push_back(Claim { reporter: (*reporter).clone(), value: *value, age: *age });
    }
    let r = s.rehearsal.run(&s.oracle, &String::from_str(&s.env, subject), &starts_in, &list);
    (r.answers.iter().collect(), r.outcome)
}

#[test]
fn two_fresh_agreeing_reads_decide() {
    let s = setup();
    let got = run(&s, "one", -900, &[(&s.a, 1_200, 20), (&s.b, 1_230, 5)]);
    assert_eq!(got, (list![Answer::Waiting, Answer::Decided], Some(1_200)));
}

#[test]
fn one_lying_reporter_moves_nothing() {
    let s = setup();
    let got = run(&s, "one", -900, &[(&s.a, 1_500, 0), (&s.b, 0, 0)]);
    assert_eq!(got, (list![Answer::Waiting, Answer::RefusedDisagree], None));
    // Nor does one that says the train never ran, or that repeats itself.
    let got = run(&s, "void", -900, &[(&s.a, VOID, 0), (&s.b, 0, 0), (&s.a, VOID, 0), (&s.a, VOID, 0)]);
    assert_eq!(got, (list![Answer::Waiting, Answer::RefusedDisagree, Answer::Waiting, Answer::Waiting], None));
}

#[test]
fn old_future_and_early_reads_are_refused() {
    let s = setup();
    let got = run(&s, "one", -900, &[(&s.a, 0, 181), (&s.a, 0, -1), (&s.a, 0, 180)]);
    assert_eq!(got, (list![Answer::RefusedStale, Answer::RefusedFuture, Answer::Waiting], None));
    let got = run(&s, "early", 600, &[(&s.a, 0, 10)]);
    assert_eq!(got, (list![Answer::RefusedEarly], None));
}

#[test]
fn a_stranger_is_not_a_reporter_and_a_decided_train_takes_no_more() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let got = run(&s, "one", -900, &[(&stranger, 1_500, 0), (&s.a, 0, 0), (&s.b, 0, 0), (&s.a, 1_500, 0)]);
    assert_eq!(got, (list![Answer::NotReporter, Answer::Waiting, Answer::Decided, Answer::NotOpen], Some(0)));
}

/// The reason it can only be simulated: with real signatures checked, nothing gets past `open`.
#[test]
fn without_the_admins_signature_it_fails() {
    let s = setup();
    s.env.mock_auths(&[]);
    let r = s.rehearsal.try_run(&s.oracle, &String::from_str(&s.env, "real"), &-900, &Vec::new(&s.env));
    assert!(r.is_err());
}
