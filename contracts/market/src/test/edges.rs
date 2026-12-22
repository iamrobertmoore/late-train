//! Exact boundaries, the events each call publishes, and how long storage lives. Most of
//! these were written to catch a mutant that `cargo mutants` showed the other tests let
//! through (see "Quality" in AGENTS.md).
use super::*;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Events as _;
use soroban_sdk::Event as _;

fn last_events(s: &S) -> std::vec::Vec<soroban_sdk::xdr::ContractEvent> {
    s.env.events().all().filter_by_contract(&s.pool.address).events().to_vec()
}

#[test]
fn expiry_is_six_hours_after_closing() {
    assert_eq!(EXPIRE_AFTER, 21_600);
}

#[test]
fn a_stake_of_exactly_the_minimum_is_taken() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _) = listed(&s, "min");
    let min = params().min_stake;
    assert_eq!(s.pool.try_back(&user(&s, 10), &m, &Side::Late, &(min - 1)), Err(Ok(Error::TooSmall.into())));
    assert!(s.pool.try_back(&user(&s, 10), &m, &Side::Late, &min).is_ok());
}

/// The cap allows a worst case of exactly `cap_bps` of the pool, not one unit more.
#[test]
fn the_cap_is_inclusive() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC)); // cap: 10% = 100 USDC
    let (m, _) = listed(&s, "cap-edge");
    let alice = user(&s, 200);
    // At 0.5250, 1_105_263_159 pays 2_105_263_160: a loss of 100 USDC and one unit.
    assert_eq!(s.pool.try_back(&alice, &m, &Side::Late, &1_105_263_159), Err(Ok(Error::OverCap.into())));
    // 1_105_263_158 pays 2_105_263_158: a loss of exactly 100 USDC.
    assert_eq!(s.pool.back(&alice, &m, &Side::Late, &1_105_263_158), 2_105_263_158);
    assert_eq!(s.pool.pool_value(), 900 * USDC);
}

#[test]
fn a_route_can_be_seeded_as_always_late_but_not_more() {
    let s = setup();
    s.pool.seed_route(&str(&s, "ALWAYS"), &10, &10);
    assert_eq!(s.pool.route(&str(&s, "ALWAYS")), Stats { late: 10, total: 10 });
    assert_eq!(s.pool.try_seed_route(&str(&s, "MORE"), &11, &10), Err(Ok(Error::BadParams.into())));
}

#[test]
fn listing_checks_its_time_and_threshold() {
    let s = setup();
    let ev = s.oracle.open(&str(&s, "list-edges"), &T0, &0);
    let (r, l) = (str(&s, "R"), str(&s, "x"));
    // Closing now, or a negative threshold, is refused; a zero threshold is fine.
    assert_eq!(s.pool.try_list(&ev, &r, &l, &T0, &LATE_AFTER), Err(Ok(Error::BadParams.into())));
    assert_eq!(s.pool.try_list(&ev, &r, &l, &(T0 + 600), &-1), Err(Ok(Error::BadParams.into())));
    assert_eq!(s.pool.try_list(&ev, &r, &l, &(T0 + 1), &0), Ok(Ok(0)));
    assert_eq!(s.pool.try_list(&ev, &r, &l, &(T0 + 600), &LATE_AFTER), Ok(Ok(1)));
    assert_eq!(s.pool.market_count(), 2);
}

#[test]
fn params_are_checked_at_both_ends() {
    let s = setup();
    let bad = |p: Params| assert_eq!(s.pool.try_set_params(&p), Err(Ok(Error::BadParams.into())), "{p:?}");
    let good = |p: Params| assert_eq!(s.pool.try_set_params(&p), Ok(Ok(())), "{p:?}");
    let base = params();
    bad(Params { margin_bps: -1, ..base.clone() });
    good(Params { margin_bps: 0, ..base.clone() });
    good(Params { margin_bps: 5_000, ..base.clone() });
    bad(Params { margin_bps: 5_001, ..base.clone() });
    bad(Params { cap_bps: 0, ..base.clone() });
    good(Params { cap_bps: 1, ..base.clone() });
    good(Params { cap_bps: BPS / 2, ..base.clone() });
    bad(Params { cap_bps: BPS / 2 + 1, ..base.clone() });
    bad(Params { min_stake: 0, ..base.clone() });
    good(Params { min_stake: 1, ..base.clone() });
    bad(Params { max_positions: 0, ..base.clone() });
    good(Params { max_positions: 1, ..base.clone() });
    good(Params { max_positions: MAX_POSITIONS, ..base.clone() });
    bad(Params { max_positions: MAX_POSITIONS + 1, ..base.clone() });
    assert_eq!(s.pool.params(), Params { max_positions: MAX_POSITIONS, ..base });
}

#[test]
fn a_deposit_that_buys_no_shares_is_refused() {
    let s = setup();
    assert_eq!(s.pool.try_deposit(&s.lp, &0), Err(Ok(Error::TooSmall.into())));
    s.pool.deposit(&s.lp, &(100 * USDC));
    assert_eq!(s.pool.try_withdraw(&s.lp, &0), Err(Ok(Error::InsufficientShares.into())));
    assert_eq!(s.pool.try_withdraw(&s.lp, &(100 * USDC + 1)), Err(Ok(Error::InsufficientShares.into())));
}

