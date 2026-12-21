//! Authorization: each guarded call made with a stranger's signature, and only that
//! signature (`mock_auths`, not `mock_all_auths`), is refused by the host. The same call
//! signed by the right address then goes through, so the refusal is about who signed.
use super::*;
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::xdr::ScErrorType;
use soroban_sdk::{IntoVal, Val};

/// The host refused the call for its signature: an auth error (escalated to the caller as
/// a context error), never one of the contract's own errors.
fn refused<T: core::fmt::Debug>(r: &Result<T, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>) {
    match r {
        Err(Ok(e)) if e.is_type(ScErrorType::Auth) || e.is_type(ScErrorType::Context) => {}
        other => panic!("expected the host to refuse the signature, got {other:?}"),
    }
}

/// Signs exactly one call to `f` on the oracle, by `who`.
fn signed_by(s: &Setup, who: &Address, f: &str, args: Vec<Val>) {
    s.env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke { contract: &s.oracle.address, fn_name: f, args, sub_invokes: &[] },
    }]);
}

#[test]
fn only_the_admin_opens_an_event() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let subject = String::from_str(&s.env, "gb-rail:auth-open");
    let args: Vec<Val> = (subject.clone(), T0, 0u64).into_val(&s.env);
    signed_by(&s, &stranger, "open", args.clone());
    refused(&s.oracle.try_open(&subject, &T0, &0));
    assert!(s.oracle.try_status(&s.oracle.id_of(&subject)).is_err(), "no event was created");
    signed_by(&s, &s.admin, "open", args);
    assert!(s.oracle.try_open(&subject, &T0, &0).is_ok());
}

#[test]
fn only_the_admin_settles_a_dispute() {
    let s = setup();
    let ev = open(&s, 300);
    s.oracle.report(&s.a, &ev, &400, &T0);
    s.oracle.report(&s.b, &ev, &400, &T0);
    s.oracle.dispute(&s.a, &ev);
    let stranger = Address::generate(&s.env);
    let args: Vec<Val> = (ev.clone(), 9_999i128).into_val(&s.env);
    // A reporter is not enough either: only the admin settles.
    for who in [&stranger, &s.a] {
        signed_by(&s, who, "settle_dispute", args.clone());
        refused(&s.oracle.try_settle_dispute(&ev, &9_999));
    }
    assert_eq!(s.oracle.status(&ev), Status::Disputed);
    signed_by(&s, &s.admin, "settle_dispute", args);
    assert_eq!(s.oracle.try_settle_dispute(&ev, &9_999), Ok(Ok(())));
    assert_eq!(s.oracle.outcome(&ev).unwrap().value, 9_999);
}

#[test]
fn only_the_admin_replaces_the_reporters() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let new = vec![&s.env, stranger.clone(), Address::generate(&s.env)];
    let args: Vec<Val> = (new.clone(),).into_val(&s.env);
    for who in [&stranger, &s.a] {
        signed_by(&s, who, "set_reporters", args.clone());
        refused(&s.oracle.try_set_reporters(&new));
    }
    assert_eq!(s.oracle.reporters(), vec![&s.env, s.a.clone(), s.b.clone()]);
    signed_by(&s, &s.admin, "set_reporters", args);
    assert_eq!(s.oracle.try_set_reporters(&new), Ok(Ok(())));
    assert_eq!(s.oracle.reporters(), new);
}

#[test]
fn nobody_reports_in_a_reporters_name() {
    let s = setup();
    let ev = open(&s, 0);
    let stranger = Address::generate(&s.env);
    // The admin cannot write a read for a reporter either.
    for who in [&stranger, &s.admin, &s.b] {
        signed_by(&s, who, "report", (s.a.clone(), ev.clone(), 400i128, T0).into_val(&s.env));
        refused(&s.oracle.try_report(&s.a, &ev, &400, &T0));
    }
    assert_eq!(s.oracle.event(&ev).reads.len(), 0);
    signed_by(&s, &s.a, "report", (s.a.clone(), ev.clone(), 400i128, T0).into_val(&s.env));
    assert_eq!(s.oracle.try_report(&s.a, &ev, &400, &T0), Ok(Ok(ReportResult::Waiting)));
}

#[test]
fn nobody_disputes_in_a_reporters_name_and_strangers_cannot_dispute() {
    let s = setup();
    let ev = open(&s, 300);
    s.oracle.report(&s.a, &ev, &400, &T0);
    s.oracle.report(&s.b, &ev, &400, &T0);
    let stranger = Address::generate(&s.env);
    signed_by(&s, &stranger, "dispute", (s.a.clone(), ev.clone()).into_val(&s.env));
    refused(&s.oracle.try_dispute(&s.a, &ev));
    // Signing as themselves, a stranger is still not allowed to dispute.
    signed_by(&s, &stranger, "dispute", (stranger.clone(), ev.clone()).into_val(&s.env));
    assert_eq!(s.oracle.try_dispute(&stranger, &ev), Err(Ok(Error::NotReporter.into())));
    assert_eq!(s.oracle.status(&ev), Status::Proposed);
    // The admin may dispute.
    signed_by(&s, &s.admin, "dispute", (s.admin.clone(), ev.clone()).into_val(&s.env));
    assert_eq!(s.oracle.try_dispute(&s.admin, &ev), Ok(Ok(())));
    assert_eq!(s.oracle.status(&ev), Status::Disputed);
}
