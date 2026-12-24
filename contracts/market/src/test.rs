#![cfg(test)]
extern crate std;

use super::*;
use event_oracle::{Config, EventOracle, EventOracleClient as OracleAdmin};
use soroban_sdk::{testutils::Address as _, testutils::EnvTestConfig, testutils::Ledger, vec, Address, Env, String};

const T0: u64 = 1_766_300_000;
const USDC: i128 = 10_000_000; // 7 decimals
const LATE_AFTER: i128 = 300;

mod auth;
mod edges;
mod props;
mod reentry;

struct S {
    env: Env,
    pool: MarketPoolClient<'static>,
    oracle: OracleAdmin<'static>,
    usdc: token::Client<'static>,
    mint: token::StellarAssetClient<'static>,
    admin: Address,
    a: Address,
    b: Address,
    lp: Address,
}

fn setup_with(params: Params) -> S {
    setup_in(Env::default(), params)
}

/// The property tests build thousands of environments; they skip the snapshot file.
fn setup_quiet(params: Params) -> S {
    setup_in(Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false }), params)
}

fn setup_in(env: Env, params: Params) -> S {
    env.mock_all_auths();
    // Tests make hundreds of calls on one Env; the per-transaction limit is checked where it
    // matters, in `settling_a_full_market_fits_one_transaction`.
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let oracle_id = env.register(
        EventOracle,
        (admin.clone(), vec![&env, a.clone(), b.clone()], Config { max_age: 120, tolerance: 60 }),
    );
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    // As with Circle's USDC, the issuer can freeze an account.
    sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    let pool_id = env.register(MarketPool, (admin.clone(), sac.address(), oracle_id.clone(), params));
    let lp = Address::generate(&env);
    let mint = token::StellarAssetClient::new(&env, &sac.address());
    mint.mint(&lp, &(10_000 * USDC));
    S {
        pool: MarketPoolClient::new(&env, &pool_id),
        oracle: OracleAdmin::new(&env, &oracle_id),
        usdc: token::Client::new(&env, &sac.address()),
        mint,
        env,
        admin,
        a,
        b,
        lp,
    }
}

fn params() -> Params {
    Params { margin_bps: 500, cap_bps: 1_000, min_stake: USDC / 10, max_positions: 50 }
}

fn setup() -> S {
    setup_with(params())
}

fn user(s: &S, usdc: i128) -> Address {
    let u = Address::generate(&s.env);
    s.mint.mint(&u, &(usdc * USDC));
    u
}

fn str(s: &S, x: &str) -> String {
    String::from_str(&s.env, x)
}

/// Opens an oracle event and lists a market on it, closing 10 minutes from now.
fn listed(s: &S, subject: &str) -> (u64, BytesN<32>) {
    let ev = s.oracle.open(&str(s, subject), &T0, &0);
    let id = s.pool.list(&ev, &str(s, "LIV-MAN"), &str(s, "14:04 Manchester Piccadilly"), &(T0 + 600), &LATE_AFTER);
    (id, ev)
}

fn decide(s: &S, ev: &BytesN<32>, delay: i128) {
    let now = s.env.ledger().timestamp();
    s.oracle.report(&s.a, ev, &delay, &now);
    s.oracle.report(&s.b, ev, &delay, &now);
}

fn at(s: &S, t: u64) {
    s.env.ledger().set_timestamp(t);
}

#[test]
fn prices_follow_the_record() {
    assert_eq!(prices(&Stats { late: 0, total: 0 }, 500), (5_250, 5_250));
    assert_eq!(prices(&Stats { late: 30, total: 100 }, 500), (3_190, 7_309));
    assert_eq!(prices(&Stats { late: 0, total: 10_000 }, 500), (MIN_PRICE, MAX_PRICE));
    assert_eq!(prices(&Stats { late: 0, total: 0 }, 0), (5_000, 5_000));
}

#[test]
fn lp_deposit_and_withdraw_round_trip() {
    let s = setup();
    assert_eq!(s.pool.deposit(&s.lp, &(1_000 * USDC)), 1_000 * USDC);
    assert_eq!(s.pool.pool_value(), 1_000 * USDC);
    assert_eq!(s.pool.withdraw(&s.lp, &(1_000 * USDC)), 1_000 * USDC);
    assert_eq!(s.usdc.balance(&s.lp), 10_000 * USDC);
    assert_eq!(s.pool.total_shares(), 0);
}

