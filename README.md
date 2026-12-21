# Late Train

Back a real train to run late. When it arrives, the contract pays you in USDC, in the same minute, from a feed it double-checks.

Late Train is an event market on Stellar testnet. Its oracle settles each market from National Rail's live feed, and only writes an outcome when two independent reads agree and the data is fresh. UK trains are the first feed.

> Testnet demonstration. Not a regulated product or a financial service.

## Status

Day one of the build (21 Dec 2026). What exists today:

- A Soroban workspace with a `hello` contract, deployed to testnet as a toolchain check.
- A web page that calls it through generated TypeScript bindings.
- An `escrow` contract that holds testnet USDC and pays it out, as a check before the market contracts.
- The guarded oracle: an `event-oracle` contract and an `event-oracle-interface` crate other contracts can build on (below).
- Tests and CI.

The market and pool contracts come next. This README says only what runs.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. A read that is stale, from the future or from before the event is refused, and the refusal is recorded on chain. When reads disagree, all of them are cleared and the event stays open for the next round. An event can ask for a dispute window; until it passes, consumers see nothing.

Other contracts depend only on `contracts/event-oracle-interface`, which follows the shape of SEP-40 (`outcome(event) -> Option<EventData>`, `decimals()`). A train's arrival is not a price, so the 2026 price oracles do not fit. The interface keeps the same read-and-check-staleness style instead.

## How to run

Needs Node 22+, pnpm, and Rust with the `wasm32v1-none` target. No environment variables yet.

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173 and press "Call contract". Contract tests: `cargo test`.

## On-chain evidence (testnet)

| What | ID |
|---|---|
| `hello` contract | `CDOO25M3NPBUHLYKXRFBYMJGCEV3PWETENSO42KLAXQDCQYKYQRF4PJX` |
| `escrow` contract (testnet USDC) | `CDCJ7BFE374FHZWBTQYFY3U7O7354EVG6CNYCT2SMVUTKC4FGPGZNEC3` |
| Escrow deposit, 5 USDC | [`60a27d1d...2884`](https://stellar.expert/explorer/testnet/tx/60a27d1d2f15c1211f65723a234ac4ee49b3f0872b59b646680b1d4b8b9d2884) |
| Escrow payout, 2 USDC | [`7f0f7865...7097`](https://stellar.expert/explorer/testnet/tx/7f0f786542d414adde75fce764c6836e78be388242a87109bcd9fece68417097) |
| Testnet USDC (Circle) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| `event-oracle` (two reporters, 180 s freshness, 60 s tolerance) | `CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV` |
| Oracle: reads disagree, refused | [`45463254...a4fd`](https://stellar.expert/explorer/testnet/tx/454632547e976027ed6b4c8ae0812035dd04536e35bb6300e5f99a7bbaada4fd) |
| Oracle: reads agree, decided | [`bb18a1d1...fe5d`](https://stellar.expert/explorer/testnet/tx/bb18a1d115b3fc3be0f934618158854d9b105c2504ad82ee51359869b0bcfe5d) |
| Oracle: stale read, refused | [`8e6db15d...aa1e`](https://stellar.expert/explorer/testnet/tx/8e6db15da6fa483f6033e0b5f60cfe5a40efe1f05455c085457772448fd5aa1e) |
| Oracle: read from the future, refused | [`7a627605...98b3`](https://stellar.expert/explorer/testnet/tx/7a6276058121641bd2b703df46d0f2d0a64db2cd0f08040c0914fc69d34e98b3) |
| First `hello` invoke | [`f0f0effa...c364`](https://stellar.expert/explorer/testnet/tx/f0f0effa9fbec1c6a3759dd259ebb75c37f97fdc73566580885d9b6c1e26c364) |

## What was built during the hackathon

Everything in this repository, starting 21 Dec 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Unofficial demo, not endorsed by National Rail.
