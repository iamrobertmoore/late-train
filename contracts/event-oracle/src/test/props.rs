//! Property tests: random reporters, reads and clocks, checked against a plain model of
//! the oracle's rules. Raise the case count with `PROPTEST_CASES=1000 cargo test`.
use super::*;
use proptest::prelude::*;

/// `cases` runs per property, or `PROPTEST_CASES` when set.
fn config(cases: u32) -> ProptestConfig {
    let cases = std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(cases);
    ProptestConfig { cases, ..ProptestConfig::default() }
}

const NOT_BEFORE: u64 = T0 + 1_000;

#[derive(Clone, Debug)]
enum Op {
    /// Move the ledger clock forward.
    Wait(u64),
    /// Reporter `who` reads `value`, observed `age` seconds ago (negative: in the future).
    Report { who: usize, value: i128, age: i64 },
    /// Admin or reporter `who` (None: a stranger) tries to dispute.
    Dispute(Option<usize>),
}

fn op() -> impl Strategy<Value = Op> {
    // Values cluster so that agreement, disagreement and VOID all come up often.
    let value = prop_oneof![8 => 300i128..420, 1 => Just(VOID), 1 => -1_000i128..1_000];
    prop_oneof![
        3 => (1u64..150).prop_map(Op::Wait),
        8 => (0usize..4, value, -30i64..(MAX_AGE as i64 + 60)).prop_map(|(who, value, age)| Op::Report { who, value, age }),
        1 => proptest::option::of(0usize..4).prop_map(Op::Dispute),
    ]
}