#[test]
fn late_train_pays_the_late_side_in_the_settle_call() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t1");
    let alice = user(&s, 10);
    let bob = user(&s, 10);
    let pays = s.pool.back(&alice, &m, &Side::Late, &(2 * USDC));
    assert_eq!(pays, 2 * USDC * BPS / 5_250);
    s.pool.back(&bob, &m, &Side::OnTime, &(3 * USDC));
    assert_eq!(s.pool.reserved(), 3 * USDC * BPS / 5_250);

    at(&s, T0 + 900);
    decide(&s, &ev, 372);
    assert_eq!(s.pool.settle(&m), MarketStatus::SettledLate);

    assert_eq!(s.usdc.balance(&alice), 8 * USDC + pays);
    assert_eq!(s.usdc.balance(&bob), 7 * USDC);
    assert_eq!(s.pool.reserved(), 0);
    assert_eq!(s.pool.pool_value(), 1_000 * USDC + 5 * USDC - pays);
    assert_eq!(s.pool.market(&m).outcome, Some(372));
    assert_eq!(s.pool.route(&str(&s, "LIV-MAN")), Stats { late: 1, total: 1 });
}

#[test]
fn early_or_slightly_late_is_on_time() {
    for delay in [-60i128, 0, LATE_AFTER - 1] {
        let s = setup();
        s.pool.deposit(&s.lp, &(1_000 * USDC));
        let (m, ev) = listed(&s, "t2");
        let bob = user(&s, 10);
        let pays = s.pool.back(&bob, &m, &Side::OnTime, &USDC);
        at(&s, T0 + 900);
        decide(&s, &ev, delay);
        s.pool.settle(&m);
        assert_eq!(s.usdc.balance(&bob), 9 * USDC + pays);
        assert_eq!(s.pool.route(&str(&s, "LIV-MAN")), Stats { late: 0, total: 1 });
    }
}

#[test]
fn exactly_late_after_counts_as_late() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t3");
    at(&s, T0 + 900);
    decide(&s, &ev, LATE_AFTER);
    s.pool.settle(&m);
    assert_eq!(s.pool.market(&m).status, MarketStatus::SettledLate);
}

#[test]
fn a_cancelled_train_refunds_everyone_and_leaves_the_record_alone() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t4");
    let alice = user(&s, 10);
    let bob = user(&s, 10);
    s.pool.back(&alice, &m, &Side::Late, &(2 * USDC));
    s.pool.back(&bob, &m, &Side::OnTime, &(3 * USDC));
    at(&s, T0 + 900);
    decide(&s, &ev, VOID);
    assert_eq!(s.pool.settle(&m), MarketStatus::Void);
    assert_eq!(s.usdc.balance(&alice), 10 * USDC);
    assert_eq!(s.usdc.balance(&bob), 10 * USDC);
    assert_eq!(s.pool.pool_value(), 1_000 * USDC);
    assert_eq!(s.pool.route(&str(&s, "LIV-MAN")), Stats { late: 0, total: 0 });
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn the_cap_refuses_a_stake_that_risks_too_much() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    let (m, _) = listed(&s, "t5");
    // Cap is 10% of 100 = 10 USDC of loss. 12 USDC at 0.525 pays 22.86: loss 10.86.
    let whale = user(&s, 100);
    s.pool.back(&whale, &m, &Side::Late, &(12 * USDC));
}

#[test]
fn the_cap_nets_both_sides() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    let (m, _) = listed(&s, "t6");
    let x = user(&s, 100);
    let y = user(&s, 100);
    s.pool.back(&x, &m, &Side::Late, &(10 * USDC));
    // Backing the other side lowers the pool's worst case, so a stake this size fits.
    s.pool.back(&y, &m, &Side::OnTime, &(10 * USDC));
    s.pool.back(&x, &m, &Side::Late, &(5 * USDC));
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn no_stakes_once_the_market_closes() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _) = listed(&s, "t7");
    at(&s, T0 + 600);
    s.pool.back(&user(&s, 10), &m, &Side::Late, &USDC);
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn no_stakes_once_the_outcome_is_known() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t8");
    decide(&s, &ev, 500);
    s.pool.back(&user(&s, 10), &m, &Side::Late, &USDC);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn no_settling_before_the_oracle_decides() {
    let s = setup();
    let (m, ev) = listed(&s, "t9");
    s.oracle.report(&s.a, &ev, &500, &T0);
    s.pool.settle(&m);
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn a_market_settles_once() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t10");
    decide(&s, &ev, 0);
    s.pool.settle(&m);
    s.pool.settle(&m);
}

