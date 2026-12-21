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

/// Signs one `lock` call by `who`, with the token transfer it authorizes underneath.
fn sign_lock(s: &S, who: &Address, recipient: &Address, ev: &BytesN<32>) {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    use soroban_sdk::IntoVal;
    let args: soroban_sdk::Vec<soroban_sdk::Val> = (
        s.sender.clone(),
        recipient.clone(),
        s.usdc.address.clone(),
        400i128,
        s.oracle.address.clone(),
        ev.clone(),
        600i128,
    )
        .into_val(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke {
            contract: &s.escrow.address,
            fn_name: "lock",
            args,
            sub_invokes: &[MockAuthInvoke {
                contract: &s.usdc.address,
                fn_name: "transfer",
                args: (s.sender.clone(), s.escrow.address.clone(), 400i128).into_val(&s.env),
                sub_invokes: &[],
            }],
        },
    }]);
}

/// Only the sender's signature (`mock_auths`, not `mock_all_auths`) locks its tokens.
#[test]
fn a_stranger_signature_cannot_lock_the_senders_tokens() {
    let s = setup();
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:auth-lock"), &T0, &0);
    let stranger = Address::generate(&s.env);
    sign_lock(&s, &stranger, &stranger, &ev);
    let r = s.escrow.try_lock(&s.sender, &stranger, &s.usdc.address, &400, &s.oracle.address, &ev, &600);
    assert!(r.is_err());
    assert_eq!(s.usdc.balance(&s.sender), 1_000);
    sign_lock(&s, &s.sender, &stranger, &ev);
    let r = s.escrow.try_lock(&s.sender, &stranger, &s.usdc.address, &400, &s.oracle.address, &ev, &600);
    assert_eq!(r, Ok(Ok(0)));
    assert_eq!(s.usdc.balance(&s.sender), 600);
}

#[test]
fn release_needs_no_signature() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 540);
    s.env.mock_auths(&[]);
    assert_eq!(s.escrow.release(&id), s.courier);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn a_lock_needs_a_positive_amount() {
    let s = setup();
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:zero"), &T0, &0);
    s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &0, &s.oracle.address, &ev, &600);
}

#[test]
fn deals_get_their_own_ids_and_record_the_release() {
    let s = setup();
    let (a, _) = deal(&s, 600);
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:second"), &T0, &0);
    let b = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &100, &s.oracle.address, &ev, &60);
    assert_eq!((a, b), (0, 1));
    assert!(!s.escrow.deal(&b).released);
    decide(&s, &ev, 61);
    assert_eq!(s.escrow.release(&b), s.sender);
    assert!(s.escrow.deal(&b).released);
    assert!(!s.escrow.deal(&a).released);
}
