#![cfg(test)]
use super::{Escrow, EscrowClient};
use soroban_sdk::{testutils::Address as _, token, Address, Env};

fn setup() -> (Env, EscrowClient<'static>, token::StellarAssetClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let usdc = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let id = env.register(Escrow, (admin.clone(), usdc.address()));
    let client = EscrowClient::new(&env, &id);
    let mint = token::StellarAssetClient::new(&env, &usdc.address());
    (env, client, mint, admin)
}

#[test]
fn holds_and_pays_out() {
    let (env, escrow, mint, _admin) = setup();
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    mint.mint(&alice, &10_000_000);

    escrow.deposit(&alice, &7_000_000);
    assert_eq!(escrow.balance(), 7_000_000);

    escrow.pay(&bob, &2_500_000);
    let usdc = token::Client::new(&env, &mint.address);
    assert_eq!(usdc.balance(&bob), 2_500_000);
    assert_eq!(escrow.balance(), 4_500_000);
}

#[test]
#[should_panic]
fn cannot_pay_more_than_held() {
    let (env, escrow, mint, _admin) = setup();
    let alice = Address::generate(&env);
    mint.mint(&alice, &1_000_000);
    escrow.deposit(&alice, &1_000_000);
    escrow.pay(&alice, &1_000_001);
}

#[test]
#[should_panic(expected = "amount must be positive")]
fn rejects_zero_deposit() {
    let (env, escrow, _mint, _admin) = setup();
    escrow.deposit(&Address::generate(&env), &0);
}

#[test]
fn only_admin_can_pay() {
    let (env, escrow, mint, admin) = setup();
    let alice = Address::generate(&env);
    mint.mint(&alice, &1_000_000);
    escrow.deposit(&alice, &1_000_000);
    escrow.pay(&alice, &1);
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, admin);
}

/// Signs exactly one call to `f` on the escrow, by `who` (not `mock_all_auths`).
fn signed_by(env: &Env, escrow: &EscrowClient, who: &Address, f: &str, args: soroban_sdk::Vec<soroban_sdk::Val>) {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    env.mock_auths(&[MockAuth {
        address: who,
        invoke: &MockAuthInvoke { contract: &escrow.address, fn_name: f, args, sub_invokes: &[] },
    }]);
}

#[test]
fn a_stranger_signature_cannot_pay_out() {
    use soroban_sdk::IntoVal;
    let (env, escrow, mint, admin) = setup();
    let alice = Address::generate(&env);
    let stranger = Address::generate(&env);
    mint.mint(&alice, &100);
    escrow.deposit(&alice, &100);
    signed_by(&env, &escrow, &stranger, "pay", (stranger.clone(), 100i128).into_val(&env));
    // The host refuses the signature; with the right one the same call goes through.
    assert!(escrow.try_pay(&stranger, &100).is_err());
    assert_eq!(escrow.balance(), 100);
    signed_by(&env, &escrow, &admin, "pay", (stranger.clone(), 100i128).into_val(&env));
    assert_eq!(escrow.try_pay(&stranger, &100), Ok(Ok(())));
    assert_eq!(escrow.balance(), 0);
}

#[test]
fn a_stranger_signature_cannot_deposit_someone_elses_tokens() {
    use soroban_sdk::IntoVal;
    let (env, escrow, mint, _admin) = setup();
    let alice = Address::generate(&env);
    let stranger = Address::generate(&env);
    mint.mint(&alice, &100);
    signed_by(&env, &escrow, &stranger, "deposit", (alice.clone(), 100i128).into_val(&env));
    assert!(escrow.try_deposit(&alice, &100).is_err());
    assert_eq!(escrow.balance(), 0);
    assert_eq!(token::Client::new(&env, &mint.address).balance(&alice), 100);
}