/// When every LP has left and a market then settles in the pool's favour, the profit sits
/// in a pool with no shares; the next depositor gets one share per unit and so takes it.
#[test]
fn profit_left_in_an_empty_pool_goes_to_the_next_depositor() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "empty");
    s.pool.back(&user(&s, 10), &m, &Side::Late, &USDC);
    s.pool.withdraw(&s.lp, &(1_000 * USDC));
    assert_eq!(s.pool.total_shares(), 0);
    at(&s, T0 + 900);
    decide(&s, &ev, 0); // on time: the late stake is the pool's
    s.pool.settle(&m);
    assert_eq!(s.pool.pool_value(), s.usdc.balance(&s.pool.address));
    let left = s.pool.pool_value();
    assert!(left > 0);
    let next = user(&s, 10);
    assert_eq!(s.pool.deposit(&next, &USDC), USDC);
    assert_eq!(s.pool.withdraw(&next, &USDC), USDC + left);
}

#[test]
fn withdraw_publishes_a_negative_liquidity_event() {
    let s = setup();
    s.pool.deposit(&s.lp, &(10 * USDC));
    s.pool.withdraw(&s.lp, &(4 * USDC));
    assert_eq!(
        last_events(&s),
        std::vec![Liquidity { who: s.lp.clone(), amount: -4 * USDC, shares: -4 * USDC }.to_xdr(&s.env, &s.pool.address)]
    );
}

#[test]
fn settle_publishes_the_pools_result() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "ev-settle");
    let pays = s.pool.back(&user(&s, 10), &m, &Side::Late, &(2 * USDC));
    s.pool.back(&user(&s, 10), &m, &Side::OnTime, &(3 * USDC));
    at(&s, T0 + 900);
    decide(&s, &ev, 400);
    s.pool.settle(&m);
    let settled = Settled { market: m, outcome: 400, status: MarketStatus::SettledLate, pool_result: 5 * USDC - pays };
    assert_eq!(last_events(&s).last().unwrap(), &settled.to_xdr(&s.env, &s.pool.address));
}

#[test]
fn a_void_settle_and_an_expiry_publish_a_zero_result() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m1, ev1) = listed(&s, "ev-void");
    let (m2, _) = listed(&s, "ev-expire");
    for m in [m1, m2] {
        s.pool.back(&user(&s, 10), &m, &Side::Late, &(2 * USDC));
        s.pool.back(&user(&s, 10), &m, &Side::OnTime, &(3 * USDC));
    }
    at(&s, T0 + 900);
    decide(&s, &ev1, VOID);
    s.pool.settle(&m1);
    let void = Settled { market: m1, outcome: VOID, status: MarketStatus::Void, pool_result: 0 };
    assert_eq!(last_events(&s).last().unwrap(), &void.to_xdr(&s.env, &s.pool.address));
    at(&s, T0 + 600 + EXPIRE_AFTER);
    s.pool.expire(&m2);
    let expired = Settled { market: m2, ..void };
    assert_eq!(last_events(&s).last().unwrap(), &expired.to_xdr(&s.env, &s.pool.address));
}

/// Markets, records, LP shares and the contract itself are kept alive for 60 days from
/// their last write.
#[test]
fn storage_is_kept_for_sixty_days() {
    let s = setup();
    let keep = 60 * 17_280;
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "ttl");
    s.pool.back(&user(&s, 10), &m, &Side::Late, &USDC);
    at(&s, T0 + 900);
    decide(&s, &ev, 400);
    s.pool.settle(&m);
    s.env.as_contract(&s.pool.address, || {
        let p = s.env.storage().persistent();
        assert_eq!(p.get_ttl(&Key::Market(m)), keep);
        assert_eq!(p.get_ttl(&Key::Route(str(&s, "LIV-MAN"))), keep);
        assert_eq!(p.get_ttl(&Key::Shares(s.lp.clone())), keep);
        assert_eq!(s.env.storage().instance().get_ttl(), keep);
    });
}

/// Found by the random play test on 22 Dec 2026. Shares redeem against what open markets do
/// not hold back. When the last LP leaves with a market still open and the pool then wins,
/// what that market held has no owner until the next deposit. Winners are paid either way.
#[test]
fn the_last_lp_out_leaves_what_open_markets_hold() {
    let s = setup();
    let shares = s.pool.deposit(&s.lp, &(500 * USDC));
    let (m, ev) = listed(&s, "last-out");
    s.pool.back(&user(&s, 10), &m, &Side::OnTime, &USDC);
    let held = s.pool.reserved();
    assert!(held > USDC);
    s.pool.withdraw(&s.lp, &shares);
    assert_eq!((s.pool.total_shares(), s.pool.pool_value()), (0, 0));
    at(&s, T0 + 900);
    decide(&s, &ev, 400);
    s.pool.settle(&m);
    assert_eq!((s.pool.reserved(), s.pool.pool_value()), (0, held));
    // The next depositor owns it, along with their own money.
    let next = user(&s, 10);
    let theirs = s.pool.deposit(&next, &USDC);
    assert_eq!(s.pool.withdraw(&next, &theirs), held + USDC);
    assert_eq!(s.usdc.balance(&s.pool.address), 0);
}
