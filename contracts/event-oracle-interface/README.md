# Build on the train oracle

This crate is all a Soroban contract needs to act on a real train's arrival. In about ten minutes you will have a contract that locks a payment, waits for a train, and pays or refunds when the oracle has an answer. Everything here is on Stellar testnet.

You need Rust with the `wasm32v1-none` target and the Stellar CLI. You don't need a clone of this repository, a rail data licence or a key from me.

```rust
fn outcome(env: Env, event: BytesN<32>) -> Option<EventData>; // EventData { value: i128, timestamp: u64 }
fn decimals(env: Env) -> u32;                                 // 0: values are whole seconds
```

`outcome` answers `None` until the result is final, so your contract never sees a value that could change. After that, `value` is how many seconds late the train arrived (negative if early), or `VOID` if it was cancelled or did not call at the station.

## 1. Cargo.toml

```sh
mkdir -p meet-train/src && cd meet-train
```

`Cargo.toml`:

```toml
[package]
name = "meet-train"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]
doctest = false

[dependencies]
soroban-sdk = "30"
event-oracle-interface = { git = "https://github.com/iamrobertmoore/late-train" }

[dev-dependencies]
soroban-sdk = { version = "30", features = ["testutils"] }

[profile.release]
opt-level = "z"
overflow-checks = true
panic = "abort"
codegen-units = 1
lto = true
strip = "symbols"
```

Keep `overflow-checks = true`. `stellar contract build` refuses to build without it, because arithmetic in a release build would otherwise wrap silently.

## 2. The contract

`src/lib.rs`:

```rust
#![no_std]
use event_oracle_interface::{EventOracleClient, VOID};
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, token, Address, BytesN, Env, Symbol};

#[contracttype]
#[derive(Clone)]
pub struct Deal {
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    pub oracle: Address,
    pub event: BytesN<32>,
    pub max_delay: i128, // pay `to` if the train is at most this many seconds late
    pub deadline: u64,   // with no answer by this time (unix seconds), refund `from`
}

const DEAL: Symbol = symbol_short!("deal");

#[contract]
pub struct MeetTrain;

#[contractimpl]
impl MeetTrain {
    /// Locks the payment. This example holds one deal at a time.
    pub fn lock(env: Env, deal: Deal) {
        deal.from.require_auth();
        assert!(!env.storage().instance().has(&DEAL), "a deal is already locked");
        assert!(deal.amount > 0 && deal.deadline > env.ledger().timestamp(), "bad amount or deadline");
        token::Client::new(&env, &deal.token).transfer(&deal.from, &env.current_contract_address(), &deal.amount);
        env.storage().instance().set(&DEAL, &deal);
    }

    /// Anyone can call this. Pays or refunds, and returns who got the money.
    pub fn settle(env: Env) -> Address {
        let d: Deal = env.storage().instance().get(&DEAL).expect("nothing locked");
        let to = match EventOracleClient::new(&env, &d.oracle).outcome(&d.event) {
            Some(o) if o.value != VOID && o.value <= d.max_delay => d.to,
            Some(_) => d.from, // too late, or the train did not run
            None if env.ledger().timestamp() >= d.deadline => d.from,
            None => panic!("no answer yet"),
        };
        env.storage().instance().remove(&DEAL);
        token::Client::new(&env, &d.token).transfer(&env.current_contract_address(), &to, &d.amount);
        to
    }
}

mod test;
```

## 3. A test with a mock oracle

The mock implements the same trait the real oracle does, so the test needs no network.

`src/test.rs`:

```rust
#![cfg(test)]
use super::*;
use event_oracle_interface::{event_id, EventData, EventOracle};
use soroban_sdk::{testutils::Address as _, testutils::Ledger, String};

#[contract]
struct MockOracle;

#[contractimpl]
impl EventOracle for MockOracle {
    fn outcome(env: Env, event: BytesN<32>) -> Option<EventData> {
        env.storage().persistent().get(&event)
    }
    fn decimals(_env: Env) -> u32 {
        0
    }
}

/// Locks 100 on a train allowed 10 minutes, then settles at time `now` with the oracle's answer, if any.
/// Returns what the payer and the recipient hold afterwards.
fn run(answer: Option<i128>, now: u64) -> (i128, i128) {
    let env = Env::default();
    env.mock_all_auths();
    let (from, to) = (Address::generate(&env), Address::generate(&env));
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    token::StellarAssetClient::new(&env, &sac.address()).mint(&from, &100);
    let oracle = env.register(MockOracle, ());
    let event = event_id(&env, &String::from_str(&env, "gb-rail:arr:202612218840589:KGX"));

    let app = MeetTrainClient::new(&env, &env.register(MeetTrain, ()));
    app.lock(&Deal {
        from: from.clone(),
        to: to.clone(),
        token: sac.address(),
        amount: 100,
        oracle: oracle.clone(),
        event: event.clone(),
        max_delay: 600,
        deadline: 10_000,
    });

    env.ledger().set_timestamp(now);
    if let Some(value) = answer {
        env.as_contract(&oracle, || env.storage().persistent().set(&event, &EventData { value, timestamp: now }));
    }
    app.settle();
    let balances = token::Client::new(&env, &sac.address());
    (balances.balance(&from), balances.balance(&to))
}

#[test]
fn in_time_pays() {
    assert_eq!(run(Some(600), 5_000), (0, 100));
}

#[test]
fn late_or_cancelled_refunds() {
    assert_eq!(run(Some(601), 5_000), (100, 0));
    assert_eq!(run(Some(VOID), 5_000), (100, 0));
}

#[test]
#[should_panic(expected = "no answer yet")]
fn no_answer_waits() {
    run(None, 9_999);
}

#[test]
fn no_answer_by_the_deadline_refunds() {
    assert_eq!(run(None, 10_000), (100, 0));
}
```