#[test]
fn withdrawals_leave_what_open_markets_could_owe() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    let (m, ev) = listed(&s, "t11");
    let alice = user(&s, 10);
    let pays = s.pool.back(&alice, &m, &Side::Late, &(5 * USDC));
    let got = s.pool.withdraw(&s.lp, &(100 * USDC));
    assert_eq!(got, 105 * USDC - pays);
    assert_eq!(s.usdc.balance(&s.pool.address), pays);
    decide(&s, &ev, 400);
    s.pool.settle(&m);
    assert_eq!(s.usdc.balance(&alice), 5 * USDC + pays);
    assert_eq!(s.usdc.balance(&s.pool.address), 0);
}

#[test]
fn a_later_lp_buys_in_at_the_current_value() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    let (m, ev) = listed(&s, "t12");
    s.pool.back(&user(&s, 10), &m, &Side::Late, &(5 * USDC));
    decide(&s, &ev, 0); // on time: the pool keeps the 5
    s.pool.settle(&m);
    assert_eq!(s.pool.pool_value(), 105 * USDC);
    let late_lp = user(&s, 21);
    assert_eq!(s.pool.deposit(&late_lp, &(21 * USDC)), 20 * USDC);
    assert_eq!(s.pool.withdraw(&late_lp, &(20 * USDC)), 21 * USDC);
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn stakes_below_the_minimum_are_refused() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    let (m, _) = listed(&s, "t13");
    s.pool.back(&user(&s, 1), &m, &Side::Late, &(USDC / 100));
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn a_market_holds_a_bounded_number_of_positions() {
    let s = setup_with(Params { max_positions: 2, ..params() });
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _) = listed(&s, "t14");
    let u = user(&s, 10);
    for _ in 0..3 {
        s.pool.back(&u, &m, &Side::OnTime, &USDC);
    }
}

#[test]
fn seeded_history_sets_the_listing_price() {
    let s = setup();
    s.pool.seed_route(&str(&s, "LIV-MAN"), &30, &100);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.pool.quote(&str(&s, "LIV-MAN")), (3_190, 7_309));
    let (m, _) = listed(&s, "t15");
    assert_eq!(s.pool.market(&m).price_late_bps, 3_190);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_route_is_seeded_once() {
    let s = setup();
    s.pool.seed_route(&str(&s, "LIV-MAN"), &1, &10);
    s.pool.seed_route(&str(&s, "LIV-MAN"), &1, &10);
}

/// Random markets, stakes and outcomes: the pool always holds what it could owe, its value
/// never goes negative, and after every market settles nothing is left reserved.
#[test]
fn the_pool_stays_solvent_under_random_play() {
    let s = setup_with(Params { max_positions: MAX_POSITIONS, ..params() });
    s.pool.deposit(&s.lp, &(200 * USDC));
    let mut seed: u64 = 0x5eed_1a7e;
    let mut rnd = |n: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let users: std::vec::Vec<Address> = (0..6).map(|_| user(&s, 1_000)).collect();
    for round in 0..12u64 {
        let base = T0 + round * 10_000;
        at(&s, base);
        let ev = s.oracle.open(&str(&s, &std::format!("r{round}")), &base, &0);
        let route = str(&s, if rnd(2) == 0 { "A-B" } else { "C-D" });
        let m = s.pool.list(&ev, &route, &str(&s, "x"), &(base + 600), &LATE_AFTER);
        for _ in 0..rnd(30) {
            let who = &users[rnd(users.len() as u64) as usize];
            let side = if rnd(2) == 0 { Side::Late } else { Side::OnTime };
            let stake = (1 + rnd(40) as i128) * USDC / 4;
            let _ = s.pool.try_back(who, &m, &side, &stake);
            let held = s.usdc.balance(&s.pool.address);
            assert!(held >= s.pool.reserved(), "under-reserved");
            assert!(s.pool.pool_value() >= 0);
        }
        at(&s, base + 900);
        let delay = match rnd(5) {
            0 => VOID,
            1 => -30,
            _ => rnd(900) as i128,
        };
        decide(&s, &ev, delay);
        s.pool.settle(&m);
        assert_eq!(s.pool.reserved(), 0);
        assert_eq!(s.pool.pool_value(), s.usdc.balance(&s.pool.address));
    }
    let total = s.pool.total_shares();
    let value = s.pool.pool_value();
    assert_eq!(s.pool.withdraw(&s.lp, &total), value);
    assert_eq!(s.usdc.balance(&s.pool.address), 0);
}

