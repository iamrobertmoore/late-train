#![no_std]
//! Day-one check that a contract can hold testnet USDC and pay it out.
//! Anyone can deposit; only the admin set at construction can pay out.
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

#[contracttype]
enum Key {
    Admin,
    Token,
}

#[contract]
pub struct Escrow;

#[contractimpl]
impl Escrow {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Moves `amount` of the token from `from` into this contract.
    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        assert!(amount > 0, "amount must be positive");
        Self::token(&env).transfer(&from, &env.current_contract_address(), &amount);
    }

    /// Pays `amount` from this contract to `to`. Admin only.
    pub fn pay(env: Env, to: Address, amount: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        assert!(amount > 0, "amount must be positive");
        Self::token(&env).transfer(&env.current_contract_address(), &to, &amount);
    }

    pub fn balance(env: Env) -> i128 {
        Self::token(&env).balance(&env.current_contract_address())
    }

    fn token(env: &Env) -> token::Client<'_> {
        let addr: Address = env.storage().instance().get(&Key::Token).unwrap();
        token::Client::new(env, &addr)
    }
}

mod test;
