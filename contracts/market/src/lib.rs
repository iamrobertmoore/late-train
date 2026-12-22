#![no_std]
//! Event markets with a pool as the standing counterparty.
//!
//! A market asks one question about one event: "will this train arrive `late_after`
//! seconds or more after its scheduled time?" People back "late" or "on time" with USDC at
//! a price fixed when they stake. The pool takes the other side of every stake.
//!
//! Prices come from the route's punctuality record, which lives in this contract and
//! updates every time one of its markets settles: `p(late) = (late + 1) / (total + 2)`,
//! plus the pool's margin, clamped to [2%, 98%]. The record can be seeded from published
//! history when a route is first listed.
//!
//! The pool never risks more than `cap_bps` of its value on one market: a stake that would
//! push the market's worst case past that is refused. Every payout a market could owe is
//! held back from withdrawals until it settles.
//!
//! Settlement reads the oracle through `event-oracle-interface` only. Anyone can call
//! `settle` once the outcome is final; winners are paid in the same call. If the event did
//! not happen (a cancelled train), every stake is refunded. Each payment is a token
//! transfer, so the token's own transfer events are the payment record; this contract adds
//! one `Settled` event per market. That keeps a full market inside the network's limit on
//! event bytes per transaction.
use event_oracle_interface::{EventOracleClient, VOID};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env,
    String, Vec,
};

