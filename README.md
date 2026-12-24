# Late Train

![The live board on 24 Dec 2026: the 13:16 from London Paddington into Reading has arrived eight minutes late. Its row reads Late: paid $0.67, and the test account's balance goes from $0.52 to $1.19](docs/img/late-train-pays.gif)

*Recorded live on testnet, 24 Dec 2026: a $0.10 stake on a late train pays $0.67 ([settlement tx](https://stellar.expert/explorer/testnet/tx/2d2de527bfe168cae7d751b494668d204cf0c2d015de87fb014a31e2a8ea339d)).*

**Payments that wait for a real train.** Lock testnet USDC for something that starts when a train gets in. If the train arrives in time, the money goes to whoever you are paying. If it is late or cancelled, it comes back to you. Two separate rail systems have to agree on the arrival before the contract on Stellar moves anything, and nobody presses a button.

[Check every claim](#check-every-claim) · [Pay on arrival](#pay-on-arrival) · [The oracle](#the-oracle) · [The market](#the-market-and-its-pool) · [For agents](#for-agents) · [Run it](#how-to-run)

At 17:47 UTC on 21 Dec 2026 I locked 0.1 USDC on the 17:54 from Holyhead into Manchester Piccadilly, payable if it arrived within 10 minutes. It got in at 18:02:22, 8 min 22 s late. Both reporters posted that time, the oracle decided at 18:02:47, and the keeper released the deal at 18:02:57, 35 seconds after the train stopped ([tx](https://stellar.expert/explorer/testnet/tx/ec78670d940fff1d9212ec90a6e6e154a3c14b1c5d74892ec48a6a7da0176a94)).

By 23:18 UTC on 24 Dec, three and a half days in, the same oracle had settled 1,682 real UK trains on testnet by itself: 224 late, 1,458 on time. The two reads were within 60 seconds of each other on every one, because the contract refuses anything wider. It had refused reads on 28 trains. Another 67 ended in refunds, 5 cancelled and 62 that never got two reads that agreed. The [record](https://late-train-uk.vercel.app/#/record) has the count now, and a button that recounts it from the contracts in your browser.

**Try to cheat it:** [send the live oracle a lie, an old read or a read from a stranger](https://late-train-uk.vercel.app/#/fool). Testnet runs the real contract on it and answers in under a second. No wallet needed. One of the attacks works, and the page says why.

> Testnet demonstration. Not a regulated product or a financial service.

## Check every claim

`pnpm judge` runs all of this in one go, with no keys and no rail licence, in about 2 minutes on a fresh clone: it looks up every transaction below on Horizon, reads the current record from the contracts, and runs every test.

| Claim | Evidence | How to check |
|---|---|---|
| A real train settled a payment by itself | Holyhead to Manchester: [locked](https://stellar.expert/explorer/testnet/tx/2d1815715dff4cd574729abbd91837b6c2123ecf87c320c1d1201f1298974a57), [decided](https://stellar.expert/explorer/testnet/tx/738ec15253689b40f083e0757417fff35baa7740960618736fdd37e7595c7d42), [paid](https://stellar.expert/explorer/testnet/tx/ec78670d940fff1d9212ec90a6e6e154a3c14b1c5d74892ec48a6a7da0176a94) | The three links |
| A late train refunds the payer | 17:20 to Clapham Junction, 12 min 44 s late: [refunded](https://stellar.expert/explorer/testnet/tx/d20a971e8e728e3154b6194f3b7ae9b76b49dc9dc93e33777cc4fa034a35d655) | The link |
| 1,682 real trains settled by 23:18 on 24 Dec | [`record.csv`](web/public/record.csv): every train with its settlement transaction, refunded ones included | "Recount them all" on [the record](https://late-train-uk.vercel.app/#/record), or `pnpm judge`, section 2 |
| A deal with no answer refunds the payer | 21:40 to Clapham Junction, cancelled, 24 Dec: [locked](https://stellar.expert/explorer/testnet/tx/5db645fba80a061acbba9dbcc4ebdd22468ef43f790f9a68a5db945e8e48eba6), then [refunded](https://stellar.expert/explorer/testnet/tx/028c8085c24ee0613b16ddfeba834fc43613f143e4f9f9f435c4f8baa424cb1a) once its refund time passed | The links, or [the deal's page](https://late-train-uk.vercel.app/#/pay/6) |
| The oracle can't be fooled by one liar | [Try it](https://late-train-uk.vercel.app/#/fool): your numbers against the live contract | Pick an attack, or type your own |
| Bad reads are refused and logged on chain | [disagree](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd), [stale](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e), [from the future](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) | The links |
| Passkey sign-in, no XLM, fee paid by a sponsor | [a passkey account backs a real train](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) | The transaction's source is the sponsor |
| The deployed contracts are this code | All eight match | `scripts/verify-deployed.sh` (Rust and stellar-cli) |
| The contracts are tested hard | 121 contract tests, property tests, mutation testing | `cargo test`; AGENTS.md, Quality |

Every transaction is also in the [evidence table](#on-chain-evidence-testnet) at the end.

## Pay on arrival

Britain's trains are often a few minutes late: in July to September 2026, 81.7% of station stops were reached within three minutes of the timetable, the lowest for that quarter since the series began in 2014 ([ORR, 10 Dec 2026](https://dataportal.orr.gov.uk/statistics/performance/passenger-rail-performance/)). Passengers can claim part of their fare back through Delay Repay; 3.8 million claims closed in the 16 weeks to 25 July 2026 ([ORR factsheet](https://dataportal.orr.gov.uk/statistics/passenger-experience/delay-compensation-claims/)). That refunds the ticket. It does nothing for what you booked at the other end.

Pay on arrival (`#/pay`) is for the traveller who pays for something timed to their train: a driver meeting them off it, a table or a tour that starts when it gets in, a guide meeting a group at the station. They lock the fee in USDC. The contract pays the business if the train arrives within the agreed minutes, and refunds the traveller if it is late or cancelled. A late train never costs the traveller the booking, the business is paid the minute they arrive, and nobody argues about whose fault the lateness was.

Every deal has a refund time, six hours after the train is due when it's made on the site. If the oracle has no answer by then, the money goes back. A week after that the contract stops asking the oracle at all and refunds, so even a broken oracle can't keep it. There is no admin and no upgrade.

It signs with one passkey prompt, and the fee is sponsored. `contracts/arrival-escrow` is about 120 lines of code and imports only the oracle's interface crate.

## What runs

- The guarded oracle: an `event-oracle` contract and an `event-oracle-interface` crate other contracts can build on (below), with `arrival-escrow` as the first consumer.
- The `market` contract: anyone can back a train late or on time, with a pool on the other side (below). It is the public, always-on test of the oracle: a new market every few minutes, settled from the feed. New routes start at a price from the operator's published punctuality (ORR Table 3133), and each route's own settled trains take over.
- The keeper (`packages/keeper`) with a two-source rail feed (`packages/rail-feed`): it lists real trains due in the next 10 to 40 minutes, two reporters each read one source, and it settles markets and releases pay-on-arrival deals when the oracle decides.
- The attack page (`#/fool`): made-up reads run through the live oracle's own code and settings in one simulated call, by a small `rehearsal` contract that opens a made-up train, sends the reads and returns the answers. Nothing is stored, and it fails if sent for real.
- The site (`web/`): a departure board of open markets read live from testnet, a market page with the oracle's reads, a pool page, pay on arrival, and the record (`#/record`): every train the oracle has settled, with its settle transaction. A daily job counts the settled markets from the contracts and the browser reads the rest; one button recounts everything in the browser. Sign in with a passkey (a sponsor pays the fees) or a throwaway test account. When no train is listed (at night, or on 25 Dec when none run), the board plays a replay of 77 minutes of the evening of 21 Dec (36 real trains at their route prices, real stakes and a pay-on-arrival deal paid), labelled as a replay, with no stake buttons.
- Agent access (`packages/mcp`, `packages/oracle-api`): an MCP server for the market, and an oracle read API paid per call over x402 (below).
- Tests and CI. Toolchain checks (`hello`, `escrow`) from the first hour are kept.

Live on testnet: **https://late-train-uk.vercel.app**. Sign in with a passkey, no wallet or funds needed: the site pays the fee and hands you 0.5 testnet USDC. This README says only what runs.

Any Soroban contract can import `event-oracle-interface` and act on a real-world event once two sources agree. On testnet no money of value moves. A version of the market with real money would need regulatory approval in the UK; pay on arrival is a payment condition between two parties who already have a deal.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. A read that is stale, from the future or from before the event is refused, and the refusal is recorded on chain. When reads disagree, all of them are cleared and the event stays open for the next round. An event can ask for a dispute window; until it passes, consumers see nothing.

Who reports today: two reporters, each with its own key, run by the keeper on one machine that I operate.

- **Reporter A** reads National Rail's staff departure board (Darwin) through the Rail Data Marketplace.
- **Reporter B** reads Network Rail's own train movements (TRUST), a live stream that doesn't pass through Darwin. If that stream is down, or has nothing 15 minutes after the scheduled time, B reads a public relay of Darwin instead, and the keeper's log says which one answered.

On 22 Dec I compared the two myself over about two hours at all 26 stations. TRUST had an answer for 851 of 855 arrivals. It was within the oracle's 60 seconds of Darwin on 824 of them, and gave the same late or on time result on 846. That was my own one-off measurement. The raw reads are not in this repository, so you can't reproduce it from here. What you can check from the chain is how close the two reporters were on every arrival the oracle has decided: `pnpm judge` compares them. When the two are more than 60 seconds apart the oracle refuses to decide, and stakes go back if they never agree. Until 22 Dec, reporter B read only the relay.

What this doesn't fix yet: both systems start from Network Rail's trackside equipment, and one person runs both reporters. The contract takes 2 to 8 reporters, and `set_reporters` lets other operators join without a redeploy.

**Build on it:** [the quickstart](contracts/event-oracle-interface/README.md) takes you from an empty folder to a tested contract that waits for a real train, in about ten minutes.

Other contracts depend only on `contracts/event-oracle-interface`. `contracts/arrival-escrow` is a worked example: a sender locks tokens for someone ("pay the driver if the 14:04 arrives within 10 minutes") and `release` pays them or refunds the sender from the oracle's final outcome. It is about 120 lines of code and imports nothing from the oracle itself.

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

- **Price.** Each route has a punctuality record in the contract that updates whenever one of its markets settles. The price of "late" is `(late + 1) / (total + 2)` plus the pool's margin, between 2% and 98%. Records can be seeded from published history.
- **Exposure cap.** A stake that would let the pool lose more than `cap_bps` of its value on one market is refused.
- **Liquidity.** Providers deposit for shares and withdraw at the pool's value. Anything an open market could still owe stays in the pool.
- **Settlement.** `settle` reads the oracle through the interface crate only, and pays every winner in the same call. A cancelled train refunds every stake. A full market (50 positions) settles in one transaction; a test measures it against testnet's limits.
- **No locked stakes.** If an event never gets a final outcome (no arrival time is ever published, or a dispute is never settled), anyone can call `expire` 6 hours after the market closed, and every stake is refunded. The keeper does this on its own.
- **Upgradeable in place.** `upgrade` (admin only) replaces the code and keeps the address, the pool and every market.
- **Stakes close early when the forecast moves.** Prices are fixed at listing, but rail forecasts are public. The keeper lists no train already forecast 3 minutes late, and it calls `close` on a market whose train starts running late before it is due. Stakes already placed keep their price. The keeper checks about once a minute, so someone faster can still get in at the old price; the exposure cap bounds what that costs the pool. The recording at the top was made before this went live: the feed already had the Reading train a few minutes late when I backed it.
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
