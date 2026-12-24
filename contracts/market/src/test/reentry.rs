//! A stranger must not be able to push winners onto the debt path. A contract account can run
//! code while the token is checking its signature, and there every payment would be refused
//! as re-entry.
use super::*;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    xdr, IntoVal, TryFromVal, Val,
};

/// An account whose signature check settles, or expires, a market.
#[contract]
struct Meddler;

#[contractimpl]
impl Meddler {
    pub fn __constructor(env: Env, pool: Address, market: u64, expire: bool) {
        env.storage().instance().set(&0u32, &(pool, market, expire));
    }
}

#[contractimpl]
impl CustomAccountInterface for Meddler {
    type Signature = Val;
    type Error = Error;
    fn __check_auth(env: Env, _payload: Hash<32>, _signature: Val, _contexts: Vec<Context>) -> Result<(), Error> {
        let (pool, market, expire): (Address, u64, bool) = env.storage().instance().get(&0u32).unwrap();
        let pool = MarketPoolClient::new(&env, &pool);
        if expire {
            pool.expire(&market);
        } else {
            pool.settle(&market);
        }
        Ok(())
    }
}

/// The meddler signs a transfer of nothing to itself: a real authorization entry, not a mock.
fn transfer_nothing(s: &S, meddler: &Address) -> bool {
    let sc = |a: &Address| xdr::ScAddress::from(a);
    let args: Vec<Val> = (meddler.clone(), meddler.clone(), 0i128).into_val(&s.env);
    let args: std::vec::Vec<xdr::ScVal> = args.iter().map(|v| xdr::ScVal::try_from_val(&s.env, &v).unwrap()).collect();
    s.env.set_auths(&[xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
            address: sc(meddler),
            nonce: 1,
            signature_expiration_ledger: s.env.ledger().sequence() + 100,
            signature: xdr::ScVal::Void,
        }),
        root_invocation: xdr::SorobanAuthorizedInvocation {
            function: xdr::SorobanAuthorizedFunction::ContractFn(xdr::InvokeContractArgs {
                contract_address: sc(&s.usdc.address),
                function_name: "transfer".try_into().unwrap(),
                args: args.try_into().unwrap(),
            }),
            sub_invocations: Default::default(),
        },
    }]);
    s.usdc.try_transfer(meddler, meddler, &0).is_ok()
}

fn meddle(expire: bool) {
    let s = setup();
    s.pool.deposit(&s.lp, &(1_000 * USDC));
    let (m, ev) = listed(&s, "t1");
    let winners: std::vec::Vec<Address> = (0..3).map(|_| user(&s, 10)).collect();
    for w in &winners {
        s.pool.back(w, &m, &Side::Late, &(2 * USDC));
    }
    if expire {
        at(&s, T0 + 600 + EXPIRE_AFTER);
    } else {
        at(&s, T0 + 900);
        decide(&s, &ev, 372);
    }
    let meddler = s.env.register(Meddler, (s.pool.address.clone(), m, expire));
    assert!(!transfer_nothing(&s, &meddler), "the meddling transfer went through");
    assert_eq!(s.pool.market(&m).status, MarketStatus::Open);

    // Anyone can still settle it properly, and everyone is paid there and then.
    s.env.set_auths(&[]);
    if expire {
        s.pool.expire(&m);
    } else {
        s.pool.settle(&m);
    }
    for w in &winners {
        assert_eq!(s.pool.owed(w), 0);
        assert!(s.usdc.balance(w) >= 10 * USDC);
    }
}

#[test]
fn a_meddler_cannot_turn_a_settlement_into_debts() {
    meddle(false);
}

#[test]
fn a_meddler_cannot_turn_refunds_into_debts() {
    meddle(true);
}