const BPS: i128 = 10_000;
const MIN_PRICE: i128 = 200;
const MAX_PRICE: i128 = 9_800;
/// Settlement pays every position in one transaction. 50 positions measured at 16M CPU
/// instructions and under the 16 KB event limit (test `settling_a_full_market_fits_one_transaction`).
pub const MAX_POSITIONS: u32 = 50;
const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 60 * DAY_LEDGERS;
/// How long a market's own entry is paid for on each write. A market closes, settles and pays
/// within hours, so it buys the network's 7-day minimum and no more: rent is most of what a
/// listing costs. Anyone can extend an entry, or restore it once archived. Pool shares and
/// route records are balances and history the contract needs, so they keep the longer term.
const MARKET_LEDGERS: u32 = 7 * DAY_LEDGERS;
/// A market whose train never gets a final outcome can be refunded this long after it closes.
pub const EXPIRE_AFTER: u64 = 6 * 60 * 60;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadParams = 1,
    UnknownMarket = 2,
    MarketClosed = 3,
    NotSettleable = 4,
    OverCap = 5,
    TooSmall = 6,
    TooManyPositions = 7,
    InsufficientShares = 8,
    InsufficientFree = 9,
    AlreadySettled = 10,
    OutcomeKnown = 11,
    NotExpired = 12,
    /// The pool is worth nothing while shares are outstanding: a deposit would be diluted.
    PoolEmpty = 13,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Side {
    Late,
    OnTime,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MarketStatus {
    Open,
    /// The train was late: the late side was paid.
    SettledLate,
    /// The train was on time: the on-time side was paid.
    SettledOnTime,
    /// The event did not happen: stakes refunded.
    Void,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    /// Pool margin on top of the fair price, in basis points of the price.
    pub margin_bps: i128,
    /// Most the pool may lose on one market, in basis points of its value.
    pub cap_bps: i128,
    /// Smallest stake, in token units.
    pub min_stake: i128,
    /// Most positions in one market (settlement pays them all in one call).
    pub max_positions: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub late: u32,
    pub total: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub who: Address,
    pub side: Side,
    pub stake: i128,
    /// What this position is paid if its side wins.
    pub payout: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Market {
    pub event: BytesN<32>,
    pub route: String,
    pub label: String,
    /// No stakes at or after this time.
    pub closes_at: u64,
    /// "Late" means a delay of at least this many seconds.
    pub late_after: i128,
    /// Price of "late" per 1 paid out, in basis points; "on time" in `price_on_bps`.
    pub price_late_bps: i128,
    pub price_on_bps: i128,
    pub staked: i128,
    pub pays_if_late: i128,
    pub pays_if_on: i128,
    pub positions: Vec<Position>,
    pub status: MarketStatus,
    /// The oracle's value at settlement (seconds late, or VOID).
    pub outcome: Option<i128>,
}

#[contracttype]
enum Key {
    Admin,
    Token,
    Oracle,
    Params,
    TotalShares,
    Reserved,
    NextId,
    Market(u64),
    Route(String),
    Shares(Address),
}

#[contractevent]
pub struct Listed {
    #[topic]
    pub market: u64,
    pub event: BytesN<32>,
    pub price_late_bps: i128,
    pub price_on_bps: i128,
}

#[contractevent]
pub struct Backed {
    #[topic]
    pub market: u64,
    pub who: Address,
    pub side: Side,
    pub stake: i128,
    pub payout: i128,
}

#[contractevent]
pub struct Settled {
    #[topic]
    pub market: u64,
    pub outcome: i128,
    pub status: MarketStatus,
    pub pool_result: i128,
}

#[contractevent]
pub struct Liquidity {
    #[topic]
    pub who: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contract]
pub struct MarketPool;

#[contractimpl]
impl MarketPool {
    pub fn __constructor(env: Env, admin: Address, token: Address, oracle: Address, params: Params) {
        check_params(&env, &params);
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Token, &token);
        s.set(&Key::Oracle, &oracle);
        s.set(&Key::Params, &params);
        s.set(&Key::TotalShares, &0i128);
        s.set(&Key::Reserved, &0i128);
        s.set(&Key::NextId, &0u64);
    }

    // ----- liquidity -----

    /// Adds `amount` to the pool for shares at the pool's current value.
    pub fn deposit(env: Env, from: Address, amount: i128) -> i128 {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::TooSmall);
        }
        let total = total_shares(&env);
        let value = pool_value(&env);
        if total > 0 && value <= 0 {
            panic_with_error!(&env, Error::PoolEmpty);
        }
        let shares = if total == 0 { amount } else { amount * total / value };
        if shares <= 0 {
            panic_with_error!(&env, Error::TooSmall);
        }
        token(&env).transfer(&from, &env.current_contract_address(), &amount);
        set_shares(&env, &from, shares_of(&env, &from) + shares);
        env.storage().instance().set(&Key::TotalShares, &(total + shares));
        Liquidity { who: from, amount, shares }.publish(&env);
        shares
    }

    /// Burns `shares` for their part of the pool's value. Money that open markets could
    /// owe stays in the pool.
    pub fn withdraw(env: Env, to: Address, shares: i128) -> i128 {
        to.require_auth();
        let held = shares_of(&env, &to);
        if shares <= 0 || shares > held {
            panic_with_error!(&env, Error::InsufficientShares);
        }
        let total = total_shares(&env);
        let amount = shares * pool_value(&env) / total;
        if amount > pool_value(&env) {
            panic_with_error!(&env, Error::InsufficientFree);
        }
        set_shares(&env, &to, held - shares);
        env.storage().instance().set(&Key::TotalShares, &(total - shares));
        token(&env).transfer(&env.current_contract_address(), &to, &amount);
        Liquidity { who: to, amount: -amount, shares: -shares }.publish(&env);
        amount
    }

    // ----- markets -----

    /// Seeds a route's punctuality record from published history. Admin only, and only
    /// before the route has a record.
    pub fn seed_route(env: Env, route: String, late: u32, total: u32) {
        admin(&env).require_auth();
        if late > total || env.storage().persistent().has(&Key::Route(route.clone())) {
            panic_with_error!(&env, Error::BadParams);
        }
        save_route(&env, &route, &Stats { late, total });
    }

    /// Lists a market on an oracle event. Prices are fixed now, from the route's record.
    /// Admin only (the market opener).
    pub fn list(env: Env, event: BytesN<32>, route: String, label: String, closes_at: u64, late_after: i128) -> u64 {
        admin(&env).require_auth();
        if closes_at <= env.ledger().timestamp() || late_after < 0 {
            panic_with_error!(&env, Error::BadParams);
        }
        let (price_late_bps, price_on_bps) = prices(&route_stats(&env, &route), params(&env).margin_bps);
        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap();
        env.storage().instance().set(&Key::NextId, &(id + 1));
        let m = Market {
            event: event.clone(),
            route,
            label,
            closes_at,
            late_after,
            price_late_bps,
            price_on_bps,
            staked: 0,
            pays_if_late: 0,
            pays_if_on: 0,
            positions: Vec::new(&env),
            status: MarketStatus::Open,
            outcome: None,
        };
        save_market(&env, id, &m);
        Listed { market: id, event, price_late_bps, price_on_bps }.publish(&env);
        id
    }

    /// Backs `side` of `market` with `stake`. Returns what it pays if that side wins.
    pub fn back(env: Env, who: Address, market: u64, side: Side, stake: i128) -> i128 {
        who.require_auth();
        let p = params(&env);
        let mut m = load_market(&env, market);
        if m.status != MarketStatus::Open || env.ledger().timestamp() >= m.closes_at {
            panic_with_error!(&env, Error::MarketClosed);
        }
        if oracle(&env).outcome(&m.event).is_some() {
            panic_with_error!(&env, Error::OutcomeKnown);
        }
        if stake < p.min_stake {
            panic_with_error!(&env, Error::TooSmall);
        }
        if m.positions.len() >= p.max_positions {
            panic_with_error!(&env, Error::TooManyPositions);
        }
        let price = match side {
            Side::Late => m.price_late_bps,
            Side::OnTime => m.price_on_bps,
        };
        let payout = stake * BPS / price;

        let old_worst = worst_case(&m);
        let value_before = pool_value(&env);
        m.staked += stake;
        match side {
            Side::Late => m.pays_if_late += payout,
            Side::OnTime => m.pays_if_on += payout,
        }
        let new_worst = worst_case(&m);
        // The pool's worst loss on this market: what it could pay, less what it holds.
        let loss = new_worst - m.staked;
        if loss > value_before * p.cap_bps / BPS {
            panic_with_error!(&env, Error::OverCap);
        }

        token(&env).transfer(&who, &env.current_contract_address(), &stake);
        let reserved = reserved(&env) - old_worst + new_worst;
        env.storage().instance().set(&Key::Reserved, &reserved);
        m.positions.push_back(Position { who: who.clone(), side, stake, payout });
        save_market(&env, market, &m);
        Backed { market, who, side, stake, payout }.publish(&env);
        payout
    }

    /// Settles `market` from the oracle's final outcome and pays winners. Anyone can call.
    pub fn settle(env: Env, market: u64) -> MarketStatus {
        let mut m = load_market(&env, market);
        if m.status != MarketStatus::Open {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        let outcome = match oracle(&env).outcome(&m.event) {
            Some(o) => o.value,
            None => panic_with_error!(&env, Error::NotSettleable),
        };
        // What this market held back, before its status stops it counting.
        let held_back = worst_case(&m);
        let tok = token(&env);
        let me = env.current_contract_address();
        let mut paid_out: i128 = 0;
        if outcome == VOID {
            paid_out = refund_all(&env, &m);
            m.status = MarketStatus::Void;
        } else {
            let winner = if outcome >= m.late_after { Side::Late } else { Side::OnTime };
            for pos in m.positions.iter() {
                if pos.side == winner {
                    tok.transfer(&me, &pos.who, &pos.payout);
                    paid_out += pos.payout;
                }
            }
            let mut st = route_stats(&env, &m.route);
            st.total += 1;
            if winner == Side::Late {
                st.late += 1;
            }
            save_route(&env, &m.route, &st);
            m.status = if winner == Side::Late { MarketStatus::SettledLate } else { MarketStatus::SettledOnTime };
        }
        let reserved = reserved(&env) - held_back;
        env.storage().instance().set(&Key::Reserved, &reserved);
        m.outcome = Some(outcome);
        save_market(&env, market, &m);
        let pool_result = m.staked - paid_out;
        Settled { market, outcome, status: m.status, pool_result }.publish(&env);
        m.status
    }

    /// Refunds every stake on a market whose event never got a final outcome (no arrival
    /// time ever published, or a dispute never settled), once `EXPIRE_AFTER` has passed
    /// since it closed. Anyone can call. Stakes are never locked for good.
    pub fn expire(env: Env, market: u64) -> MarketStatus {
        let mut m = load_market(&env, market);
        if m.status != MarketStatus::Open {
            panic_with_error!(&env, Error::AlreadySettled);
        }
        if oracle(&env).outcome(&m.event).is_some() {
            panic_with_error!(&env, Error::OutcomeKnown);
        }
        if env.ledger().timestamp() < m.closes_at + EXPIRE_AFTER {
            panic_with_error!(&env, Error::NotExpired);
        }
        let held_back = worst_case(&m);
        let paid_out = refund_all(&env, &m);
        let reserved = reserved(&env) - held_back;
        env.storage().instance().set(&Key::Reserved, &reserved);
        m.status = MarketStatus::Void;
        save_market(&env, market, &m);
        Settled { market, outcome: VOID, status: m.status, pool_result: m.staked - paid_out }.publish(&env);
        m.status
    }

    /// Replaces this contract's code, keeping its address and storage. Admin only.
    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        admin(&env).require_auth();
        env.deployer().update_current_contract(soroban_sdk::ContractExecutable::Wasm(wasm_hash));
    }

    // ----- reads -----

    pub fn market(env: Env, market: u64) -> Market {
        load_market(&env, market)
    }

    pub fn market_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextId).unwrap()
    }

    pub fn route(env: Env, route: String) -> Stats {
        route_stats(&env, &route)
    }

    /// Prices a new market on `route` would list at, in basis points: (late, on time).
    pub fn quote(env: Env, route: String) -> (i128, i128) {
        prices(&route_stats(&env, &route), params(&env).margin_bps)
    }

    /// Pool value: tokens held, less everything open markets could owe.
    pub fn pool_value(env: Env) -> i128 {
        pool_value(&env)
    }

    pub fn reserved(env: Env) -> i128 {
        reserved(&env)
    }

    pub fn shares(env: Env, who: Address) -> i128 {
        shares_of(&env, &who)
    }

    pub fn total_shares(env: Env) -> i128 {
        total_shares(&env)
    }

    pub fn params(env: Env) -> Params {
        params(&env)
    }

    pub fn set_params(env: Env, params: Params) {
        admin(&env).require_auth();
        check_params(&env, &params);
        env.storage().instance().set(&Key::Params, &params);
    }
}