/// Settlement pays every winner in one call, so a full market must fit the default
/// per-transaction budget.
#[test]
fn settling_a_full_market_fits_one_transaction() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "full");
    assert_eq!(params().max_positions, MAX_POSITIONS);
    for _ in 0..MAX_POSITIONS {
        s.pool.back(&user(&s, 10), &m, &Side::Late, &(USDC / 5));
    }
    decide(&s, &ev, 500);
    s.env.cost_estimate().budget().reset_unlimited();
    // The event-bytes limit (16 KB) is enforced by the test host itself.
    assert_eq!(s.pool.settle(&m), MarketStatus::SettledLate);
    let b = s.env.cost_estimate().budget();
    let (cpu, mem) = (b.cpu_instruction_cost(), b.memory_bytes_cost());
    std::println!("settle {MAX_POSITIONS} positions: cpu {cpu} mem {mem}");
    // Testnet limits read 21 Dec 2026: 400M instructions, 40 MiB. Keep a 4x margin.
    assert!(cpu < 100_000_000, "cpu {cpu}");
    assert!(mem < 10 * 1024 * 1024, "mem {mem}");
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn max_positions_has_a_ceiling() {
    setup_with(Params { max_positions: MAX_POSITIONS + 1, ..params() });
}

#[test]
fn a_train_that_never_reports_is_refunded_after_the_expiry() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _ev) = listed(&s, "never");
    let alice = user(&s, 10);
    let bob = user(&s, 10);
    s.pool.back(&alice, &m, &Side::Late, &(2 * USDC));
    s.pool.back(&bob, &m, &Side::OnTime, &(3 * USDC));
    at(&s, T0 + 600 + EXPIRE_AFTER);
    assert_eq!(s.pool.expire(&m), MarketStatus::Void);
    assert_eq!(s.usdc.balance(&alice), 10 * USDC);
    assert_eq!(s.usdc.balance(&bob), 10 * USDC);
    assert_eq!(s.pool.reserved(), 0);
    assert_eq!(s.pool.pool_value(), 1_000 * USDC);
}

#[test]
#[should_panic(expected = "Error(Contract, #12)")]
fn no_expiry_before_its_time() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, _ev) = listed(&s, "early");
    at(&s, T0 + 600 + EXPIRE_AFTER - 1);
    s.pool.expire(&m);
}

#[test]
#[should_panic(expected = "Error(Contract, #11)")]
fn a_decided_market_settles_rather_than_expires() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "decided");
    at(&s, T0 + 900);
    decide(&s, &ev, 400);
    at(&s, T0 + 600 + EXPIRE_AFTER);
    s.pool.expire(&m);
}

#[test]
#[should_panic(expected = "Error(Contract, #10)")]
fn an_expired_market_cannot_be_settled_later() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "late-report");
    at(&s, T0 + 600 + EXPIRE_AFTER);
    s.pool.expire(&m);
    decide(&s, &ev, 400);
    s.pool.settle(&m);
}

#[test]
fn only_the_admin_can_upgrade() {
    let s = setup();
    s.env.mock_auths(&[]);
    let hash = BytesN::from_array(&s.env, &[0; 32]);
    assert!(s.pool.try_upgrade(&hash).is_err());
}

