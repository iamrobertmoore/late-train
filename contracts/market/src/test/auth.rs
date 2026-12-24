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

/// Signs exactly one call to `f` on the pool, by `who`.
fn signed_by(s: &S, who: &Address, f: &str, args: Vec<Val>) {
    s.env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke { contract: &s.pool.address, fn_name: f, args, sub_invokes: &[] },
    }]);
}

#[test]
fn only_the_admin_seeds_a_route() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let route = str(&s, "LIV-MAN");
    let args: Vec<Val> = (route.clone(), 3u32, 10u32).into_val(&s.env);
    signed_by(&s, &stranger, "seed_route", args.clone());
    refused(&s.pool.try_seed_route(&route, &3, &10));
    assert_eq!(s.pool.route(&route), Stats { late: 0, total: 0 });
    signed_by(&s, &s.admin, "seed_route", args);
    assert_eq!(s.pool.try_seed_route(&route, &3, &10), Ok(Ok(())));
}

#[test]
fn only_the_admin_lists_a_market() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let ev = s.oracle.open(&str(&s, "auth-list"), &T0, &0);
    let (route, label) = (str(&s, "LIV-MAN"), str(&s, "x"));
    let args: Vec<Val> = (ev.clone(), route.clone(), label.clone(), T0 + 600, LATE_AFTER).into_val(&s.env);
    signed_by(&s, &stranger, "list", args.clone());
    refused(&s.pool.try_list(&ev, &route, &label, &(T0 + 600), &LATE_AFTER));
    assert_eq!(s.pool.market_count(), 0);
    signed_by(&s, &s.admin, "list", args);
    assert_eq!(s.pool.try_list(&ev, &route, &label, &(T0 + 600), &LATE_AFTER), Ok(Ok(0)));
}

#[test]
fn only_the_admin_sets_params() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let p = Params { cap_bps: BPS / 2, ..params() };
    let args: Vec<Val> = (p.clone(),).into_val(&s.env);
    signed_by(&s, &stranger, "set_params", args.clone());
    refused(&s.pool.try_set_params(&p));
    assert_eq!(s.pool.params(), params());
    signed_by(&s, &s.admin, "set_params", args);
    assert_eq!(s.pool.try_set_params(&p), Ok(Ok(())));
    assert_eq!(s.pool.params(), p);
}

#[test]
fn only_the_admin_upgrades() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let hash = BytesN::from_array(&s.env, &[7; 32]);
    let args: Vec<Val> = (hash.clone(),).into_val(&s.env);
    // Diagnostic events of the last call: did the host refuse it for its signature?
    let unauthorized =
        || std::format!("{:?}", s.env.host().get_diagnostic_events()).contains("Unauthorized function call");
    signed_by(&s, &stranger, "upgrade", args.clone());
    refused(&s.pool.try_upgrade(&hash));
    assert!(unauthorized());
    // Signed by the admin it passes the auth check and fails later, for another reason:
    // no wasm with that hash was uploaded.
    signed_by(&s, &s.admin, "upgrade", args);
    assert!(s.pool.try_upgrade(&hash).is_err());
    assert!(!unauthorized(), "the admin's call was refused for its signature");
}

#[test]
fn a_stranger_cannot_move_an_lps_money() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    signed_by(&s, &stranger, "deposit", (s.lp.clone(), 10 * USDC).into_val(&s.env));
    refused(&s.pool.try_deposit(&s.lp, &(10 * USDC)));
    assert_eq!(s.usdc.balance(&s.lp), 10_000 * USDC);

    s.env.mock_all_auths();
    s.pool.deposit(&s.lp, &(10 * USDC));
    signed_by(&s, &stranger, "withdraw", (s.lp.clone(), 10 * USDC).into_val(&s.env));
    refused(&s.pool.try_withdraw(&s.lp, &(10 * USDC)));
    assert_eq!(s.pool.shares(&s.lp), 10 * USDC);

    // The LP's own signature, covering the token transfer to it, works.
    signed_by(&s, &s.lp, "withdraw", (s.lp.clone(), 10 * USDC).into_val(&s.env));
    assert_eq!(s.pool.try_withdraw(&s.lp, &(10 * USDC)), Ok(Ok(10 * USDC)));
}

#[test]
fn a_stranger_cannot_stake_for_someone_else() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _) = listed(&s, "auth-back");
    let alice = user(&s, 10);
    let stranger = Address::generate(&s.env);
    signed_by(&s, &stranger, "back", (alice.clone(), m, Side::Late, USDC).into_val(&s.env));
    refused(&s.pool.try_back(&alice, &m, &Side::Late, &USDC));
    assert_eq!(s.usdc.balance(&alice), 10 * USDC);
    assert_eq!(s.pool.market(&m).positions.len(), 0);

    // Alice's signature, with the token transfer it authorizes underneath.
    s.env.mock_auths(&[MockAuth {
        address: &alice,
        invoke: &MockAuthInvoke {
            contract: &s.pool.address,
            fn_name: "back",
            args: (alice.clone(), m, Side::Late, USDC).into_val(&s.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &s.usdc.address,
                fn_name: "transfer",
                args: (alice.clone(), s.pool.address.clone(), USDC).into_val(&s.env),
                sub_invokes: &[],
            }],
        },
    }]);
    assert!(s.pool.try_back(&alice, &m, &Side::Late, &USDC).is_ok());
}

#[test]
fn settle_and_expire_need_no_signature() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m1, ev1) = listed(&s, "anyone-1");
    let (m2, _) = listed(&s, "anyone-2");
    s.pool.back(&user(&s, 10), &m1, &Side::Late, &USDC);
    at(&s, T0 + 900);
    decide(&s, &ev1, 400);
    s.env.mock_auths(&[]);
    assert_eq!(s.pool.settle(&m1), MarketStatus::SettledLate);
    at(&s, T0 + 600 + EXPIRE_AFTER);
    assert_eq!(s.pool.expire(&m2), MarketStatus::Void);
}

#[test]
fn only_the_admin_closes_a_market_early() {
    let s = setup();
    let (m, _) = listed(&s, "auth-close");
    let stranger = Address::generate(&s.env);
    let args: Vec<Val> = (m,).into_val(&s.env);
    signed_by(&s, &stranger, "close", args.clone());
    refused(&s.pool.try_close(&m));
    assert_eq!(s.pool.market(&m).closes_at, T0 + 600);
    signed_by(&s, &s.admin, "close", args);
    assert_eq!(s.pool.try_close(&m), Ok(Ok(())));
    assert_eq!(s.pool.market(&m).closes_at, T0);
}