/// Fair price of "late" from the record with a uniform prior, then the margin, clamped.
pub fn prices(st: &Stats, margin_bps: i128) -> (i128, i128) {
    let p_late = (st.late as i128 + 1) * BPS / (st.total as i128 + 2);
    let with_margin = |p: i128| (p * (BPS + margin_bps) / BPS).clamp(MIN_PRICE, MAX_PRICE);
    (with_margin(p_late), with_margin(BPS - p_late))
}

fn worst_case(m: &Market) -> i128 {
    if m.status != MarketStatus::Open {
        return 0;
    }
    // A void outcome refunds stakes, which is never more than the larger payout.
    m.pays_if_late.max(m.pays_if_on).max(m.staked)
}

fn check_params(env: &Env, p: &Params) {
    if p.margin_bps < 0
        || p.margin_bps > 5_000
        || p.cap_bps <= 0
        || p.cap_bps > BPS / 2
        || p.min_stake <= 0
        || p.max_positions == 0
        || p.max_positions > MAX_POSITIONS
    {
        panic_with_error!(env, Error::BadParams);
    }
}

fn pool_value(env: &Env) -> i128 {
    token(env).balance(&env.current_contract_address()) - reserved(env)
}

fn reserved(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Reserved).unwrap()
}

fn total_shares(env: &Env) -> i128 {
    env.storage().instance().get(&Key::TotalShares).unwrap()
}

