# Late Train

Back a real train to run late. When it arrives, the contract pays you in USDC, in the same minute, from a feed it double-checks.

Late Train is an event market on Stellar testnet. Its oracle settles each market from National Rail's live feed, and only writes an outcome when two independent reads agree and the data is fresh. UK trains are the first feed.

> Testnet demonstration. Not a regulated product or a financial service.

## Status

Day one of the build (21 Dec 2026). What exists today:

- A Soroban workspace with a `hello` contract, deployed to testnet as a toolchain check.
- A web page that calls it through generated TypeScript bindings.
- An `escrow` contract that holds testnet USDC and pays it out, as a check before the market contracts.
- Tests and CI.

The oracle, market and pool contracts come next. This README says only what runs.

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
| First `hello` invoke | [`f0f0effa...c364`](https://stellar.expert/explorer/testnet/tx/f0f0effa9fbec1c6a3759dd259ebb75c37f97fdc73566580885d9b6c1e26c364) |

## What was built during the hackathon

Everything in this repository, starting 21 Dec 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Unofficial demo, not endorsed by National Rail.
