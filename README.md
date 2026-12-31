# Late Train

![A deposit's page on 26 Dec 2026. The 12:29 into East Croydon from Brighton has arrived twelve minutes late, past the ten minute limit. The page changes from ready to refund to refunded, and the two reads and the refund transaction appear](docs/img/deposit-comes-back.gif)

*Recorded live on testnet, 26 Dec 2026: the train was twelve minutes late on a ten minute limit, so the $0.20 deposit went back to the payer. Nobody pressed the button ([refund tx](https://stellar.expert/explorer/testnet/tx/e4074a9a0b11b9a10f492ba492404344992de558d8a81a8644cee36460a2fb68)).*

**A deposit that comes back if your train is late.** You book a table, a tour or a room at the other end of a train ride, and lock a deposit in testnet USDC. If the train gets in within the agreed minutes, whoever holds the booking gets it, to take off your bill when you turn up. If it is late or cancelled, it comes back to you, and nobody has to agree that it should. A contract on Stellar decides, by asking an oracle that needs two reporters to match on the arrival time.

Most oracles on Stellar report a price. This one reports an event in the world, when a train arrived, and writes an answer only once its reporters agree. Any contract can ask it.

It uses what Stellar shipped in 2026: passkey smart accounts made with Smart Account Kit, with fees paid by a sponsor; the oracle and deposit contracts, published in the Stellar Registry; and an oracle API paid per call over x402. The organisers' ideas list asks for a market "with proper oracle guards". The guards here are two reporters, a freshness limit, a tolerance, and a record on chain of every time the two disagreed.

[Watch the film](https://www.youtube.com/watch?v=nxbqvV_0yNE), two and a half minutes.

[Try it](#try-it) · [Check every claim](#check-every-claim) · [Pay on arrival](#pay-on-arrival) · [The oracle](#the-oracle) · [Run it](#how-to-run) · [By judging criterion](#where-to-look-by-judging-criterion)

> Testnet demonstration. Not a regulated product or a financial service.

## Try it

Live on testnet: **https://late-train-uk.vercel.app**. No wallet or funds needed.

| Do this | What happens | Time |
|---|---|---|
| **Leave a deposit and settle it.** Open [the deposit page](https://late-train-uk.vercel.app/#/pay) and pick a train under "Just trying it?" | It opens a throwaway test account with $0.50 of test money and leaves a real testnet deposit on a train that has already arrived. Press Release and the contract pays the venue or sends it back | 30 s |
| On the same page, pick a train that's still running | Sign in with a passkey, or keep the test account. The deposit waits until the train gets in, then goes one way or the other by itself | However long the train takes |
| [Open a restaurant's link](https://late-train-uk.vercel.app/#/pay?for=Table+for+two&to=GBW7HQA7E3GWVK4AOQJTD2FZGO7JJ7XZYZMPKWLMV4BWQFHMSFMPQWYP&amount=0.20&within=10&at=ECR) | The page a guest gets: what the deposit is for, how much, and only the trains into East Croydon that fit. The keeper lists trains there for lunch and dinner. [The practice restaurant's own page](https://late-train-uk.vercel.app/#/deposits?to=GBW7HQA7E3GWVK4AOQJTD2FZGO7JJ7XZYZMPKWLMV4BWQFHMSFMPQWYP) shows what it has been left | 1 min |
| [Watch a train settle late](https://late-train-uk.vercel.app/#/replay?at=18:02:30&speed=1) | A replay of 21 Dec at real speed. The 17:54 into Manchester Piccadilly turns to Late with its settlement transaction | 30 s |
| [Open a deposit that came back](https://late-train-uk.vercel.app/#/pay/17) | The 12:29 into East Croydon, twelve minutes late on a ten minute limit: both reads, the decision and the refund, each with its transaction | 30 s |
| [Try to cheat the oracle](https://late-train-uk.vercel.app/#/fool) | Send it a lie, an old read or a read from a stranger. Testnet runs the live oracle's own code on a made-up train, as a simulation. Two of the attacks work, and the page says why | 1 min |
| `pnpm install && pnpm judge` on a fresh clone | Looks up every transaction cited here, reads the record from the contracts and runs the tests. No keys, no rail licence | 2 to 5 min, most of it compiling |

## What has happened so far

- **A late train sent a deposit back.** The 12:29 into East Croydon on 26 Dec, [locked](https://stellar.expert/explorer/testnet/tx/1ec9a2d3f676c0a1bfe6d53103508ccfdcfd3efeb72fe6f9c101fd588aa4affa) at 08:59 from a link for a table at 1pm, and [refunded](https://stellar.expert/explorer/testnet/tx/e4074a9a0b11b9a10f492ba492404344992de558d8a81a8644cee36460a2fb68) at 12:42:05. The booking was made up. The train wasn't.
- **A train on time paid the venue.** The 00:03 into Stratford on Christmas morning: 0.2 USDC went to the recipient 89 seconds after it stopped ([paid](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1)).
- **4,985 real UK trains settled** on testnet by 08:49 UTC on 31 Dec, 470 of them late. Another 178 ended in refunds: 19 cancelled, and 159 that never got two reads that agreed. Nearly all had no money on them, because the keeper lists trains whether or not anyone backs them: 26 had a market stake, all mine as far as I know.
- **38 deposits**, not counting practice ones: 17 from outside testing on 27 Dec and the rest mine, two of them checks of the contract.
- **Outside testing.** I asked a local WhatsApp group to try it. I don't know how many did, and the deposits came from one connection, so count it as testing and not as users. What got stuck, and what I changed, is in [docs/TESTERS.md](docs/TESTERS.md).

[The record](https://late-train-uk.vercel.app/#/record) has the count now, and a button that recounts it from the contracts in your browser.

## Check every claim

`pnpm judge` looks up every transaction cited here and in [docs/EVIDENCE.md](docs/EVIDENCE.md) on Horizon, reads the current record from the contracts, and runs the tests (without cargo it skips the contract tests and says so). Two checks take longer or need more tools, so they are separate commands: rebuilding the deployed contracts, and mutation testing.

| Claim | Evidence | How to check |
|---|---|---|
| A late train sends the deposit back with nobody pressing anything | The 06:59 into East Croydon from Gatwick Airport, 26 Dec, six minutes late by two rail systems: [locked](https://stellar.expert/explorer/testnet/tx/2696f43f57a763b7316c77df2662dc052d1b728c92cf8e7807b9e55abb17008b), [decided](https://stellar.expert/explorer/testnet/tx/c83c1ab4ab4825f50c5b208dd70fddc7a0aa796c70bb8e97bff6f2e38a3740ad), [refunded](https://stellar.expert/explorer/testnet/tx/b0821f27b91264f9af3d6581bfbb886486fcc39457377306252fd57ca1b4857f) | The three links, or [its page](https://late-train-uk.vercel.app/#/pay/11) |
| A train in on time pays the venue the same way | The 00:03 into Stratford from Shenfield, 25 Dec: [locked](https://stellar.expert/explorer/testnet/tx/d9148f2f3402794c833ac5050413445953e39c49f1177d576dce8a4151b3b98a), [decided](https://stellar.expert/explorer/testnet/tx/7985b127564955bf6f6f3316b8e3f6e2f78bcf2fad8e5c62cef6fe620eb6fe74), [paid](https://stellar.expert/explorer/testnet/tx/0980f27771f353cda382e602be386a583c59de4625fa00a3fe8e31c6590a99f1) | The three links, or [its page](https://late-train-uk.vercel.app/#/pay/7) |
| A deposit can be left hours before the train, from a link that says where and when | I made a link for a table at 1pm, arriving at East Croydon by 12:45, and opened it as the traveller. 0.2 USDC was [locked](https://stellar.expert/explorer/testnet/tx/1ec9a2d3f676c0a1bfe6d53103508ccfdcfd3efeb72fe6f9c101fd588aa4affa) at 08:59 on 26 Dec on the 12:29 from Brighton, with a limit of ten minutes. It got in twelve minutes late, the oracle [decided](https://stellar.expert/explorer/testnet/tx/f26f36c2206b047205d9575160ece207171d233e3fb04c9cd7dbb12696fca587) and the deposit was [sent back](https://stellar.expert/explorer/testnet/tx/e4074a9a0b11b9a10f492ba492404344992de558d8a81a8644cee36460a2fb68) at 12:42:05 | The links, or [its page](https://late-train-uk.vercel.app/#/pay/17) |
| 4,985 real trains settled by 08:49 on 31 Dec | [`record.csv`](web/public/record.csv): every train with its settlement transaction, what was staked, and which feed reporter B read where the log has it | "Recount them all" on [the record](https://late-train-uk.vercel.app/#/record), or `pnpm judge`, section 2, which reads the current market contract (the first one settled another 16) |
| A deposit with no answer goes back to the payer | The 13:07 into Gatwick Airport from London Victoria, 26 Dec: 0.2 USDC [locked](https://stellar.expert/explorer/testnet/tx/5b7caa0f1fba661efc5606c3a91615a3ed1cca8f5b9e29537f94f27fa5364472) at 07:08. The two rail systems put its arrival 61 seconds apart, so the oracle [refused to decide](https://stellar.expert/explorer/testnet/tx/2823299fa6f32f2d02504efccce3c2d501f1e41aece31ab9817c7a5d657e1f3a), and the deposit was [sent back](https://stellar.expert/explorer/testnet/tx/2fdf637e62a152a95471418b7efdd900c4a0e8eed303381e23bb3609c9c0d7ee) at 19:07:35, six hours after the train was due | The links, or [its page](https://late-train-uk.vercel.app/#/pay/14) |
| One lying reporter can't make up a late train | [Try it](https://late-train-uk.vercel.app/#/fool): your numbers against the oracle's code. It can move a read by up to a minute, or block an answer, and the page shows both | Pick an attack, or type your own |
| When the two reads disagree the oracle refuses, on chain | The 19:32 into Watford Junction, 22 Dec, read 68 seconds apart by the two rail systems: [refused](https://stellar.expert/explorer/testnet/tx/91efb01ee5b75d030d700d056ea7c2671fdd635db267af24f64f533450b4dcff). Two more from tests of the contract on 21 Dec: a [stale](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e) read and one [from the future](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) | The links |
| Passkey sign-in, no XLM, fee paid by a sponsor | [a passkey account backs a real train](https://stellar.expert/explorer/testnet/tx/64219171a64ca953f761ebb8b04dd563614c94eaa8f474603814b43d98880700) | The transaction's source is the sponsor |
| The deployed contracts are this code | All six match, the two superseded ones included | `scripts/verify-deployed.sh`, which needs a full clone, rustc 1.98.1, stellar-cli 30.1.0 and `jq`. Or [the same check on GitHub Actions](https://github.com/iamrobertmoore/late-train/actions/workflows/verify-deployed.yml) |
| The contracts are tested hard | 114 contract tests, including random play. Mutation testing makes small faults in the code and checks that a test fails: 415 of 415 caught in the full run of 26 Dec | `cargo test`; [AGENTS.md](AGENTS.md), Quality |

## Pay on arrival

Britain's trains are often a few minutes late: in July to September 2026, 81.7% of station stops were reached within three minutes of the timetable, the lowest for that quarter since the series began in 2014 ([ORR table 3133, 10 Dec 2026](https://dataportal.orr.gov.uk/statistics/performance/passenger-rail-performance/table-3133-train-punctuality-at-recorded-station-stops-by-operator/)). Passengers can claim part of their fare back through Delay Repay; 3.8 million claims were closed between 1 April and 25 July 2026 ([ORR factsheet](https://dataportal.orr.gov.uk/statistics/passenger-experience/delay-compensation-claims/)). That refunds the ticket. It does nothing for what you booked at the other end.

Take a restaurant near a station. It wants a deposit in case the table stays empty. The traveller doesn't want to lose it because a train was late. Pay on arrival is a deposit both can accept.

**Why the restaurant would agree:** the money is locked before the train gets in, so if it's on time and nobody turns up, the restaurant is already paid. What it gives up is the deposit on a late train. Its link sets how late still counts, and can say which station, which day and by what time, so the page won't offer a train that was never going to make the booking. The contract doesn't know about the link, so the deposit's page sets what was locked against what the link asked for, and warns if they differ or if the deposit was left after the train closed.

**Why not just promise to refund late guests?** Then someone has to look up the train, decide, and send the money back, and the guest has to trust that they will. Here both sides agree the rule first and neither can change their mind. Paying out when a journey is delayed isn't new on Stellar: cover for late flights is being built here, with premiums and a pool that pays claims. This has neither. The money is the deposit the guest was paying anyway. A tour, a guest house or a driver at the station can use the same link.

**What two venues told me:** on 28 Dec I rang an escape room that can cancel a game when a group turns up more than 15 minutes late, and a family-run hotel a short walk from a main station. Neither owner was in. At the escape room they thought it sounded interesting, and said they're always up for trialling things that make customers more willing to book. The person at the hotel thought it was a very exciting idea and said the team will consider it at their next meeting after New Year. Those are the only two I've spoken to, and nobody has agreed to use it yet.

If the train got in on time, whoever holds the booking gets the deposit, to take off the bill if the traveller turned up. The contract checks the train, not the person, so that last part is between the two of them. If it was late, the contract sends it back within a minute or two of the answer. A cancelled train often gets no answer, and then it comes back at the refund time, six hours after the train was due. There is no form and no argument about whose fault it was. It does not keep the table: a late traveller gets the deposit back and may still have lost the place. And it follows one train, the one the traveller picked, so a connection missed on the way doesn't bring the deposit back.

1. The venue opens [Ask for a deposit](https://late-train-uk.vercel.app/#/ask), types what it's for, how much and how late still counts, and can name the station and the latest arrival time. The form says how many open trains fit. It sends the link, the day before at the earliest, because that is when trains open for deposits.
2. The traveller opens it, picks from the listed trains that fit, and locks the deposit with one passkey prompt. The site pays the fee.
3. They send back the deposit's page, which names the booking and says whether it matches the link. The venue has [a page of every deposit left for it](https://late-train-uk.vercel.app/#/deposits?to=GBW7HQA7E3GWVK4AOQJTD2FZGO7JJ7XZYZMPKWLMV4BWQFHMSFMPQWYP): which train, how much, and whether it is locked, paid or sent back.
4. The train gets in, the oracle decides, and someone calls `release`, which sends the money one way or the other. My keeper does that within a minute or two. Anyone else can too, from a button on the deposit's page.

The link carries what the venue typed in the part of the address after the `#`, so no server sees it.

The limit counts as in time. On a 5 minute deposit, a train exactly 5 minutes late pays the venue, though the market calls the same train late. That happened on 26 Dec: the 06:42 into Clapham Junction was read as 5 min and 5 min 19 s late, and the lower read counts, so its market [settled late](https://stellar.expert/explorer/testnet/tx/2038dad8dcc7e61f8827978a84048eeda0f2fc250a4e0fd22047414d38ed6576) and the deposit on it was [paid out](https://stellar.expert/explorer/testnet/tx/8d2cce4c0d8851a30c18964221e640fa9b6d239a9aab3361db4e16909b138ee1), as [its page](https://late-train-uk.vercel.app/#/pay/9) said it would be.

Every deposit has a refund time, six hours after the train is due when it's made on the site. If the oracle has no answer by then, the money goes back. A week after that the contract stops asking the oracle at all and refunds, so even a broken oracle can't keep it. That applies to a train that was on time too: if nobody presses release for that week, the venue misses out. My keeper does it within minutes, and the venue can do it itself. The escrow has no admin and no upgrade. If the train was on time but the venue's account can't take the token, the money also goes back at the refund time; the site checks for that before anyone locks. The oracle it asks does have an admin, who picks the reporters, and today that is me. A change of reporters applies to trains already listed, so for now you're trusting me with a deposit that's already locked.

The venue is paid in testnet USDC at a Stellar address. Getting that into a bank account isn't part of this.

`contracts/arrival-escrow` is about 120 lines of code and imports only the oracle's interface crate. It holds whatever token, and asks whatever oracle, the payer named when locking. It doesn't check that the train is still to come. A deposit's page warns the venue about all three, and a venue should read that page before relying on a deposit.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. When reads disagree, the refusal is recorded on chain, all of them are cleared and the event stays open for the next round. A read that is stale, from the future or from before the event is refused and recorded too, though my keeper checks first and doesn't send those. A read from anyone who isn't a reporter fails outright and leaves nothing behind. An event can ask for a dispute window; until it passes, consumers see nothing, and if someone disputes it the admin settles it by hand. The trains I list have no window, so that can't happen to them.

The messages both rail feeds send me carry no signature that a contract could check for itself, which is why the oracle needs reporters at all. Today there are two, each with its own key, run by the keeper on one machine that I operate.

- **Reporter A** reads National Rail's staff departure board (Darwin) through the Rail Data Marketplace.
- **Reporter B** reads Network Rail's own train movements (TRUST), a live stream that doesn't pass through Darwin. If that stream is down, or has nothing 15 minutes after the scheduled time, B reads a public relay of Darwin instead. Then both reads come from one system, and agreeing only rules out a broken key, server or parser. `record.csv` has a `reporter_b` column, taken from the keeper's log, that says which it was. I add the log by hand, so the newest rows can be blank.

Of the 4,985 trains, B read TRUST for 4,499 and the relay for 465. TRUST joined on 22 Dec, and since the 23rd the relay has stood in on 28 of 4,425. The log has no entry for the other 21. None of this is on chain: the contract sees two keys, not two feeds.

You can check from the chain how close the two reporters were on every arrival the oracle has decided: `pnpm judge` compares them. When the two are more than 60 seconds apart the oracle refuses to decide, and stakes go back if they never agree. By 08:49 on 31 Dec it had refused reads on 120 of the trains at least once, by the contract's own count, and 159 trains had ended with no answer, so any money on them went back. TRUST only gives whole minutes, so two honest reads can be a minute apart from rounding alone. I kept the limit at 60 seconds because a wider one gives a lying reporter more room, and a refusal only sends the money back.

What this doesn't fix yet: both systems start from Network Rail's trackside equipment, and I run both reporters. One bad reporter can block an answer, which sends the money back. It can also shave up to a minute off a delay, because reads may differ by 60 seconds and the lower one counts: 105 of the 4,985 trains were late by less than a minute over the line. A reporter's read is public before the other one arrives, so the second could copy it; agreement shows two keys, not two independent looks. Two bad reporters can say anything. The contract takes 2 to 8 reporters, and `set_reporters` lets other operators join without a redeploy.

Smaller limits, in the contracts as deployed: changing the reporters leaves no event in the log, though anyone can read the current list; a deposit does not either, so the site finds deposits by reading them in order; every reporter has to agree, so each one added is one more that can block an answer; a read can be any number, because the oracle doesn't know what a sensible delay is, and one extreme number makes the other reporter's read fail without a refusal being written down; and the admin key can't be changed, so if I lose it no new events can be opened. Money already in still comes out. The market's own limits are in [docs/MARKET.md](docs/MARKET.md).

**If my machine stops,** nothing new is listed and no reads arrive, so the oracle decides nothing. Money already in goes back: a deposit can be refunded from six hours after its train was due and a stake from six hours after its market closed, and anyone can send those calls. Even running, the keeper can only trigger a release: the contract sends a deposit to its payer or its venue and nowhere else. A second operator running the same keeper would remove the single machine, and until one does it is the weakest part of this.

**Build on it:** [the quickstart](contracts/event-oracle-interface/README.md) takes you from an empty folder to a tested contract that waits for a real train, in about ten minutes.

Other contracts depend only on `contracts/event-oracle-interface`. `contracts/arrival-escrow` is a worked example: a sender locks tokens for someone ("keep the deposit if the 14:04 arrives within 10 minutes") and `release` pays them or refunds the sender from the oracle's final outcome. It is about 120 lines of code and imports nothing from the oracle itself.

The oracle and deposit contracts are in the Stellar Registry on testnet, as published Wasm and as named deployed contracts, so another project can find them by name rather than by address. `stellar registry` is a plugin for the Stellar CLI ([stellar-registry-cli](https://crates.io/crates/stellar-registry-cli)), installed once with cargo:

```sh
cargo install --locked stellar-registry-cli
stellar registry fetch-contract-id unverified/late-train-event-oracle     # CC72VZUD...
stellar registry fetch-contract-id unverified/late-train-arrival-escrow   # CD2Z3UEK...
```

The published hashes are the deployed ones (`scripts/verify-deployed.sh` rebuilds them from this source).

The interface follows the shape of SEP-40 (`outcome(event) -> Option<EventData>`, `decimals()`). A train's arrival is not a price, so a price feed does not fit. The interface keeps the same read-and-check-staleness style instead.

## What's in the repository

- `contracts/event-oracle` and its interface crate, [below](#the-oracle). `contracts/arrival-escrow` holds the deposits.
- `contracts/market`: anyone can back a train late or on time, against a pool anyone can fund. It is the public, always-on test of the oracle: a new market every few minutes, settled from the feed. How prices, caps and settlement work, and its known limit, are in [docs/MARKET.md](docs/MARKET.md).
- `packages/keeper` and `packages/rail-feed`: list real trains due in the next 10 to 40 minutes and up to twelve due between two and 26 hours ahead, four of them into East Croydon for lunch or dinner, read both sources, settle markets and release deposits.
- `web/`: the site. When no train is listed, at night or on 25 Dec, the board plays a replay of 77 minutes of the evening of 21 Dec, labelled as a replay, with nothing to press.
- `packages/mcp`: an MCP server (stdio). An agent can list markets, read a market with each reporter's read and the refusals, get prices and back a market. It runs on testnet only, signs with a key the operator supplies and caps a stake at 1 USDC.
- `packages/oracle-api`: "did this train run late?" from the oracle contract, for 0.01 testnet USDC a call over x402. A bad request or an unknown event is never charged.

Any Soroban contract can import `event-oracle-interface` and act on an event once its reporters agree. On my oracle only I can open events, so that means the trains the keeper lists. For anything else, deploy your own copy and choose the reporters. A version of the market with real money would need regulatory approval in the UK; pay on arrival is a payment condition between two parties who already have a deal.

## Where to look, by judging criterion

| Criterion | Look at |
|---|---|
| Working product | [Try it](#try-it), then [Check every claim](#check-every-claim) |
| Innovation | [The oracle](#the-oracle): a contract that settles on an event in the world, needs two reporters to agree and records it when they don't. [Pay on arrival](#pay-on-arrival) is the first thing built on it |
| Market fit | [Who agrees to it, why, and what two venues told me](#pay-on-arrival), and [what outside testing found](docs/TESTERS.md) |
| Code quality | [AGENTS.md](AGENTS.md) for how each part is tested, `contracts/`, and the CI runs on `main` |

## How to run

Needs Node 24, pnpm, and Rust with the `wasm32v1-none` target for the contracts. The site needs no environment variables to read the board.

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173. The live site is the quick way to leave a deposit. To leave one or back a train from your own clone, run `pnpm setup:local`. It makes a fee sponsor and a USDC drip account on testnet and writes them to `web/.env.local` (see `web/.env.example`). Passkey sign-in works straight away. The drip account starts with 0 USDC, so first send it some from [Circle's testnet faucet](https://faucet.circle.com): choose USDC on Stellar Testnet and paste the drip address the script prints.

Contract tests: `cargo test`. Everything else: `pnpm test`. Both, plus the cited transactions and the record: `pnpm judge`.

## Contracts on testnet

| Contract | ID |
|---|---|
| `event-oracle` (two reporters, 180 s freshness, 60 s tolerance) | `CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV` |
| Testnet USDC (Circle) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `market` v2 (pool: 5% margin, 10% cap per market; adds `expire` and `upgrade`) | `CAOBLTO4MM6K7JHHIICKJJMHM4FANJ74CHT4Y3IELR7W5B2NP4HCTWVF` |
| `market` v1 (day one: the Wolverhampton, Preston and first passkey rows; liquidity moved to v2) | `CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3` |
| `arrival-escrow` (example oracle consumer; deposit 6 onwards) | `CD2Z3UEKAYAHDBH2RQNTXWQOQRDSPB4NN52LU6ZMB76P5PYJ5DQPZWNJ` |
| `arrival-escrow` v1 (deposits 0 to 5, all released; it had no refund time) | `CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC` |
| `rehearsal` (the attack page's test contract) | `CCX5VHMYC3KL7EXOHLUNUWDZUGRJ5VLTBT5VWXIAL7BQCSDKDHSUIO6R` |
| Fee sponsor (an account, not a contract: the source of a passkey account's transactions) | `GDHEYYG3MIEPUI57XQJPQXTSQSHUWDIHHC23VGWY6V3RLVVYJQ5CLFRK` |

The transactions, from real trains to the contract upgrades, are listed in [docs/EVIDENCE.md](docs/EVIDENCE.md), and `pnpm judge` looks up every one.

## What was built during the hackathon

In early December I built a late-train market on another chain for a different event. No code from it is here; everything in this repo was written from 21 December 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Contains public sector information licensed under the Open Government Licence v3.0. Unofficial demo, not endorsed by National Rail or Network Rail.