fn shares_of(env: &Env, who: &Address) -> i128 {
    env.storage().persistent().get(&Key::Shares(who.clone())).unwrap_or(0)
}

fn set_shares(env: &Env, who: &Address, n: i128) {
    let key = Key::Shares(who.clone());
    env.storage().persistent().set(&key, &n);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

fn refund_all(env: &Env, m: &Market) -> i128 {
    let tok = token(env);
    let me = env.current_contract_address();
    let mut paid = 0;
    for pos in m.positions.iter() {
        tok.transfer(&me, &pos.who, &pos.stake);
        paid += pos.stake;
    }
    paid
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&Key::Admin).unwrap()
}

fn params(env: &Env) -> Params {
    env.storage().instance().get(&Key::Params).unwrap()
}

fn token(env: &Env) -> token::Client<'_> {
    let a: Address = env.storage().instance().get(&Key::Token).unwrap();
    token::Client::new(env, &a)
}

fn oracle(env: &Env) -> EventOracleClient<'_> {
    let a: Address = env.storage().instance().get(&Key::Oracle).unwrap();
    EventOracleClient::new(env, &a)
}

fn route_stats(env: &Env, route: &String) -> Stats {
    env.storage().persistent().get(&Key::Route(route.clone())).unwrap_or(Stats { late: 0, total: 0 })
}

fn save_route(env: &Env, route: &String, st: &Stats) {
    let key = Key::Route(route.clone());
    env.storage().persistent().set(&key, st);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

fn load_market(env: &Env, id: u64) -> Market {
    match env.storage().persistent().get(&Key::Market(id)) {
        Some(m) => m,
        None => panic_with_error!(env, Error::UnknownMarket),
    }
}

fn save_market(env: &Env, id: u64, m: &Market) {
    let key = Key::Market(id);
    env.storage().persistent().set(&key, m);
    env.storage().persistent().extend_ttl(&key, MARKET_LEDGERS / 2, MARKET_LEDGERS);
    env.storage().instance().extend_ttl(KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

mod test;
