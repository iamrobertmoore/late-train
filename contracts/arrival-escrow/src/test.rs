#![cfg(test)]
use super::*;
use event_oracle::{Config, EventOracle, EventOracleClient as Oracle};
use soroban_sdk::{testutils::Address as _, testutils::Ledger, vec, Address, Env, String};

const T0: u64 = 1_766_300_000;
const REFUND_AT: u64 = T0 + 6 * 60 * 60;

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
    // As with Circle's USDC, the issuer can freeze an account.
    sac.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    let sender = Address::generate(&env);
    token::StellarAssetClient::new(&env, &sac.address()).mint(&sender, &1_000);
    S {
        escrow: ArrivalEscrowClient::new(&env, &env.register(ArrivalEscrow, (0u64,))),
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
    let id =
        s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &400, &s.oracle.address, &ev, &max_delay, &REFUND_AT);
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
        REFUND_AT,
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
    let r = s.escrow.try_lock(&s.sender, &stranger, &s.usdc.address, &400, &s.oracle.address, &ev, &600, &REFUND_AT);
    assert!(r.is_err());
    assert_eq!(s.usdc.balance(&s.sender), 1_000);
    sign_lock(&s, &s.sender, &stranger, &ev);
    let r = s.escrow.try_lock(&s.sender, &stranger, &s.usdc.address, &400, &s.oracle.address, &ev, &600, &REFUND_AT);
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
    s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &0, &s.oracle.address, &ev, &600, &REFUND_AT);
}

#[test]
fn deals_get_their_own_ids_and_record_the_release() {
    let s = setup();
    let (a, _) = deal(&s, 600);
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:second"), &T0, &0);
    let b = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &100, &s.oracle.address, &ev, &60, &REFUND_AT);
    assert_eq!((a, b), (0, 1));
    assert!(!s.escrow.deal(&b).released);
    decide(&s, &ev, 61);
    assert_eq!(s.escrow.release(&b), s.sender);
    assert!(s.escrow.deal(&b).released);
    assert!(!s.escrow.deal(&a).released);
}

fn freeze(s: &S, who: &Address, frozen: bool) {
    token::StellarAssetClient::new(&s.env, &s.usdc.address).set_authorized(who, &!frozen);
}

/// The two feeds stay apart for good, as they did for about 4% of the trains listed so far.
#[test]
fn a_deal_the_oracle_never_decides_refunds_the_sender_at_its_deadline() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    s.oracle.report(&s.a, &ev, &0, &T0);
    s.oracle.report(&s.b, &ev, &70, &T0);
    s.env.ledger().set_timestamp(REFUND_AT - 1);
    assert_eq!(s.escrow.try_release(&id), Err(Ok(Error::NotFinal.into())));
    assert!(!s.escrow.deal(&id).released);
    s.env.ledger().set_timestamp(REFUND_AT);
    s.env.mock_auths(&[]);
    assert_eq!(s.escrow.release(&id), s.sender);
    assert_eq!((s.usdc.balance(&s.sender), s.usdc.balance(&s.escrow.address)), (1_000, 0));
    assert_eq!(s.escrow.try_release(&id), Err(Ok(Error::Released.into())));
}

#[test]
fn a_deal_on_an_event_that_does_not_exist_is_refunded_at_its_deadline() {
    let s = setup();
    let nowhere = BytesN::from_array(&s.env, &[9; 32]);
    let id = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &1, &s.oracle.address, &nowhere, &0, &REFUND_AT);
    assert_eq!(s.escrow.try_release(&id), Err(Ok(Error::NotFinal.into())));
    s.env.ledger().set_timestamp(REFUND_AT);
    assert_eq!(s.escrow.release(&id), s.sender);
}

/// An oracle whose answer cannot even be read.
#[contract]
struct BadOracle;
#[contractimpl]
impl BadOracle {
    pub fn outcome(env: Env, _event: BytesN<32>) -> soroban_sdk::Map<u32, u32> {
        soroban_sdk::map![&env, (1, 1)]
    }
}

/// The sender picks the oracle, so it can be anything. None of these may keep the money.
#[test]
fn a_broken_oracle_refunds_the_sender_after_the_grace_period() {
    let s = setup();
    let event = BytesN::from_array(&s.env, &[9; 32]);
    let account = Address::from_str(&s.env, "GABCR2J27XZRA7BBBSFIFKFWA56XBFL5BXTWHIGDFY3V4WM7WIWOK3A2");
    let oracles = [s.usdc.address.clone(), Address::generate(&s.env), account, s.env.register(BadOracle, ())];
    for (i, oracle) in oracles.iter().enumerate() {
        s.env.ledger().set_timestamp(T0);
        let id = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &5, oracle, &event, &0, &REFUND_AT);
        for early in [T0, REFUND_AT, REFUND_AT + GRACE - 1] {
            s.env.ledger().set_timestamp(early);
            assert!(s.escrow.try_release(&id).is_err(), "oracle {i} at {early}");
        }
        s.env.ledger().set_timestamp(REFUND_AT + GRACE);
        assert_eq!(s.escrow.release(&id), s.sender, "oracle {i}");
    }
    assert_eq!(s.usdc.balance(&s.sender), 1_000);
    assert_eq!(GRACE, 604_800); // 7 days in seconds
}