/// With `cap_bps` at 100% (allowed by `check_params`), one stake can take the pool's value
/// to exactly zero while shares are outstanding. A deposit then gets one share per unit
/// (the empty-pool rule), so the old shares, worth nothing, take half of the new money.
/// A pool worth nothing while shares are outstanding refuses deposits, so a newcomer is
/// never diluted. Reached only through a market risking the whole pool, which `check_params`
/// no longer allows; the guard in `deposit` stays as a second line.
#[test]
fn a_deposit_into_a_pool_worth_nothing_is_refused() {
    let s = setup();
    s.pool.deposit(&s.lp, &(100 * USDC));
    // Force the state directly: reserve everything the pool holds.
    s.env.as_contract(&s.pool.address, || s.env.storage().instance().set(&Key::Reserved, &(100 * USDC)));
    assert_eq!(s.pool.pool_value(), 0);
    let newcomer = user(&s, 100);
    assert_eq!(
        s.pool.try_deposit(&newcomer, &(100 * USDC)),
        Err(Ok(soroban_sdk::Error::from_contract_error(crate::Error::PoolEmpty as u32)))
    );
    assert_eq!(s.usdc.balance(&newcomer), 100 * USDC);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_market_cannot_risk_more_than_half_the_pool() {
    setup_with(Params { cap_bps: BPS / 2 + 1, ..params() });
}

#[test]
fn closing_early_stops_new_stakes_and_keeps_placed_ones() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "close-early");
    let alice = user(&s, 10);
    let pays = s.pool.back(&alice, &m, &Side::Late, &USDC);
    let reserved = s.pool.reserved();

    at(&s, T0 + 60);
    s.pool.close(&m);
    assert_eq!(s.pool.market(&m).closes_at, T0 + 60);
    assert_eq!(s.pool.reserved(), reserved);
    let bob = user(&s, 10);
    assert_eq!(s.pool.try_back(&bob, &m, &Side::Late, &USDC), Err(Ok(Error::MarketClosed.into())));

    at(&s, T0 + 900);
    decide(&s, &ev, 400);
    assert_eq!(s.pool.settle(&m), MarketStatus::SettledLate);
    assert_eq!(s.usdc.balance(&alice), 9 * USDC + pays);
    assert_eq!(s.pool.reserved(), 0);
}

#[test]
fn a_market_closes_once_and_never_reopens() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let closed = Err(Ok(Error::MarketClosed.into()));
    let (m, _) = listed(&s, "close-once");
    at(&s, T0 + 60);
    s.pool.close(&m);
    // A second close would move the closing time, and with it the refund deadline.
    assert_eq!(s.pool.try_close(&m), closed);
    at(&s, T0 + 90);
    assert_eq!(s.pool.try_close(&m), closed);
    assert_eq!(s.pool.market(&m).closes_at, T0 + 60);

    // One that closed at its own time cannot be closed again, to the second.
    let (on_time, _) = listed(&s, "close-own-time");
    at(&s, T0 + 600);
    assert_eq!(s.pool.try_close(&on_time), closed);

    // Nor can one that has ended: this one is refunded, and its closing time stays put.
    at(&s, T0 + 60 + EXPIRE_AFTER);
    assert_eq!(s.pool.expire(&m), MarketStatus::Void);
    assert_eq!(s.pool.try_close(&m), closed);
}

#[test]
fn a_settled_market_cannot_be_closed_even_before_its_closing_time() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "close-settled");
    at(&s, T0 + 30);
    decide(&s, &ev, 0);
    s.pool.settle(&m);
    assert_eq!(s.pool.try_close(&m), Err(Ok(Error::MarketClosed.into())));
    assert_eq!(s.pool.market(&m).closes_at, T0 + 600);
}

/// Freezes an account the way the USDC issuer can. A removed trustline fails the same way.
fn freeze(s: &S, who: &Address, frozen: bool) {
    s.mint.set_authorized(who, &!frozen);
}