```sh
cargo test
```

## 4. Find a live train

An event is named by a subject string, `gb-rail:arr:<rid>:<crs>`: the train's Darwin RID and the station's three-letter code in capitals. Its id is the SHA-256 of that string, so anyone can work it out:

```sh
printf %s "gb-rail:arr:202612218840589:KGX" | shasum -a 256
```

In a contract, `event_id(&env, &subject)` does the same.

The easy way to get an id is to take one the keeper has already opened. Every train on [the board](https://late-train-uk.vercel.app) is a market whose `event` field is the oracle's event id. This looks at the newest ten and prints those not settled yet (it uses `jq`, signs nothing and needs no account of yours):

```sh
MARKET=CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF
READER=GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW # any funded testnet account
read_market() { stellar contract invoke --network testnet --source-account $READER --send=no --id $MARKET -- "$@"; }
count=$(read_market market_count)
for i in 1 2 3 4 5 6 7 8 9 10; do read_market market --market $((count - i)); done |
  jq -r 'select(.status == "Open") | "\(.event)  \(.label)  due \(.closes_at + 120 | todate)"'
```

If it prints nothing, no train is listed. That is normal late at night, and on 25 December, when no trains run. To try everything below without waiting, use a train that is already in. This one reached Reading 8 minutes late on 24 December 2026, inside the 10 minutes the deal allows, so `settle` pays `friend` straight away:

```sh
EVENT=9fedbd87600f80d759bf4373f8c7ae5ea74f416a522eb3866575c58b6239db64
```

An AI agent can get the same list from the MCP server in [`packages/mcp`](../../packages/mcp): call `list_markets` with `open_only`, and read `event_id`.

To see what the oracle says about one, put its id in `EVENT`:

```sh
EVENT=${EVENT:-paste an id from the list above}
ORACLE=CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV
stellar contract invoke --network testnet --source-account $READER --send=no --id $ORACLE -- outcome --event $EVENT
```

It prints `null` until both reporters agree on the arrival.

## 5. Build, deploy and call

This locks 1 testnet XLM, which `--fund` gives your new account, so you need no USDC.

```sh
stellar keys generate me --network testnet --fund
stellar keys generate friend --network testnet --fund

stellar contract build
stellar contract deploy --network testnet --source me --alias meet-train \
  --wasm target/wasm32v1-none/release/meet_train.wasm

XLM=$(stellar contract id asset --asset native --network testnet)
stellar contract invoke --network testnet --source me --id meet-train -- lock --deal '{
  "from": "'$(stellar keys address me)'",
  "to": "'$(stellar keys address friend)'",
  "token": "'$XLM'",
  "amount": "10000000",
  "oracle": "'$ORACLE'",
  "event": "'$EVENT'",
  "max_delay": "600",
  "deadline": '$(($(date +%s) + 8 * 3600))'
}'
```

Once the train is in:

```sh
stellar contract invoke --network testnet --source me --id meet-train -- settle
```

It prints the address that was paid. Before the oracle has an answer the call fails and nothing moves. I ran these steps on 24 December 2026 with two new accounts and the Reading train: the contract is [`CABJWLZD...RVMY`](https://stellar.expert/explorer/testnet/contract/CABJWLZDZCNVOIXQELI73UOIPGADRNHN4YCDIPUQ7SYZBZ255HFKRVMY).

## Two limits to design for

- **Sometimes there is never an answer.** At 22:46 UTC on 24 December 2026, 62 of the 1,739 trains listed on the current market contract had ended with no answer (`pnpm judge` prints today's count as "expired"). It happens when a source never gives an arrival time, or the two reads never come within 60 seconds of each other. `outcome` then stays `None` for good. An id the oracle has never seen also reads `None`, so a typo looks the same as a slow train. Give every deal a deadline after which it refunds, as `settle` does here. The keeper stops reading a train six hours after it was due, so eight hours from the time you lock covers any train on the board.
- **Only the oracle's admin can open events.** Today that is me. You can use any train the keeper lists, but you can't ask this oracle for another one. For your own trains, or any other event that two sources can report, deploy your own oracle from [`contracts/event-oracle`](../event-oracle). You choose the admin, the reporters (2 to 8), how old a read may be and how far apart two reads may be. The contract above works with it unchanged, because the oracle's address is part of the deal.

[`contracts/arrival-escrow`](../arrival-escrow) is a larger example that holds many deals at once. It also refunds when the oracle itself is broken: this small one trusts the oracle to answer, so use it only with one you have checked. The site's pay on arrival page uses it.