#[test]
fn an_unreleased_deal_goes_back_to_the_sender_after_the_grace_period() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 0);
    s.env.ledger().set_timestamp(REFUND_AT + GRACE);
    assert_eq!(s.escrow.release(&id), s.sender);
}

#[test]
fn the_escrow_cannot_be_the_recipient() {
    let s = setup();
    let ev = BytesN::from_array(&s.env, &[9; 32]);
    let me = &s.escrow.address;
    let r = s.escrow.try_lock(&s.sender, me, &s.usdc.address, &1, &s.oracle.address, &ev, &0, &REFUND_AT);
    assert_eq!(r, Err(Ok(Error::BadRecipient.into())));
}

/// The deadline is for a missing answer. A final one still counts after it.
#[test]
fn a_decided_deal_pays_the_recipient_even_after_the_deadline() {
    let s = setup();
    let (id, ev) = deal(&s, 600);
    decide(&s, &ev, 600);
    s.env.ledger().set_timestamp(REFUND_AT + GRACE - 1);
    assert_eq!(s.escrow.release(&id), s.courier);
}

#[test]
fn a_recipient_that_cannot_be_paid_has_until_the_deadline() {
    let s = setup();
    let (first, ev) = deal(&s, 600);
    let second = s.escrow.lock(&s.sender, &s.courier, &s.usdc.address, &100, &s.oracle.address, &ev, &600, &REFUND_AT);
    decide(&s, &ev, 0);
    freeze(&s, &s.courier, true);
    assert_eq!(s.escrow.try_release(&first), Err(Ok(Error::Unpayable.into())));
    assert!(!s.escrow.deal(&first).released);
    // Fixed in time: paid.
    freeze(&s, &s.courier, false);
    assert_eq!(s.escrow.release(&first), s.courier);
    // Not fixed in time: refunded.
    freeze(&s, &s.courier, true);
    s.env.ledger().set_timestamp(REFUND_AT);
    assert_eq!(s.escrow.release(&second), s.sender);
    assert_eq!((s.usdc.balance(&s.courier), s.usdc.balance(&s.sender)), (400, 600));
}

#[test]
fn the_deadline_is_in_the_future_and_at_most_thirty_days_away() {
    let s = setup();
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:deadline"), &T0, &0);
    let lock = |at: u64| s.escrow.try_lock(&s.sender, &s.courier, &s.usdc.address, &1, &s.oracle.address, &ev, &0, &at);
    let bad = Err(Ok(Error::BadDeadline.into()));
    assert_eq!(MAX_WAIT, 2_592_000); // 30 days in seconds
    assert_eq!(lock(T0), bad);
    assert_eq!(lock(T0 + MAX_WAIT + 1), bad);
    assert_eq!(lock(T0 + 1), Ok(Ok(0)));
    assert_eq!(lock(T0 + MAX_WAIT), Ok(Ok(1)));
    assert_eq!(s.usdc.balance(&s.sender), 998);
}

#[test]
fn ids_carry_on_from_an_earlier_deployment() {
    let s = setup();
    let next = ArrivalEscrowClient::new(&s.env, &s.env.register(ArrivalEscrow, (6u64,)));
    let ev = s.oracle.open(&String::from_str(&s.env, "gb-rail:carry-on"), &T0, &0);
    let id = next.lock(&s.sender, &s.courier, &s.usdc.address, &1, &s.oracle.address, &ev, &0, &REFUND_AT);
    assert_eq!(id, 6);
    assert_eq!(next.try_deal(&5), Err(Ok(Error::Unknown.into())));
}

/// Storage outlives the longest deal: 30 days of waiting, with a week to spare.
#[test]
fn a_deal_is_stored_for_longer_than_it_can_wait() {
    use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
    let s = setup();
    let (id, _) = deal(&s, 600);
    let own = s.env.as_contract(&s.escrow.address, || s.env.storage().instance().get_ttl());
    assert!(own as u64 * 5 > MAX_WAIT + GRACE, "the contract itself: {own} ledgers");
    let ttl = s.env.as_contract(&s.escrow.address, || s.env.storage().persistent().get_ttl(&Key::Deal(id)));
    assert!(ttl as u64 * 5 > MAX_WAIT + GRACE, "{ttl} ledgers");
}