/// The oracle's agreement rule, written out independently of `agreed`.
fn model_agree(values: &[i128], tolerance: i128) -> Option<i128> {
    if values.iter().all(|v| *v == VOID) {
        return Some(VOID);
    }
    if values.contains(&VOID) {
        return None;
    }
    let mut v = values.to_vec();
    v.sort();
    if v[v.len() - 1] - v[0] > tolerance {
        None
    } else {
        Some(v[(v.len() - 1) / 2])
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    Open,
    Decided { value: i128, at: u64 },
    Disputed,
}

struct World {
    env: Env,
    oracle: EventOracleClient<'static>,
    reporters: std::vec::Vec<Address>,
    stranger: Address,
}

fn world(n: usize) -> World {
    let env = Env::new_with_config(soroban_sdk::testutils::EnvTestConfig { capture_snapshot_at_drop: false });
    env.mock_all_auths();
    env.ledger().set_timestamp(NOT_BEFORE);
    let admin = Address::generate(&env);
    let reporters: std::vec::Vec<Address> = (0..n).map(|_| Address::generate(&env)).collect();
    let mut list = Vec::new(&env);
    for r in &reporters {
        list.push_back(r.clone());
    }
    let id = env.register(EventOracle, (admin, list, Config { max_age: MAX_AGE, tolerance: TOL }));
    let oracle = EventOracleClient::new(&env, &id);
    World { stranger: Address::generate(&env), env, oracle, reporters }
}

proptest! {
    #![proptest_config(config(256))]

    /// Every read is either refused (stale, future, early: counted, never written) or
    /// stored; an outcome is decided only when every reporter has a fresh read and the
    /// reads agree within tolerance; disagreement clears the round; nothing is written
    /// after a decision; consumers see a value only once it is final.
    #[test]
    fn oracle_follows_its_rules_under_random_reads(
        n in 2usize..=4,
        window in prop_oneof![Just(0u64), 1u64..400],
        ops in proptest::collection::vec(op(), 1..60),
    ) {
        let w = world(n);
        let ev = w.oracle.open(&String::from_str(&w.env, "gb-rail:prop"), &NOT_BEFORE, &window);
        // Start a little before `not_before` is reachable so early reads come up.
        let mut now = NOT_BEFORE + 20;
        w.env.ledger().set_timestamp(now);
        let mut reads: std::vec::Vec<Option<(i128, u64)>> = std::vec![None; n];
        let mut refusals = 0u32;
        let mut phase = Phase::Open;

        for op in ops {
            match op {
                Op::Wait(dt) => {
                    now += dt;
                    w.env.ledger().set_timestamp(now);
                }
                Op::Dispute(by) => {
                    let who = match by {
                        Some(i) if i < n => w.reporters[i].clone(),
                        _ => w.stranger.clone(),
                    };
                    let is_reporter = matches!(by, Some(i) if i < n);
                    let proposed = matches!(phase, Phase::Decided { at, .. } if now < at + window);
                    let r = w.oracle.try_dispute(&who, &ev);
                    if !is_reporter {
                        prop_assert_eq!(r, Err(Ok(Error::NotReporter.into())));
                    } else if proposed {
                        prop_assert!(r.is_ok());
                        phase = Phase::Disputed;
                    } else {
                        prop_assert_eq!(r, Err(Ok(Error::NotDisputable.into())));
                    }
                }
                Op::Report { who, value, age } => {
                    let observed_at = (now as i64 - age) as u64;
                    if who >= n {
                        let r = w.oracle.try_report(&w.stranger, &ev, &value, &observed_at);
                        prop_assert_eq!(r, Err(Ok(Error::NotReporter.into())));
                        continue;
                    }
                    let reporter = &w.reporters[who];
                    if phase != Phase::Open {
                        let r = w.oracle.try_report(reporter, &ev, &value, &observed_at);
                        prop_assert_eq!(r, Err(Ok(Error::NotOpen.into())));
                        continue;
                    }
                    let expected = if observed_at > now {
                        ReportResult::RefusedFuture
                    } else if observed_at < NOT_BEFORE {
                        ReportResult::RefusedEarly
                    } else if now - observed_at > MAX_AGE {
                        ReportResult::RefusedStale
                    } else {
                        reads[who] = Some((value, observed_at));
                        let fresh: std::vec::Vec<i128> = reads
                            .iter()
                            .flatten()
                            .filter(|(_, t)| now - t <= MAX_AGE)
                            .map(|(v, _)| *v)
                            .collect();
                        if fresh.len() < n {
                            ReportResult::Waiting
                        } else {
                            match model_agree(&fresh, TOL) {
                                Some(v) => {
                                    phase = Phase::Decided { value: v, at: now };
                                    ReportResult::Decided
                                }
                                None => {
                                    reads = std::vec![None; n];
                                    ReportResult::RefusedDisagree
                                }
                            }
                        }
                    };
                    if matches!(
                        expected,
                        ReportResult::RefusedFuture
                            | ReportResult::RefusedEarly
                            | ReportResult::RefusedStale
                            | ReportResult::RefusedDisagree
                    ) {
                        refusals += 1;
                    }
                    let got = w.oracle.report(reporter, &ev, &value, &observed_at);
                    prop_assert_eq!(got, expected);

                    let e = w.oracle.event(&ev);
                    prop_assert_eq!(e.refusals, refusals);
                    for (i, r) in w.reporters.iter().enumerate() {
                        let stored = e.reads.get(r.clone()).map(|x| (x.value, x.observed_at));
                        prop_assert_eq!(stored, reads[i]);
                    }
                    if got == ReportResult::Decided {
                        // Decided only when every reporter has a fresh read inside tolerance.
                        let vals: std::vec::Vec<i128> = w
                            .reporters
                            .iter()
                            .map(|r| {
                                let x = e.reads.get(r.clone()).unwrap();
                                assert!(now - x.observed_at <= MAX_AGE);
                                x.value
                            })
                            .collect();
                        if !vals.contains(&VOID) {
                            prop_assert!(vals.iter().max().unwrap() - vals.iter().min().unwrap() <= TOL);
                        }
                        prop_assert_eq!(e.decided_at, now);
                    }
                }
            }

            // What consumers can read, after every step.
            let (status, outcome) = match phase {
                Phase::Open => (Status::Open, None),
                Phase::Disputed => (Status::Disputed, None),
                Phase::Decided { value, at } if now >= at + window => {
                    (Status::Final, Some(EventData { value, timestamp: at + window }))
                }
                Phase::Decided { .. } => (Status::Proposed, None),
            };
            prop_assert_eq!(w.oracle.status(&ev), status);
            prop_assert_eq!(w.oracle.outcome(&ev), outcome);
        }
    }

    /// `agreed` against the model: VOID only when unanimous, otherwise the lower middle of
    /// reads that fit inside the tolerance, and never a value outside the reads.
    #[test]
    fn agreement_is_the_lower_middle_of_reads_within_tolerance(
        values in proptest::collection::vec(prop_oneof![9 => -10_000i128..10_000, 1 => Just(VOID)], 1..=8),
        tolerance in 0i128..20_000,
    ) {
        let env = Env::default();
        let mut v = Vec::new(&env);
        for x in &values {
            v.push_back(*x);
        }
        let got = agreed(&v, tolerance);
        prop_assert_eq!(got, model_agree(&values, tolerance));
        if let Some(x) = got {
            prop_assert!(values.contains(&x));
            // At least half the reads are at or above it: one high read never moves it up.
            prop_assert!(values.iter().filter(|y| **y >= x).count() * 2 >= values.len());
        }
    }
}

#[test]
fn agreement_needs_at_least_one_and_at_most_eight_reads() {
    let env = Env::default();
    assert_eq!(agreed(&Vec::new(&env), 100), None);
    let mut nine = Vec::new(&env);
    for _ in 0..9 {
        nine.push_back(5);
    }
    assert_eq!(agreed(&nine, 100), None);
    nine.pop_back();
    assert_eq!(agreed(&nine, 0), Some(5));
}
