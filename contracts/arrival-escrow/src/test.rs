#![cfg(test)]
use super::*;
use event_oracle::{Config, EventOracle, EventOracleClient as Oracle};
use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec, Address, Env, String};

const T0: u64 = 1_766_300_000;

struct S {
    env: Env,
    escrow: ArrivalEscrowClient<'static>,
    oracle: Oracle<'static>,
    usdc: token::Client<'static>,
    a: Address,
    b: Address,
    sender: Address,
    courier: Address,
}

fn setup() -> S {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let oracle_id =
        env.register(EventOracle, (admin, vec![&env, a.clone(), b.clone()], Config { max_age: 120, tolerance: 60 }));
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let sender = Address::generate(&env);
    token::StellarAssetClient::new(&env, &sac.address()).mint(&sender, &1_000);
    S {
        escrow: ArrivalEscrowClient::new(&env, &env.register(ArrivalEscrow, ())),
        oracle: Oracle::new(&env, &oracle_id),
        usdc: token::Client::new(&env, &sac.address()),
        courier: Address::generate(&env),
        env,
        a,
        b,
        sender,
    }
}

fn deal(s: &S, max_delay: i128) -> (u64, BytesN<32>) {
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:arr:202612218840589:KGX"), &T0, &0);
    let id = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &400, &s.oracle.address, &ev, &max_delay);
    (id, ev)
}

fn decide(s: &S, ev: &BytesN<32>, v: i128) {
    s.oracle.report(&s.a, ev, &v, &T0);
    s.oracle.report(&s.b, ev, &v, &T0);
}

#[test]
fn in_time_pays_the_recipient() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 540);
    assert_eq!(s.escrow.release(&id), s.courier);
    assert_eq!(s.usdc.balance(&s.courier), 400);
}

#[test]
fn late_refunds_the_sender() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 601);
    assert_eq!(s.escrow.release(&id), s.sender);
    assert_eq!(s.usdc.balance(&s.sender), 1_000);
}

#[test]
fn a_cancelled_train_refunds_the_sender() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, VOID);
    assert_eq!(s.escrow.release(&id), s.sender);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn nothing_moves_while_the_reads_disagree() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    s.oracle.report(&s.a, &ev, &0, &T0);
    s.oracle.report(&s.b, &ev, &900, &T0);
    s.escrow.release(&id);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn a_deal_releases_once() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 0);
    s.escrow.release(&id);
    s.escrow.release(&id);
}
