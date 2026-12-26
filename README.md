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

`pnpm judge` needs no keys and no rail licence, and takes about 2 minutes on a fresh clone. It looks up every transaction cited here and in [docs/EVIDENCE.md](docs/EVIDENCE.md) on Horizon, reads the current record from the contracts, and runs the tests (without cargo it skips the contract tests and says so). Two checks take longer or need more tools, so they are separate commands: rebuilding the deployed contracts, and mutation testing.

| Claim | Evidence | How to check |
|---|---|---|
| A late train sends the deposit back with nobody pressing anything | The 06:59 into East Croydon from Gatwick Airport, 26 Dec, six minutes late by two rail systems: [locked](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b), [decided](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad), [refunded](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f) | The three links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/11) |
| A train in on time pays the venue the same way | The 00:03 into Stratford from Shenfield, 25 Dec: [locked](https://stellar.expert/explorer/testnet/tx/d9148f2f3402794c833ac5050413445953e39c49f1177d576dce8a4151b3b98a), [decided](https://stellar.expert/explorer/testnet/tx/7985b127564955bf6f6f3316b8e3f6e2f78bcf2fad8e5c62cef6fe620eb6fe74), [paid](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1) | The three links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/7) |
| A deposit can be left hours before the train, from a link that says where and when | I made a link for a table at 1pm, arriving at East Croydon by 12:45, and opened it as the traveller. 0.2 USDC was [locked](https://stellar.expert/explorer/testnet/tx/1ec9a2d3f676c0a1bfe6d53103508ccfdcfd3efeb72fe6f9c101fd588aa4affa) at 08:59 on 26 Dec on the 12:29 from Brighton, with a limit of ten minutes. It got in twelve minutes late, the oracle [decided](https://stellar.expert/explorer/testnet/tx/f26f36c2206b047205d9575160ece207171d233e3fb04c9cd7dbb12696fca587) and the deposit was [sent back](https://stellar.expert/explorer/testnet/tx/e4074a9a0b11b9a10f492ba492404344992de558d8a81a8644cee36460a2fb68) at 12:42:05 | The links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/17) |
| 1,687 real trains settled by 00:04 on 25 Dec | [`record.csv`](web/public/record.csv): every train with its settlement transaction, what was staked, and which feed reporter B read | "Recount them all" on [the record](https://late-train-uk.vercel.app/#/record), or `pnpm judge`, section 2 |
| A deal with no answer refunds the payer | The 13:07 into Gatwick Airport from London Victoria, 26 Dec: 0.2 USDC [locked](https://stellar.expert/explorer/testnet/tx/5b7caa0f1fba661efc5606c3a91615a3ed1cca8f5b9e29537f94f27fa5364472) at 07:08. The two rail systems put its arrival 61 seconds apart, so the oracle [refused to decide](https://stellar.expert/explorer/testnet/tx/2823299fa6f32f2d02504efccce3c2d501f1e41aece31ab9817c7a5d657e1f3a), and the deposit was [sent back](https://stellar.expert/explorer/testnet/tx/2fdf637e62a152a95471418b7efdd900c4a0e8eed303381e23bb3609c9c0d7ee) at 19:07:37, six hours after the train was due | The links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/14) |
| One lying reporter can't make up a late train | [Try it](https://late-train-uk.vercel.app/#/fool): your numbers against the oracle's code. It can move a read by up to a minute, or block an answer, and the page shows both | Pick an attack, or type your own |
| Bad reads are refused and logged on chain | [disagree](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd), [stale](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e), [from the future](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) | The links |
| Passkey sign-in, no XLM, fee paid by a sponsor | [a passkey account backs a real train](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) | The transaction's source is the sponsor |
| The deployed contracts are this code | All six match, the two superseded ones included | `scripts/verify-deployed.sh` (Rust and stellar-cli) |
| The contracts are tested hard | 114 contract tests, including random play. Mutation testing makes small faults in the code and checks that a test fails: 415 of 415 caught in the full run of 26 Dec | `cargo test`; [AGENTS.md](AGENTS.md), Quality |

## Pay on arrival

Britain's trains are often a few minutes late: in July to September 2026, 81.7% of station stops were reached within three minutes of the timetable, the lowest for that quarter since the series began in 2014 ([ORR, 10 Dec 2026](https://dataportal.orr.gov.uk/statistics/performance/passenger-rail-performance/)). Passengers can claim part of their fare back through Delay Repay; 3.8 million claims were closed between 1 April and 25 July 2026 ([ORR factsheet](https://dataportal.orr.gov.uk/statistics/passenger-experience/delay-compensation-claims/)). That refunds the ticket. It does nothing for what you booked at the other end.

Take a restaurant near a station. It wants a deposit in case the table stays empty. The traveller doesn't want to lose it because a train was late. Pay on arrival is a deposit both can accept.

**Why the restaurant would agree:** the money is locked before the traveller sets off, so if the train is on time and nobody turns up, it is already paid. What it gives up is the deposit on a late train, and it decides what counts as late. It can also say which station and by what time, so nobody can pick a train that was never going to make the booking. A tour, a guest house or a driver at the station can use the same link.

If the train got in on time, whoever holds the booking gets the deposit, to take off the bill if the traveller turned up. The contract checks the train, not the person, so that last part is between the two of them. If it was late, the contract sends it back within a minute or two of the answer. A cancelled train often gets no answer, and then it comes back at the refund time, six hours after the train was due. There is no form and no argument about whose fault it was. It does not keep the table: a late traveller gets the deposit back and may still have lost the place.

1. The venue opens [Ask for a deposit](https://late-train-uk.vercel.app/#/ask), types what it's for, how much and how late still counts, and can name the station and the latest arrival time. It sends the link.
2. The traveller opens it, picks from the listed trains that fit, and locks the deposit with one passkey prompt. The site pays the fee.
3. They send back the deal's page. The venue can check the train, the amount and the terms on it.
4. The train gets in, the oracle decides, and someone calls `release`, which sends the money one way or the other. My keeper does that within a minute or two. Anyone else can too, from a button on the deal's page.

The link carries what the venue typed in the part of the address after the `#`, so no server sees it.

The limit counts as in time. On a 5 minute deposit, a train exactly 5 minutes late pays the venue, though the market calls the same train late. That happened on 26 Dec: the 06:42 into Clapham Junction was read as 5 min and 5 min 19 s late, and the lower read counts, so its market [settled late](https://stellar.expert/explorer/testnet/tx/2038dad8dcc7e61f8827978a84048eeda0f2fc250a4e0fd22047414d38ed6576) and the deposit on it was [paid out](https://stellar.expert/explorer/testnet/tx/8d2cce4c0d8851a30c18964221e640fa9b6d239a9aab3361db4e16909b138ee1), as [its page](https://late-train-uk.vercel.app/#/pay/9) said it would be.

Every deal has a refund time, six hours after the train is due when it's made on the site. If the oracle has no answer by then, the money goes back. A week after that the contract stops asking the oracle at all and refunds, so even a broken oracle can't keep it. The escrow has no admin and no upgrade. The oracle it asks does have an admin, who picks the reporters, and today that is me.

`contracts/arrival-escrow` is about 120 lines of code and imports only the oracle's interface crate.

## What runs

- The guarded oracle: an `event-oracle` contract and an `event-oracle-interface` crate other contracts can build on (below), with `arrival-escrow` as the first consumer.
- The `market` contract: anyone can back a train late or on time, with a pool on the other side (below). It is the public, always-on test of the oracle: a new market every few minutes, settled from the feed. New routes start at a price from the operator's published punctuality (ORR Table 3133), and each route's own settled trains take over.
- The keeper (`packages/keeper`) with a two-source rail feed (`packages/rail-feed`): it lists real trains due in the next 10 to 40 minutes. It also lists a few due two to eight hours ahead, so a deposit can be left before setting off. Eight of those had been listed by 07:00 on 26 Dec, and the four that had arrived were all settled by both rail systems. Two reporters each read one source, and it settles markets and releases pay-on-arrival deals when the oracle decides.
- The attack page (`#/fool`): made-up reads run through the live oracle's own code and settings in one simulated call, by a small `rehearsal` contract that opens a made-up train, sends the reads and returns the answers. Nothing is stored, and it fails if sent for real.
- The site (`web/`): a board of trains read live from testnet, each with a deposit to leave on it, a page per train with its prices and the oracle's reads, a pool page, deposit links, and the record (`#/record`): every train the oracle has settled, with its settle transaction. A daily job counts the settled markets from the contracts and the browser reads the rest; one button recounts everything in the browser. Sign in with a passkey (a sponsor pays the fees) or a throwaway test account. When no train is listed (at night, or on 25 Dec when none run), the board plays a replay of 77 minutes of the evening of 21 Dec (36 real trains at their route prices, real stakes and a pay-on-arrival deal paid), labelled as a replay, with nothing to press.
- Agent access (`packages/mcp`, `packages/oracle-api`): an MCP server for the market, and an oracle read API paid per call over x402 (below).

Live on testnet: **https://late-train-uk.vercel.app**. Sign in with a passkey, no wallet or funds needed: the site pays the fee and hands you 0.5 testnet USDC. If you have no booking to pay, "Fill in a practice booking" on [the deposit page](https://late-train-uk.vercel.app/#/pay) picks a train and a practice venue for you. This README says only what runs.

Any Soroban contract can import `event-oracle-interface` and act on an event once its reporters agree. On my oracle only I can open events, so that means the trains the keeper lists. For anything else, deploy your own copy and choose the reporters. On testnet no money of value moves. A version of the market with real money would need regulatory approval in the UK; pay on arrival is a payment condition between two parties who already have a deal.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. A read that is stale, from the future or from before the event is refused, and the refusal is recorded on chain. When reads disagree, all of them are cleared and the event stays open for the next round. An event can ask for a dispute window; until it passes, consumers see nothing.

Who reports today: two reporters, each with its own key, run by the keeper on one machine that I operate.

- **Reporter A** reads National Rail's staff departure board (Darwin) through the Rail Data Marketplace.
- **Reporter B** reads Network Rail's own train movements (TRUST), a live stream that doesn't pass through Darwin. If that stream is down, or has nothing 15 minutes after the scheduled time, B reads a public relay of Darwin instead. Then both reads come from one system, and agreeing only rules out a broken key, server or parser. `record.csv` has a `reporter_b` column, taken from the keeper's log, that says which it was for each train.

Of the 1,687 trains, B read TRUST for 1,221 and the relay for 447. TRUST joined on 22 Dec, and since the 23rd the relay has stood in on 10 of 1,113. The log has no entry for the other 19, all from the first two days. None of this is on chain: the contract sees two keys, not two feeds.

You can check from the chain how close the two reporters were on every arrival the oracle has decided: `pnpm judge` compares them. When the two are more than 60 seconds apart the oracle refuses to decide, and stakes go back if they never agree. Between 22 and 26 Dec that happened to 28 of the 1,376 trains that both systems reported, counted at 19:07 on the 26th. Four were settled later. The other 24 got no answer, and any money on them went back. TRUST only gives whole minutes, so two honest reads can be a minute apart from rounding alone. I kept the limit at 60 seconds because a wider one gives a lying reporter more room, and a refusal only sends the money back.

What this doesn't fix yet: both systems start from Network Rail's trackside equipment, and I run both reporters. One bad reporter can block an answer, which sends the money back. It can also shave up to a minute off a delay, because reads may differ by 60 seconds and the lower one counts: 41 of the 1,687 trains were late by less than a minute over the line. Two bad reporters can say anything. The contract takes 2 to 8 reporters, and `set_reporters` lets other operators join without a redeploy.

**If my machine stops,** nothing new is listed and no reads arrive, so the oracle decides nothing. Money already in goes back: a deposit can be refunded from six hours after its train was due and a stake from six hours after its market closed, and anyone can send those calls. Even running, the keeper can only trigger a release: the contract sends a deposit to its payer or its venue and nowhere else. A second operator running the same keeper would remove the single machine, and until one does it is the weakest part of this.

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

![The board on the morning of 26 Dec 2026: the 07:42 into Clapham Junction from Gatwick Airport has arrived ten minutes late. Its row changes to Late: paid $0.44. Prices have since moved from the board to each train's own page](docs/img/backed-late-pays.gif)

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

Contract tests: `cargo test`. Everything else: `pnpm test`. Both, plus the cited transactions and the record: `pnpm judge`.

## Contracts on testnet

| Contract | ID |
|---|---|
| `event-oracle` (two reporters, 180 s freshness, 60 s tolerance) | `CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV` |
| Testnet USDC (Circle) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `market` v2 (pool: 5% margin, 10% cap per market; adds `expire` and `upgrade`) | `CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF` |
| `market` v1 (day one: the Wolverhampton, Preston and first passkey rows; liquidity moved to v2) | `CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3` |
| `arrival-escrow` (example oracle consumer; deal 6 onwards) | `CD2Z3UEKAYAHDBH2RQNTXWQOQRDSPB4NN52LU6ZMB76P5PYJ5DQPZWNJ` |
| `arrival-escrow` v1 (deals 0 to 5, all released; it had no refund time) | `CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC` |
| `rehearsal` (the attack page's test contract) | `CCX5VHMYC3KL7EXOHLUNUWDZUGRJ5VLTBT5VWXIAL7BQCSDKDHSUIO6R` |

Fifty-nine transactions, from real trains to the contract upgrades, are listed in [docs/EVIDENCE.md](docs/EVIDENCE.md).

## What was built during the hackathon

Everything in this repository, starting 21 Dec 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Contains public sector information licensed under the Open Government Licence v3.0. Unofficial demo, not endorsed by National Rail or Network Rail.
