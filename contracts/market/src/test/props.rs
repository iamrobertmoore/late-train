//! Property tests for pricing and for the pool under random play. Raise the case count
//! with `PROPTEST_CASES=1000 cargo test`.
use super::*;
use proptest::prelude::*;

/// `cases` runs per property, or `PROPTEST_CASES` when set.
fn config(cases: u32) -> ProptestConfig {
    let cases = std::env::var("PROPTEST_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(cases);
    ProptestConfig { cases, ..ProptestConfig::default() }
}

proptest! {
    #![proptest_config(config(256))]

    /// Listing prices stay inside [2%, 98%], and together the two sides never sell 1 of
    /// payout for less than 1: the pool cannot be arbitraged by backing both sides. Away
    /// from the clamp the pair carries the full margin (less one unit of rounding).
    #[test]
    fn prices_stay_in_bounds_and_carry_the_margin(
        total in 0u32..1_000_000,
        late_part in 0.0f64..=1.0,
        margin in 0i128..=5_000,
    ) {
        let late = ((total as f64) * late_part) as u32;
        let (pl, po) = prices(&Stats { late, total }, margin);
        prop_assert!((MIN_PRICE..=MAX_PRICE).contains(&pl));
        prop_assert!((MIN_PRICE..=MAX_PRICE).contains(&po));
        prop_assert!(pl + po >= BPS);
        if pl < MAX_PRICE && po < MAX_PRICE {
            prop_assert!(pl + po >= BPS + margin - 1, "{} + {} with margin {}", pl, po, margin);
        }
        // A worse record never makes "late" cheaper.
        if late < total {
            let (pl2, po2) = prices(&Stats { late: late + 1, total }, margin);
            prop_assert!(pl2 >= pl && po2 <= po);
        }
    }
}

// ----- the pool under random play -----

const LPS: usize = 3;
const USERS: usize = 5;

#[derive(Clone, Debug)]
enum Op {
    Deposit {
        lp: usize,
        amount: i128,
    },
    /// Withdraw `pct` percent of the LP's shares.
    Withdraw {
        lp: usize,
        pct: i128,
    },
    List {
        route: usize,
    },
    Back {
        user: usize,
        market: usize,
        late: bool,
        stake: i128,
    },
    /// Both reporters read the same delay (or VOID) now.
    Decide {
        market: usize,
        delay: i128,
    },
    Settle {
        market: usize,
    },
    Expire {
        market: usize,
    },
    /// The admin stops new stakes early.
    Close {
        market: usize,
    },
    Wait(u64),
}

fn op() -> impl Strategy<Value = Op> {
    let delay = prop_oneof![1 => Just(VOID), 6 => -120i128..900];
    prop_oneof![
        2 => (0..LPS, 1i128..300 * USDC).prop_map(|(lp, amount)| Op::Deposit { lp, amount }),
        1 => (0..LPS, 1i128..=100).prop_map(|(lp, pct)| Op::Withdraw { lp, pct }),
        1 => (0usize..3).prop_map(|route| Op::List { route }),
        10 => (0..USERS, 0usize..6, any::<bool>(), 1i128..30 * USDC)
            .prop_map(|(user, market, late, stake)| Op::Back { user, market, late, stake }),
        2 => (0usize..6, delay).prop_map(|(market, delay)| Op::Decide { market, delay }),
        2 => (0usize..6).prop_map(|market| Op::Settle { market }),
        1 => (0usize..6).prop_map(|market| Op::Expire { market }),
        1 => (0usize..6).prop_map(|market| Op::Close { market }),
        2 => prop_oneof![1u64..900, 1u64..(2 * EXPIRE_AFTER)].prop_map(Op::Wait),
    ]
}

fn pool_params() -> impl Strategy<Value = Params> {
    // cap_bps up to the 50% that `check_params` allows.
    (0i128..=2_000, 100i128..=5_000, 1usize..=MAX_POSITIONS as usize).prop_map(|(margin_bps, cap_bps, max)| Params {
        margin_bps,
        cap_bps,
        min_stake: USDC / 10,
        max_positions: max as u32,
    })
}

/// What the pool must hold back for one market: the most it could pay out.
fn worst(m: &Market) -> i128 {
    if m.status != MarketStatus::Open {
        0
    } else {
        m.pays_if_late.max(m.pays_if_on).max(m.staked)
    }
}

struct Play {
    s: S,
    lps: std::vec::Vec<Address>,
    users: std::vec::Vec<Address>,
    markets: std::vec::Vec<(u64, BytesN<32>)>,
    /// The oracle outcome each market's event was given, if any.
    decided: std::vec::Vec<Option<i128>>,
    everyone_total: i128,
    /// The last share was redeemed while open markets still held something back, so what
    /// they release has no owner until someone deposits.
    unowned: bool,
}

impl Play {
    fn new(p: Params, seeds: [(u32, u32); 3]) -> Play {
        let s = setup_quiet(p);
        let lps: std::vec::Vec<Address> = (0..LPS).map(|_| user(&s, 5_000)).collect();
        let users: std::vec::Vec<Address> = (0..USERS).map(|_| user(&s, 5_000)).collect();
        for (i, (late, total)) in seeds.iter().enumerate() {
            if *total > 0 {
                s.pool.seed_route(&route(&s, i), &(*late).min(*total), total);
            }
        }
        let everyone_total = (LPS + USERS) as i128 * 5_000 * USDC;
        Play {
            s,
            lps,
            users,
            markets: std::vec::Vec::new(),
            decided: std::vec::Vec::new(),
            everyone_total,
            unowned: false,
        }
    }

    fn now(&self) -> u64 {
        self.s.env.ledger().timestamp()
    }

    fn balance(&self, a: &Address) -> i128 {
        self.s.usdc.balance(a)
    }

    /// Checks that hold after every step, whatever happened.
    fn invariants(&self) -> Result<(), TestCaseError> {
        let s = &self.s;
        let held = self.balance(&s.pool.address);
        let reserved = s.pool.reserved();
        let mut owed = 0;
        for (id, _) in &self.markets {
            owed += worst(&s.pool.market(id));
        }
        prop_assert!(reserved >= 0, "reserved {}", reserved);
        prop_assert_eq!(reserved, owed, "reserved must equal what open markets could pay");
        prop_assert!(held >= reserved, "pool holds {} but could owe {}", held, reserved);
        prop_assert_eq!(s.pool.pool_value(), held - reserved);
        let shares: i128 = self.lps.iter().map(|a| s.pool.shares(a)).sum();
        prop_assert_eq!(shares, s.pool.total_shares());
        let total: i128 = self.lps.iter().chain(self.users.iter()).map(|a| self.balance(a)).sum::<i128>() + held;
        prop_assert_eq!(total, self.everyone_total, "tokens are neither made nor lost");
        if s.pool.total_shares() > 0 {
            prop_assert!(s.pool.pool_value() > 0, "shares outstanding in a pool worth nothing");
        }
        Ok(())
    }

    fn step(&mut self, op: Op) -> Result<(), TestCaseError> {
        let s = &self.s;
        match op {
            Op::Deposit { lp, amount } => {
                let who = &self.lps[lp];
                let (total, value) = (s.pool.total_shares(), s.pool.pool_value());
                let best = value + s.pool.reserved();
                let expected = if total == 0 { amount } else { amount * total / best };
                let before = self.balance(who);
                match s.pool.try_deposit(who, &amount) {
                    Ok(Ok(shares)) => {
                        prop_assert!(expected > 0);
                        prop_assert_eq!(shares, expected);
                        prop_assert_eq!(self.balance(who), before - amount);
                        prop_assert_eq!(s.pool.total_shares(), total + shares);
                        prop_assert_eq!(s.pool.pool_value(), value + amount);
                        // The new shares are worth what was paid, less rounding in the
                        // pool's favour: never more.
                        let worth = shares * s.pool.pool_value() / s.pool.total_shares();
                        // With no shares out, value nobody owns goes to whoever deposits next.
                        let unowned = if total == 0 { value } else { 0 };
                        self.unowned = false;
                        prop_assert!(worth <= amount + unowned);
                        // And the depositor loses only rounding if every open market goes the pool's way.
                        let at_best = shares * (best + amount) / s.pool.total_shares();
                        prop_assert!(at_best >= amount - (best + amount) / (total + shares) - 1);
                    }
                    other => {
                        prop_assert!(expected <= 0, "{:?}", other);
                        prop_assert_eq!(other, Err(Ok(Error::TooSmall.into())));
                    }
                }
            }
            Op::Withdraw { lp, pct } => {
                let who = &self.lps[lp];
                let held = s.pool.shares(who);
                let shares = held * pct / 100;
                let (total, value) = (s.pool.total_shares(), s.pool.pool_value());
                let before = self.balance(who);
                match s.pool.try_withdraw(who, &shares) {
                    Ok(Ok(amount)) => {
                        // Shares redeem at exactly their part of the pool's value.
                        prop_assert_eq!(amount, shares * value / total);
                        prop_assert!(amount <= value);
                        prop_assert_eq!(self.balance(who), before + amount);
                        prop_assert_eq!(s.pool.shares(who), held - shares);
                        prop_assert_eq!(s.pool.total_shares(), total - shares);
                        if total == shares {
                            self.unowned = s.pool.reserved() > 0;
                        }
                    }
                    other => {
                        prop_assert!(shares <= 0, "{:?}", other);
                        prop_assert_eq!(other, Err(Ok(Error::InsufficientShares.into())));
                    }
                }
            }
            Op::List { route: r } => {
                let n = self.markets.len();
                let ev = s.oracle.open(&str(s, &std::format!("prop-{n}")), &self.now(), &0);
                let quote = s.pool.quote(&route(s, r));
                let id = s.pool.list(&ev, &route(s, r), &str(s, "x"), &(self.now() + 600), &LATE_AFTER);
                prop_assert_eq!(id, n as u64);
                let m = s.pool.market(&id);
                prop_assert_eq!((m.price_late_bps, m.price_on_bps), quote);
                self.markets.push((id, ev));
                self.decided.push(None);
            }
            Op::Back { user: u, market, late, stake } => {
                let Some((id, _)) = self.markets.get(market).cloned() else { return Ok(()) };
                let who = &self.users[u];
                let side = if late { Side::Late } else { Side::OnTime };
                let m = s.pool.market(&id);
                let p = s.pool.params();
                let price = if late { m.price_late_bps } else { m.price_on_bps };
                let payout = stake * BPS / price;
                let (pl, po) = if late {
                    (m.pays_if_late + payout, m.pays_if_on)
                } else {
                    (m.pays_if_late, m.pays_if_on + payout)
                };
                let new_worst = pl.max(po).max(m.staked + stake);
                let loss = new_worst - (m.staked + stake);
                let value = s.pool.pool_value();
                let expected_err = if m.status != MarketStatus::Open || self.now() >= m.closes_at {
                    Some(Error::MarketClosed)
                } else if self.decided[market].is_some() {
                    Some(Error::OutcomeKnown)
                } else if stake < p.min_stake {
                    Some(Error::TooSmall)
                } else if m.positions.len() >= p.max_positions {
                    Some(Error::TooManyPositions)
                } else if loss > value * p.cap_bps / BPS {
                    Some(Error::OverCap)
                } else {
                    None
                };
                let (reserved, before) = (s.pool.reserved(), self.balance(who));
                let r = s.pool.try_back(who, &id, &side, &stake);
                match expected_err {
                    Some(e) => {
                        prop_assert_eq!(r, Err(Ok(e.into())));
                        prop_assert_eq!(s.pool.market(&id), m);
                    }
                    None => {
                        prop_assert_eq!(r, Ok(Ok(payout)));
                        prop_assert_eq!(self.balance(who), before - stake);
                        prop_assert_eq!(s.pool.reserved(), reserved - worst(&m) + new_worst);
                        let after = s.pool.market(&id);
                        prop_assert_eq!(after.positions.len(), m.positions.len() + 1);
                        prop_assert_eq!(
                            (after.pays_if_late, after.pays_if_on, after.staked),
                            (pl, po, m.staked + stake)
                        );
                        // The cap: this market can never cost the pool more than its share.
                        prop_assert!(new_worst - after.staked <= value * p.cap_bps / BPS);
                    }
                }
            }
            Op::Decide { market, delay } => {
                let Some((_, ev)) = self.markets.get(market).cloned() else { return Ok(()) };
                if self.decided[market].is_none() {
                    decide(s, &ev, delay);
                    self.decided[market] = Some(delay);
                }
            }
            Op::Settle { market } => {
                let Some((id, _)) = self.markets.get(market).cloned() else { return Ok(()) };
                let m = s.pool.market(&id);
                let balances: std::vec::Vec<i128> = self.users.iter().map(|a| self.balance(a)).collect();
                let (reserved, record) = (s.pool.reserved(), s.pool.route(&m.route));
                let r = s.pool.try_settle(&id);
                if m.status != MarketStatus::Open {
                    prop_assert_eq!(r, Err(Ok(Error::AlreadySettled.into())));
                    return Ok(());
                }
                let Some(delay) = self.decided[market] else {
                    prop_assert_eq!(r, Err(Ok(Error::NotSettleable.into())));
                    return Ok(());
                };
                let status = if delay == VOID {
                    MarketStatus::Void
                } else if delay >= m.late_after {
                    MarketStatus::SettledLate
                } else {
                    MarketStatus::SettledOnTime
                };
                prop_assert_eq!(r, Ok(Ok(status)));
                let after = s.pool.market(&id);
                prop_assert_eq!(after.status, status);
                prop_assert_eq!(after.outcome, Some(delay));
                prop_assert_eq!(s.pool.reserved(), reserved - worst(&m));
                // The record moves by one settled train; a VOID leaves it alone.
                let mut st = record;
                if status != MarketStatus::Void {
                    st.total += 1;
                    st.late += (status == MarketStatus::SettledLate) as u32;
                }
                prop_assert_eq!(s.pool.route(&m.route), st);
                // Every winner is paid its payout in this call (every stake back on VOID).
                let mut paid = 0;
                for (i, a) in self.users.iter().enumerate() {
                    let won: i128 = m
                        .positions
                        .iter()
                        .filter(|p| p.who == *a)
                        .map(|p| match status {
                            MarketStatus::Void => p.stake,
                            MarketStatus::SettledLate if p.side == Side::Late => p.payout,
                            MarketStatus::SettledOnTime if p.side == Side::OnTime => p.payout,
                            _ => 0,
                        })
                        .sum();
                    prop_assert_eq!(self.balance(a), balances[i] + won);
                    paid += won;
                }
                prop_assert!(paid <= worst(&m), "paid {} but held back {}", paid, worst(&m));
            }
            Op::Expire { market } => {
                let Some((id, _)) = self.markets.get(market).cloned() else { return Ok(()) };
                let m = s.pool.market(&id);
                let balances: std::vec::Vec<i128> = self.users.iter().map(|a| self.balance(a)).collect();
                let reserved = s.pool.reserved();
                let r = s.pool.try_expire(&id);
                if m.status != MarketStatus::Open {
                    prop_assert_eq!(r, Err(Ok(Error::AlreadySettled.into())));
                } else if self.decided[market].is_some() {
                    prop_assert_eq!(r, Err(Ok(Error::OutcomeKnown.into())));
                } else if self.now() < m.closes_at + EXPIRE_AFTER {
                    prop_assert_eq!(r, Err(Ok(Error::NotExpired.into())));
                } else {
                    prop_assert_eq!(r, Ok(Ok(MarketStatus::Void)));
                    for (i, a) in self.users.iter().enumerate() {
                        let refund: i128 = m.positions.iter().filter(|p| p.who == *a).map(|p| p.stake).sum();
                        prop_assert_eq!(self.balance(a), balances[i] + refund);
                    }
                    prop_assert_eq!(s.pool.reserved(), reserved - worst(&m));
                    prop_assert_eq!(s.pool.market(&id).status, MarketStatus::Void);
                }
            }
            Op::Close { market } => {
                let Some((id, _)) = self.markets.get(market).cloned() else { return Ok(()) };
                let m = s.pool.market(&id);
                let (reserved, value) = (s.pool.reserved(), s.pool.pool_value());
                let r = s.pool.try_close(&id);
                let after = s.pool.market(&id);
                if m.status != MarketStatus::Open || self.now() >= m.closes_at {
                    prop_assert_eq!(r, Err(Ok(Error::MarketClosed.into())));
                    prop_assert_eq!(after, m);
                } else {
                    // Only the closing time moves, and only to now.
                    prop_assert_eq!(after, Market { closes_at: self.now(), ..m });
                }
                prop_assert_eq!((s.pool.reserved(), s.pool.pool_value()), (reserved, value));
            }
            Op::Wait(dt) => at(s, self.now() + dt),
        }
        Ok(())
    }
}

fn route(s: &S, i: usize) -> String {
    str(s, ["A-B", "C-D", "E-F"][i])
}

proptest! {
    #![proptest_config(config(128))]

    /// Random deposits, stakes, outcomes, expiries and withdrawals: the pool always holds
    /// every payout it could owe, `reserved` is exactly what open markets could pay and
    /// never negative, every refusal leaves the state alone, LP shares redeem at value,
    /// and once every market is closed out the LPs can take every last unit home,
    /// unless the last of them had already left while a market was open.
    #[test]
    fn the_pool_can_always_pay_every_winner(
        p in pool_params(),
        seeds in proptest::array::uniform3((0u32..200, 0u32..200)),
        ops in proptest::collection::vec(op(), 1..80),
    ) {
        let mut play = Play::new(p, seeds);
        play.step(Op::Deposit { lp: 0, amount: 500 * USDC })?;
        play.step(Op::List { route: 0 })?;
        play.invariants()?;
        for op in ops {
            play.step(op)?;
            play.invariants()?;
        }
        // Close out every market, then every LP withdraws everything.
        for i in 0..play.markets.len() {
            play.step(Op::Decide { market: i, delay: 400 })?;
            play.step(Op::Settle { market: i })?;
            play.invariants()?;
        }
        prop_assert_eq!(play.s.pool.reserved(), 0);
        for i in 0..LPS {
            play.step(Op::Withdraw { lp: i, pct: 100 })?;
            play.invariants()?;
        }
        prop_assert_eq!(play.s.pool.total_shares(), 0);
        // One known exception, pinned in `the_last_lp_out_leaves_what_open_markets_hold`.
        if !play.unowned {
            prop_assert_eq!(play.balance(&play.s.pool.address), 0);
        }
    }

    /// Depositing and withdrawing at once never returns more than was paid in.
    #[test]
    fn a_deposit_round_trip_never_makes_money(
        first in 1i128..1_000 * USDC,
        second in 1i128..1_000 * USDC,
        stake in 0i128..20 * USDC,
    ) {
        let s = setup_quiet(params());
        s.pool.deposit(&s.lp, &first);
        if stake >= USDC / 10 {
            let (m, _) = listed(&s, "rt");
            let _ = s.pool.try_back(&user(&s, 100), &m, &Side::Late, &stake);
        }
        let other = user(&s, 1_000);
        if let Ok(Ok(shares)) = s.pool.try_deposit(&other, &second) {
            let back = s.pool.withdraw(&other, &shares);
            prop_assert!(back <= second, "paid {} got {}", second, back);
        }
    }
}