#[test]
fn a_winner_that_cannot_be_paid_holds_nobody_up_and_claims_later() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "unpayable");
    let (good, bad) = (user(&s, 10), user(&s, 10));
    let good_pays = s.pool.back(&good, &m, &Side::Late, &(5 * USDC));
    let bad_pays = s.pool.back(&bad, &m, &Side::Late, &USDC);
    freeze(&s, &bad, true);
    at(&s, T0 + 700);
    decide(&s, &ev, 900);

    assert_eq!(s.pool.settle(&m), MarketStatus::SettledLate);
    assert_eq!(s.usdc.balance(&good), 5 * USDC + good_pays);
    assert_eq!((s.usdc.balance(&bad), s.pool.owed(&bad)), (9 * USDC, bad_pays));
    // The debt is not the pool's money: providers cannot withdraw it.
    assert_eq!(s.pool.reserved(), 0);
    assert_eq!(s.pool.pool_value(), s.usdc.balance(&s.pool.address) - bad_pays);
    s.pool.withdraw(&s.lp, &(1_000 * USDC));
    assert_eq!(s.usdc.balance(&s.pool.address), bad_pays);

    // The debt is kept as long as everything else, 60 days from its last write.
    s.env.as_contract(&s.pool.address, || {
        use soroban_sdk::testutils::storage::Persistent as _;
        assert_eq!(s.env.storage().persistent().get_ttl(&Key::Owed(bad.clone())), 60 * 17_280);
    });
    // Still frozen: the claim fails and the debt stays.
    assert!(s.pool.try_claim(&bad).is_err());
    assert_eq!(s.pool.owed(&bad), bad_pays);
    freeze(&s, &bad, false);
    s.env.mock_auths(&[]);
    assert_eq!(s.pool.claim(&bad), bad_pays);
    assert_eq!((s.usdc.balance(&bad), s.pool.owed(&bad)), (9 * USDC + bad_pays, 0));
    assert_eq!((s.usdc.balance(&s.pool.address), s.pool.pool_value()), (0, 0));
    assert_eq!(s.pool.try_claim(&bad), Err(Ok(Error::NothingOwed.into())));
}

#[test]
fn debts_from_refunds_and_payouts_add_up_per_account() {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m1, ev1) = listed(&s, "debt-void");
    let (m2, _) = listed(&s, "debt-expired");
    let (x, y) = (user(&s, 10), user(&s, 10));
    s.pool.back(&x, &m1, &Side::Late, &(2 * USDC));
    s.pool.back(&x, &m2, &Side::OnTime, &(3 * USDC));
    s.pool.back(&y, &m2, &Side::Late, &USDC);
    freeze(&s, &x, true);
    freeze(&s, &y, true);
    at(&s, T0 + 700);
    decide(&s, &ev1, VOID);
    assert_eq!(s.pool.settle(&m1), MarketStatus::Void);
    assert_eq!(s.pool.owed(&x), 2 * USDC);
    at(&s, T0 + 600 + EXPIRE_AFTER);
    assert_eq!(s.pool.expire(&m2), MarketStatus::Void);
    assert_eq!((s.pool.owed(&x), s.pool.owed(&y)), (5 * USDC, USDC));
    assert_eq!(s.pool.pool_value(), 1_000 * USDC);
    // One claim leaves the other account's debt alone.
    freeze(&s, &x, false);
    assert_eq!(s.pool.claim(&x), 5 * USDC);
    assert_eq!((s.pool.owed(&y), s.pool.pool_value()), (USDC, 1_000 * USDC));
}

#[test]
fn a_late_deposit_takes_no_part_of_a_result_already_known() {
    let s = setup();
    let first = s.pool.deposit(&s.lp, &(10 * USDC));
    let mut open = std::vec::Vec::new();
    for n in 0..5 {
        let (m, ev) = listed(&s, &std::format!("known-{n}"));
        s.pool.back(&user(&s, 10), &m, &Side::OnTime, &(6 * USDC / 10));
        open.push((m, ev));
    }
    at(&s, T0 + 700);
    // Every train was late, the oracle has said so, and nobody has called `settle` yet.
    for (_, ev) in &open {
        decide(&s, ev, 900);
    }
    let latecomer = user(&s, 100);
    let shares = s.pool.deposit(&latecomer, &(100 * USDC));
    for (m, _) in &open {
        s.pool.settle(m);
    }
    let out = s.pool.withdraw(&latecomer, &shares);
    assert!((100 * USDC - 2..=100 * USDC).contains(&out), "took {out}");
    // The five stakes belong to the provider who was there for them.
    assert!(s.pool.withdraw(&s.lp, &first) >= 13 * USDC);
}
