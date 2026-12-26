# Late Train

![A deposit's page on 26 Dec 2026. The 06:59 into East Croydon from Gatwick Airport has arrived six minutes late, past the five minute limit. The page changes to Refunded the payer, and the test account's balance goes from $1.40 to $1.50](docs/img/deposit-comes-back.gif)

*Recorded live on testnet, 26 Dec 2026: the train was six minutes late, so the $0.10 deposit went back to the payer. Nobody pressed the button ([refund tx](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f)).*

**A deposit that comes back if your train is late.** You book a table, a tour or a room at the other end of a train ride, and lock a deposit in testnet USDC. If the train gets in within the agreed minutes, whoever holds the booking gets it, to take off your bill when you turn up. If it is late or cancelled, it comes back to you, and nobody has to agree that it should. A contract on Stellar decides, by asking an oracle that needs two reporters to match on the arrival time.

[Check every claim](#check-every-claim) · [Pay on arrival](#pay-on-arrival) · [The oracle](#the-oracle) · [The market](#the-market-and-its-pool) · [For agents](#for-agents) · [Run it](#how-to-run)

On 26 Dec I locked 0.1 USDC on the 06:59 into East Croydon from Gatwick Airport, to be kept if the train was no more than 5 minutes late ([locked](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b)). National Rail's system had it in at 07:05:49 and Network Rail's at 07:05, so the oracle [decided](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad) it was six minutes late. At 07:06:40, 51 seconds after the later of those two times, the deposit was back with the payer ([refunded](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f)). My keeper sent it, and nobody pressed anything.

A train that's on time goes the other way. The 00:03 into Stratford on Christmas morning got in a little early, and 0.2 USDC went to the recipient 89 seconds after it stopped ([paid](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1)). I was on both ends of these: the bookings were made up, the trains weren't.

By 00:04 UTC on 25 Dec the oracle had settled 1,687 real UK trains on testnet, 225 late and 1,462 on time. Nearly all of them had no money on them, because the keeper lists trains whether or not anyone backs them: 22 had a stake, one more with a stake was refunded without an answer, and there had been 8 deposits. All of it is testnet USDC, and as far as I know every stake and deposit was mine. What the count shows is the oracle working through three days of live data. Two separate rail systems decided 1,221 of those trains. Another 447 were one system read twice ([why](#the-oracle)). A further 67 ended in refunds: 5 cancelled, and 62 that never got two reads that agreed. The [record](https://late-train-uk.vercel.app/#/record) has the count now, and a button that recounts it from the contracts in your browser.

**Try to cheat it:** [try a lie, an old read or a read from a stranger on the oracle](https://late-train-uk.vercel.app/#/fool). Testnet runs the live oracle's own code on a made-up train, as a simulation, and answers in under a second. No wallet needed. Two of the attacks work, and the page says why.

> Testnet demonstration. Not a regulated product or a financial service.

## Check every claim

`pnpm judge` runs all of this in one go, with no keys and no rail licence, in about 2 minutes on a fresh clone: it looks up every transaction below on Horizon, reads the current record from the contracts, and runs every test.

| Claim | Evidence | How to check |
|---|---|---|
| A late train sends the deposit back with nobody pressing anything | The 06:59 into East Croydon from Gatwick Airport, 26 Dec, six minutes late by two rail systems: [locked](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b), [decided](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad), [refunded](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f) | The three links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/11) |
| A train in on time pays the venue the same way | The 00:03 into Stratford from Shenfield, 25 Dec: [locked](https://stellar.expert/explorer/testnet/tx/d9148f2f3402794c833ac5050413445953e39c49f1177d576dce8a4151b3b98a), [decided](https://stellar.expert/explorer/testnet/tx/7985b127564955bf6f6f3316b8e3f6e2f78bcf2fad8e5c62cef6fe620eb6fe74), [paid](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1) | The three links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/7) |
| A deposit can be left hours before the train | 0.2 USDC [locked](https://stellar.expert/explorer/testnet/tx/5b7caa0f1fba661efc5606c3a91615a3ed1cca8f5b9e29537f94f27fa5364472) at 07:08 on 26 Dec on the 13:07 to Gatwick Airport from London Victoria | The link, or [the deal's page](https://late-train-uk.vercel.app/#/pay/14) |
| 1,687 real trains settled by 00:04 on 25 Dec | [`record.csv`](web/public/record.csv): every train with its settlement transaction, what was staked, and which feed reporter B read | "Recount them all" on [the record](https://late-train-uk.vercel.app/#/record), or `pnpm judge`, section 2 |
| A deal with no answer refunds the payer | 21:40 to Clapham Junction, cancelled, 24 Dec: [locked](https://stellar.expert/explorer/testnet/tx/5db645fba80a061acbba9dbcc4ebdd22468ef43f790f9a68a5db945e8e48eba6), then [refunded](https://stellar.expert/explorer/testnet/tx/028c8085c24ee0613b16ddfeba834fc43613f143e4f9f9f435c4f8baa424cb1a) once its refund time passed. A test with a short refund time; the site sets six hours | The links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/6) |
| One lying reporter can't make up a late train | [Try it](https://late-train-uk.vercel.app/#/fool): your numbers against the oracle's code. It can move a read by up to a minute, or block an answer, and the page shows both | Pick an attack, or type your own |
| Bad reads are refused and logged on chain | [disagree](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd), [stale](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e), [from the future](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) | The links |
| Passkey sign-in, no XLM, fee paid by a sponsor | [a passkey account backs a real train](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) | The transaction's source is the sponsor |
| The deployed contracts are this code | All eight match | `scripts/verify-deployed.sh` (Rust and stellar-cli) |
| The contracts are tested hard | 121 contract tests, including random play. Mutation testing makes small faults in the code and checks that a test fails: 415 of 415 caught | `cargo test`; AGENTS.md, Quality |

More transactions are in the [evidence table](#on-chain-evidence-testnet) at the end.

## Pay on arrival

Britain's trains are often a few minutes late: in July to September 2026, 81.7% of station stops were reached within three minutes of the timetable, the lowest for that quarter since the series began in 2014 ([ORR, 10 Dec 2026](https://dataportal.orr.gov.uk/statistics/performance/passenger-rail-performance/)). Passengers can claim part of their fare back through Delay Repay; 3.8 million claims were closed between 1 April and 25 July 2026 ([ORR factsheet](https://dataportal.orr.gov.uk/statistics/passenger-experience/delay-compensation-claims/)). That refunds the ticket. It does nothing for what you booked at the other end.

A restaurant, a tour or a guest house holding a place for someone wants a deposit in case they don't turn up. The traveller doesn't want to lose it because a train was late. Pay on arrival is a deposit both can accept. If the train got in on time, whoever holds the booking gets the deposit, to take off the bill if the traveller turned up. The contract checks the train, not the person, so that last part is between the two of them. If it was late, the contract sends it back within a minute or two of the answer. A cancelled train often gets no answer, and then it comes back at the refund time, six hours after the train was due. There is no form and no argument about whose fault it was. It does not keep the table: a late traveller gets the deposit back and may still have lost the place.

1. The venue opens [Ask for a deposit](https://late-train-uk.vercel.app/#/ask), types what it's for, how much and how late still counts, and sends the link.
2. The traveller opens it, picks their train and locks the deposit with one passkey prompt. The site pays the fee.
3. They send back the deal's page. The venue can check the train, the amount and the terms on it.
4. The train gets in, the oracle decides, and the money goes one way or the other.

The link carries what the venue typed in the part of the address after the `#`, so no server sees it.

The limit counts as in time. On a 5 minute deposit, a train exactly 5 minutes late pays the venue, though the market calls the same train late. That happened on 26 Dec: the 06:42 into Clapham Junction was read as 5 min and 5 min 19 s late, and the lower read counts, so its market [settled late](https://stellar.expert/explorer/testnet/tx/2038dad8dcc7e61f8827978a84048eeda0f2fc250a4e0fd22047414d38ed6576) and the deposit on it was [paid out](https://stellar.expert/explorer/testnet/tx/8d2cce4c0d8851a30c18964221e640fa9b6d239a9aab3361db4e16909b138ee1), as [its page](https://late-train-uk.vercel.app/#/pay/9) said it would be.

Every deal has a refund time, six hours after the train is due when it's made on the site. If the oracle has no answer by then, the money goes back. A week after that the contract stops asking the oracle at all and refunds, so even a broken oracle can't keep it. The escrow has no admin and no upgrade. The oracle it asks does have an admin, who picks the reporters, and today that is me.

`contracts/arrival-escrow` is about 120 lines of code and imports only the oracle's interface crate.

## What runs

- The guarded oracle: an `event-oracle` contract and an `event-oracle-interface` crate other contracts can build on (below), with `arrival-escrow` as the first consumer.
- The `market` contract: anyone can back a train late or on time, with a pool on the other side (below). It is the public, always-on test of the oracle: a new market every few minutes, settled from the feed. New routes start at a price from the operator's published punctuality (ORR Table 3133), and each route's own settled trains take over.
- The keeper (`packages/keeper`) with a two-source rail feed (`packages/rail-feed`): it lists real trains due in the next 10 to 40 minutes. It also lists a few due two to eight hours ahead, so a deposit can be left before setting off. Eight of those had been listed by 07:00 on 26 Dec, and the four that had arrived were all settled by both rail systems. Two reporters each read one source, and it settles markets and releases pay-on-arrival deals when the oracle decides.
- The attack page (`#/fool`): made-up reads run through the live oracle's own code and settings in one simulated call, by a small `rehearsal` contract that opens a made-up train, sends the reads and returns the answers. Nothing is stored, and it fails if sent for real.
- The site (`web/`): a departure board of open markets read live from testnet, a market page with the oracle's reads, a pool page, pay on arrival with deposit links, and the record (`#/record`): every train the oracle has settled, with its settle transaction. A daily job counts the settled markets from the contracts and the browser reads the rest; one button recounts everything in the browser. Sign in with a passkey (a sponsor pays the fees) or a throwaway test account. When no train is listed (at night, or on 25 Dec when none run), the board plays a replay of 77 minutes of the evening of 21 Dec (36 real trains at their route prices, real stakes and a pay-on-arrival deal paid), labelled as a replay, with no stake buttons.
- Agent access (`packages/mcp`, `packages/oracle-api`): an MCP server for the market, and an oracle read API paid per call over x402 (below).
- Tests and CI. Toolchain checks (`hello`, `escrow`) from the first hour are kept.

Live on testnet: **https://late-train-uk.vercel.app**. Sign in with a passkey, no wallet or funds needed: the site pays the fee and hands you 0.5 testnet USDC. If you have no booking to pay, "Fill in a practice booking" on [the deposit page](https://late-train-uk.vercel.app/#/pay) picks a train and a practice venue for you. This README says only what runs.

Any Soroban contract can import `event-oracle-interface` and act on an event once its reporters agree. On my oracle only I can open events, so that means the trains the keeper lists. For anything else, deploy your own copy and choose the reporters. On testnet no money of value moves. A version of the market with real money would need regulatory approval in the UK; pay on arrival is a payment condition between two parties who already have a deal.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. A read that is stale, from the future or from before the event is refused, and the refusal is recorded on chain. When reads disagree, all of them are cleared and the event stays open for the next round. An event can ask for a dispute window; until it passes, consumers see nothing.

Who reports today: two reporters, each with its own key, run by the keeper on one machine that I operate.

- **Reporter A** reads National Rail's staff departure board (Darwin) through the Rail Data Marketplace.
- **Reporter B** reads Network Rail's own train movements (TRUST), a live stream that doesn't pass through Darwin. If that stream is down, or has nothing 15 minutes after the scheduled time, B reads a public relay of Darwin instead. Then both reads come from one system, and agreeing only rules out a broken key, server or parser. `record.csv` has a `reporter_b` column, taken from the keeper's log, that says which it was for each train.

Of the 1,687 trains, B read TRUST for 1,221 and the relay for 447. TRUST joined on 22 Dec, and since the 23rd the relay has stood in on 10 of 1,113. The log has no entry for the other 19, all from the first two days. None of this is on chain: the contract sees two keys, not two feeds.

On 22 Dec I compared the two myself over about two hours at all 26 stations. TRUST had an answer for 851 of 855 arrivals. It was within the oracle's 60 seconds of Darwin on 824 of them, and gave the same late or on time result on 846. That was my own one-off measurement. The raw reads are not in this repository, so you can't reproduce it from here. What you can check from the chain is how close the two reporters were on every arrival the oracle has decided: `pnpm judge` compares them. When the two are more than 60 seconds apart the oracle refuses to decide, and stakes go back if they never agree.

What this doesn't fix yet: both systems start from Network Rail's trackside equipment, and I run both reporters. One bad reporter can block an answer, which sends the money back. It can also shave up to a minute off a delay, because reads may differ by 60 seconds and the lower one counts: 41 of the 1,687 trains were late by less than a minute over the line. Two bad reporters can say anything. The contract takes 2 to 8 reporters, and `set_reporters` lets other operators join without a redeploy.

**Build on it:** [the quickstart](contracts/event-oracle-interface/README.md) takes you from an empty folder to a tested contract that waits for a real train, in about ten minutes.

Other contracts depend only on `contracts/event-oracle-interface`. `contracts/arrival-escrow` is a worked example: a sender locks tokens for someone ("keep the deposit if the 14:04 arrives within 10 minutes") and `release` pays them or refunds the sender from the oracle's final outcome. It is about 120 lines of code and imports nothing from the oracle itself.

Both contracts are in the Stellar Registry on testnet, as published Wasm and as named deployed contracts, so another project can find them by name rather than by address. `stellar registry` is a plugin for the Stellar CLI ([stellar-registry-cli](https://crates.io/crates/stellar-registry-cli)), installed once with cargo:

```sh
cargo install --locked stellar-registry-cli
stellar registry fetch-contract-id unverified/late-train-event-oracle     # CC72VZUD...
stellar registry fetch-contract-id unverified/late-train-arrival-escrow   # CD2Z3UEK...
```

The published hashes are the deployed ones (`scripts/verify-deployed.sh` rebuilds them from this source).

The interface follows the shape of SEP-40 (`outcome(event) -> Option<EventData>`, `decimals()`). A train's arrival is not a price, so the 2026 price oracles do not fit. The interface keeps the same read-and-check-staleness style instead.

## The market and its pool

`contracts/market` lists a market on an oracle event: "will this train arrive 5 minutes or more after its scheduled time?" People back "late" or "on time" in USDC at a price fixed when they stake. The pool is the other side of every stake.

![The live board on 26 Dec 2026: the 07:42 into Clapham Junction from Gatwick Airport has arrived ten minutes late. Its row changes to Late: paid $0.44](docs/img/backed-late-pays.gif)

*Recorded live on testnet, 26 Dec 2026: $0.10 [backed late](https://stellar.expert/explorer/testnet/tx/545fdc3ae32f8e51db4c95c2d15e5a15618e92470fc010584b6941934a4369b0) 28 minutes before the train was due, and [paid $0.44](https://stellar.expert/explorer/testnet/tx/d8de8a25a6545b74610fdb6322df0de2160bd13c24fadb40d9d9bdd5aeaa1e73) when it got in ten minutes late.*

- **Price.** Each route has a punctuality record in the contract that updates whenever one of its markets settles. The price of "late" is `(late + 1) / (total + 2)` plus the pool's margin, between 2% and 98%. Records can be seeded from published history.
- **Exposure cap.** A stake that would let the pool lose more than `cap_bps` of its value on one market is refused.
- **Liquidity.** Providers deposit for shares and withdraw at the pool's value. Anything an open market could still owe stays in the pool.
- **Settlement.** `settle` reads the oracle through the interface crate only, and pays every winner in the same call. A cancelled train refunds every stake. A full market (50 positions) settles in one transaction; a test measures it against testnet's limits.
- **No locked stakes.** If an event never gets a final outcome (no arrival time is ever published, or a dispute is never settled), anyone can call `expire` 6 hours after the market closed, and every stake is refunded. The keeper does this on its own.
- **Upgradeable in place.** `upgrade` (admin only) replaces the code and keeps the address, the pool and every market.
- **Stakes close early when the forecast moves.** Prices are fixed at listing, but rail forecasts are public. The keeper lists no train already forecast 3 minutes late, and it calls `close` on a market whose train starts running late before it is due. Stakes already placed keep their price. The keeper checks about once a minute, so someone faster can still get in at the old price; the exposure cap bounds what that costs the pool. The Reading payout in the evidence table was made before this went live: the feed already had that train a few minutes late when I backed it.
- **One account can't hold up the rest.** A winner that can't receive USDC (a frozen account, or no trustline) doesn't stop a settlement. Its money is set aside and waits for `claim`.
- **Fair deposits.** Shares are priced on the pool's value including what open markets have reserved, so a deposit made just before a market settles can't take the earlier providers' profit.
- **Known limit: the last provider.** If the last liquidity provider withdraws everything while a market is open, whatever that market held back and didn't pay out goes to the next depositor. Winners are still paid in full. The random play test found this on 22 Dec, and `the_last_lp_out_leaves_what_open_markets_hold` pins it.

## For agents

`packages/mcp` is an MCP server (stdio). An agent can list markets, read one market with each reporter's read and the refusals logged on chain, read the pool, get the prices a route would list at, and back a market. `back` runs on testnet only, signs with a key the operator supplies, and caps a stake at 1 USDC.

`packages/oracle-api` answers "did this train run late?" from the oracle contract, for 0.01 testnet USDC a call, paid over x402. A bad request or an unknown event is never charged. Each package README shows how to run it.

## How to run

Needs Node 24, pnpm, and Rust with the `wasm32v1-none` target for the contracts. The site needs no environment variables to read the board.

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173. To sign in and back a train from your own clone, run `pnpm setup:local`. It makes a fee sponsor and a USDC drip account on testnet and writes them to `web/.env.local` (see `web/.env.example`). Passkey sign-in works straight away. The drip account starts with 0 USDC, so before you can back a train, send it some from [Circle's testnet faucet](https://faucet.circle.com): choose USDC on Stellar Testnet and paste the drip address the script prints.

Contract tests: `cargo test`. Everything else: `pnpm test`. Both, plus the chain checks: `pnpm judge`.

## On-chain evidence (testnet)

| What | ID |
|---|---|
| A late train: a passkey account locks 0.10 USDC on the 06:59 to East Croydon from Gatwick Airport, within 5 min | [`2696f43f...008b`](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b) |
| Reporter B (TRUST): 6 min late | [`2abb239e...f701`](https://stellar.expert/explorer/testnet/tx/2abb239e04d363d0c7f1eee79fa51b9f90443a999adcbd099b8df6c9e67ff701) |
| Reporter A (Darwin): 6 min 49 s late; oracle decided at 07:06:30 | [`c83c1ab4...40ad`](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad) |
| Keeper released it at 07:06:40: the payer is refunded | [`b0821f27...857f`](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f) |
| A deposit left nearly six hours ahead: 0.20 USDC on the 13:07 to Gatwick Airport, locked at 07:08 | [`5b7caa0f...4472`](https://stellar.expert/explorer/testnet/tx/5b7caa0f1fba661efc5606c3a91615a3ed1cca8f5b9e29537f94f27fa5364472) |
| A deposit from a request link: a passkey account locks 0.20 USDC on the 00:03 to Stratford from Shenfield, within 10 min | [`d9148f2f...b98a`](https://stellar.expert/explorer/testnet/tx/d9148f2f3402794c833ac5050413445953e39c49f1177d576dce8a4151b3b98a) |
| Reporter A (Darwin): arrived 00:02:25, 35 s early | [`f5363ab7...8078`](https://stellar.expert/explorer/testnet/tx/f5363ab75f6e53095923f1380490a4dbd0f798b4f448c61f1a12fdc9a6188078) |
| Reporter B (TRUST): 60 s early; oracle decided at 00:03:44 | [`7985b127...fe74`](https://stellar.expert/explorer/testnet/tx/7985b127564955bf6f6f3316b8e3f6e2f78bcf2fad8e5c62cef6fe620eb6fe74) |
| Keeper released it at 00:03:54, 89 s after arrival: the recipient is paid | [`0980f277...99f1`](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1) |
| Pay on arrival, two rail systems: a passkey account locks 0.20 USDC on the 21:01 to Gatwick Airport from Brighton, within 10 min | [`f2b0d1bb...65dc`](https://stellar.expert/explorer/testnet/tx/f2b0d1bbcc6bd7c73862756d4cbeb7aa1753e4c4ad3a1d1bace6ae7324e065dc) |
| Reporter B (TRUST): 60 s early | [`0f903a75...79ca`](https://stellar.expert/explorer/testnet/tx/0f903a757c74f83729e13d29e5fa5b9b7e5d25c957ff98230ed3fb89a6d579ca) |
| Reporter A (Darwin): arrived 21:00:55, 5 s early; oracle decided | [`feeb456a...e6de`](https://stellar.expert/explorer/testnet/tx/feeb456ab26a6c30750699ce7d86efaf9783f5be400f609fa57a63db7867e6de) |
| Released by anyone's button press, 102 s after arrival: the recipient is paid | [`6d017fdb...3e8d`](https://stellar.expert/explorer/testnet/tx/6d017fdb142a0d2c1bcdea48cf8ca4e5d8e3b27c53bdc4dbb6b0d63f52323e8d) |
| Clapham Junction from Gatwick Airport, 26 Dec, due 07:42: a passkey account backs it late with 0.10 USDC at 07:14 | [`545fdc3a...69b0`](https://stellar.expert/explorer/testnet/tx/545fdc3ae32f8e51db4c95c2d15e5a15618e92470fc010584b6941934a4369b0) |
| 10 min late by both systems: the stake is paid 0.44 in the settlement | [`d8de8a25...1e73`](https://stellar.expert/explorer/testnet/tx/d8de8a25a6545b74610fdb6322df0de2160bd13c24fadb40d9d9bdd5aeaa1e73) |
| Reading from London Paddington, 24 Dec, due 13:16: 8 min late by both systems; a 0.10 USDC stake paid 0.67 | [`2d2de527...339d`](https://stellar.expert/explorer/testnet/tx/2d2de527bfe168cae7d751b494668d204cf0c2d015de87fb014a31e2a8ea339d) |
| Pay on arrival: a passkey account locks 0.20 USDC on the 17:41 to Watford Junction, within 10 min | [`fea13e9a...c919`](https://stellar.expert/explorer/testnet/tx/fea13e9a517e9d810ea25da99859488a460c62a7559029fa3c4db4d9e72dc919) |
| It arrived 49 s late: the recipient is paid | [`c3bb3eeb...1ed9`](https://stellar.expert/explorer/testnet/tx/c3bb3eeb6b197242c8ee2edc2a294d5736e5c9040f3ed1e875e6a8c3da031ed9) |
| Pay on arrival on the 17:20 to Clapham Junction, within 10 min | [`520c44ed...c210`](https://stellar.expert/explorer/testnet/tx/520c44ed07b64d95d6ede3cae1c28ef7a97342dba9ac81a3e66e02100ec8c210) |
| It arrived 12 min 44 s late: the payer is refunded | [`d20a971e...d655`](https://stellar.expert/explorer/testnet/tx/d20a971e8e728e3154b6194f3b7ae9b76b49dc9dc93e33777cc4fa034a35d655) |
| Pay on arrival: 0.1 USDC locked on the 17:54 Manchester Piccadilly from Holyhead, within 10 min | [`2d181571...4a57`](https://stellar.expert/explorer/testnet/tx/2d1815715dff4cd574729abbd91837b6c2123ecf87c320c1d1201f1298974a57) |
| Arrived 18:02:22, 8 min 22 s late by both sources; oracle decided at 18:02:47 | [`738ec152...7d42`](https://stellar.expert/explorer/testnet/tx/738ec15253689b40f083e0757417fff35baa7740960618736fdd37e7595c7d42) |
| Keeper released the deal at 18:02:57, 35 s after arrival: recipient paid | [`ec78670d...6a94`](https://stellar.expert/explorer/testnet/tx/ec78670d940fff1d9212ec90a6e6e154a3c14b1c5d74892ec48a6a7da0176a94) |
| Real train, 16:10 Wolverhampton from Birmingham New Street: listed | [`002f1ef9...a861`](https://stellar.expert/explorer/testnet/tx/002f1ef9747539524299007d73ae14848456f4dc0b8d1b057cee8bfaa19da861) |
| Reporter A (Rail Data Marketplace): arrived 16:18:55, 535 s late | [`15ddb7d9...a6e5`](https://stellar.expert/explorer/testnet/tx/15ddb7d9819835f7b8b668a33928f3ba8f285791b6da3a235e52f116cfaea6e5) |
| Reporter B (public relay): the same 535 s; oracle decided | [`46e097f4...72dc`](https://stellar.expert/explorer/testnet/tx/46e097f4fcef3486f5e9a3462950d9c09454de859af6fb8ad0800bc5267172dc) |
| Settled late | [`51cfdebc...b185`](https://stellar.expert/explorer/testnet/tx/51cfdebcefc8fe351df0d40cd8f0fc4f3708c9721174c2c3471c03af43a0b185) |
| Decided by two separate systems, 22 Dec: Darwin and Network Rail's TRUST both put the 11:10 at Wolverhampton 300 s late | [`87294863...4cec`](https://stellar.expert/explorer/testnet/tx/872948631ab8530f327959c8a2c5e2b85b6c1320db3a66ed7ef553f2ea2d4cec) |
| Real train, 16:15 Preston from Glasgow Central: 0.1 USDC backed on time | [`2175ca02...e861`](https://stellar.expert/explorer/testnet/tx/2175ca0259ad462d3f7e44347547031bb8f02b77120dcd28ab1e3c10cea4e861) |
| Arrived 92 s early by both sources; settled on time and paid 0.19 USDC in the same call | [`7e8114ad...b899`](https://stellar.expert/explorer/testnet/tx/7e8114adce7bac02f509f60572b66b0b570084e0f00fa37e7042c73f5656b899) |
| Passkey account backs a real train (0.20 USDC, fee paid by the sponsor) | [`64219171...0700`](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) |
| `event-oracle` (two reporters, 180 s freshness, 60 s tolerance) | `CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV` |
| Oracle: reads disagree, refused | [`45463254...a4fd`](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd) |
| Oracle: reads agree, decided | [`bb18a1d1...fe5d`](https://stellar.expert/explorer/testnet/tx/bb18a1d115b3fc3be0f934618158854d9b105c2504ad82ee51359869b0bcfe5d) |
| Oracle: stale read, refused | [`8e6db15d...aa1e`](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e) |
| Oracle: read from the future, refused | [`7a627605...98b3`](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) |
| Testnet USDC (Circle) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `market` v2 (pool: 5% margin, 10% cap per market; adds `expire` and `upgrade`) | `CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF` |
| `market` v1 (day one: the Wolverhampton, Preston and first passkey rows; liquidity moved to v2) | `CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3` |
| Pool: LP deposits 10 USDC | [`6d0e44a1...e95b`](https://stellar.expert/explorer/testnet/tx/6d0e44a106135adcb5a7ea43c0e20e37c44118d15adae922e70e1c114870e95b) |
| `arrival-escrow` (example oracle consumer; deal 6 onwards) | `CD2Z3UEKAYAHDBH2RQNTXWQOQRDSPB4NN52LU6ZMB76P5PYJ5DQPZWNJ` |
| `arrival-escrow` v1 (deals 0 to 5, all released; it had no refund time) | `CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC` |
| `rehearsal` (the attack page's test contract) | `CCX5VHMYC3KL7EXOHLUNUWDZUGRJ5VLTBT5VWXIAL7BQCSDKDHSUIO6R` |
| v2 pool seeded with 10 USDC | [`7026afd4...165b`](https://stellar.expert/explorer/testnet/tx/7026afd4e81878eec6600308a86180f0395cf0bf1a052534bd99d3d85b49165b) |
| Route seeded from ORR punctuality (East Midlands Railway, 21.9% 5+ min late): lists at $0.238 late | [`8164be3d...9029`](https://stellar.expert/explorer/testnet/tx/8164be3d7f8932c544b826bb5651c729273d075123689bfaca7bfae8530f9029) |
| Market v2 upgraded in place (`upgrade`): one market may risk at most half the pool, and a deposit into a pool worth nothing is refused | [`53105bc9...2e5f`](https://stellar.expert/explorer/testnet/tx/53105bc952d59c04f41ba34240c766bf44297ad32f27d78e8903ed807f122e5f) |
| Market v2 upgraded in place again, 24 Dec: `close`, `claim`, deposits priced on reserved value | [`60b5f875...4dee`](https://stellar.expert/explorer/testnet/tx/60b5f87585cd0f52e51650ac6ab96514a0a74d23665a1f43d1ae618fd3364dee) |
| Stellar Registry: oracle Wasm published as `unverified/late-train-event-oracle` 0.1.0 (hash 11522c48, the deployed one) | [`92d1964f...cab3`](https://stellar.expert/explorer/testnet/tx/92d1964f72b9d5585c7a42ac299efb416a099d7ec3a7e824449e4f99c475cab3) |
| Stellar Registry: the deployed oracle registered under that name | [`f2ebd175...f46e`](https://stellar.expert/explorer/testnet/tx/f2ebd1753df406785a2ee0792014cd00aa9f76f398dee4e919f87ad64401f46e) |
| Stellar Registry: arrival escrow v1 Wasm published as 0.1.0 (hash fca7d18a) | [`f34b5dc1...29b6`](https://stellar.expert/explorer/testnet/tx/f34b5dc1dbf1f25744bcf2663c2a5ad75f4a34ed8829384bae74363b438829b6) |
| Stellar Registry: arrival escrow 0.2.0 published (hash 3c3b297e, the deployed one) | [`83bca615...d1dd`](https://stellar.expert/explorer/testnet/tx/83bca615493d924120961cc68e6db366ce2f6dada5a9f5980c26c154e093d1dd) |
| Stellar Registry: the name moved to the new escrow | [`77d03512...f268`](https://stellar.expert/explorer/testnet/tx/77d0351212e75ae1c009a14db4dcc99a90976e00031630c1405a6e930193f268) |
| Stellar Registry: arrival escrow v1 registered by name | [`fbf94aa2...9406`](https://stellar.expert/explorer/testnet/tx/fbf94aa250f628d16b4ca4d5a8d9f9cd9a6aaece3e92a1c5f924359f8e4f9406) |
| x402: an agent pays 0.01 USDC for one oracle read | [`f6963461...9909`](https://stellar.expert/explorer/testnet/tx/f696346135d63542453e559c4c13e734b2017573383196d8de84a6622f209909) |

Toolchain and contract checks from the first hours, before any real train:

| What | ID |
|---|---|
| `hello` contract | `CDOO25M3NPBUHLYKXRFBYMJGCEV3PWETENSO42KLAXQDCQYKYQRF4PJX` |
| `escrow` contract (testnet USDC) | `CDCJ7BFE374FHZWBTQYFY3U7O7354EVG6CNYCT2SMVUTKC4FGPGZNEC3` |
| Escrow deposit, 5 USDC | [`60a27d1d...2884`](https://stellar.expert/explorer/testnet/tx/60a27d1d2f15c1211f65723a234ac4ee49b3f0872b59b646680b1d4b8b9d2884) |
| Escrow payout, 2 USDC | [`7f0f7865...7097`](https://stellar.expert/explorer/testnet/tx/7f0f786542d414adde75fce764c6836e78be388242a87109bcd9fece68417097) |
| Check market listed (not a real train) | [`3558d919...8429`](https://stellar.expert/explorer/testnet/tx/3558d919dc1bbd2fcd57bff6b9e602be6ae1b579e5b9c6138648543a3c2d8429) |
| Backed late: 1 USDC at 0.525, pays 1.9047619 | [`bf8dde37...2d96`](https://stellar.expert/explorer/testnet/tx/bf8dde375264991d11d5b74dbacff2f1efb8abc7cf5eb5feebe44f9001592d96) |
| Reporters agree (372 s and 365 s late) | [`7e85e161...4533`](https://stellar.expert/explorer/testnet/tx/7e85e161791243dd2ad8337a1335547f45c8782b1a708bc6f16991436eb94533) |
| Settled late, winner paid in the same call | [`16543492...740a`](https://stellar.expert/explorer/testnet/tx/16543492dda68e014f72b2a21ec3939e0180028b3488cb99a8e6e3c775dd740a) |
| Escrow: 0.1 USDC locked on a check event | [`69b82e6d...6beb0`](https://stellar.expert/explorer/testnet/tx/69b82e6d1314748215e9d265e724712610e2528ec373bd09ca4f28200cf6beb0) |
| Escrow: released to the recipient (240 s and 250 s, within 600 s) | [`3a778c07...99e2`](https://stellar.expert/explorer/testnet/tx/3a778c0789aee4cf7c7e99bdfc2da31b23d85bf639515c1898f1b4a0544099e2) |
| First `hello` invoke | [`f0f0effa...c364`](https://stellar.expert/explorer/testnet/tx/f0f0effa9fbec1c6a3759dd259ebb75c37f97fdc73566580885d9b6c1e26c364) |

## What was built during the hackathon

Everything in this repository, starting 21 Dec 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Contains public sector information licensed under the Open Government Licence v3.0. Unofficial demo, not endorsed by National Rail or Network Rail.
