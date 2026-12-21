# Late Train

Back a real train to run late. When it arrives, the contract pays you in USDC, in the same minute, from a feed it double-checks.

Late Train is an event market on Stellar testnet. Its oracle settles each market from National Rail's live feed, and only writes an outcome when two independent reads agree and the data is fresh. UK trains are the first feed.

> Testnet demonstration. Not a regulated product or a financial service.

## Status

Day one of the build (21 Dec 2026). What runs today:

- The guarded oracle: an `event-oracle` contract and an `event-oracle-interface` crate other contracts can build on (below), with `arrival-escrow` as a worked example.
- The `market` contract, with a pool as the counterparty to every stake (below). A check market has gone from stake to payout on testnet.
- The site (`web/`): a departure board of open markets read live from testnet, a market page with the oracle's reads, and a pool page. A throwaway test account can back a train and add liquidity.
- Agent access (`packages/mcp`, `packages/oracle-api`): an MCP server for the market, and an oracle read API paid per call over x402 (below).
- Tests and CI. Toolchain checks (`hello`, `escrow`) from the first hour are kept.

Next: the oracle writers and market opener on a schedule, and passkey sign-in. This README says only what runs.

## The oracle

`contracts/event-oracle` writes an outcome only when every reporter has a fresh read in and the reads agree. Each reporter reads its own source. A read that is stale, from the future or from before the event is refused, and the refusal is recorded on chain. When reads disagree, all of them are cleared and the event stays open for the next round. An event can ask for a dispute window; until it passes, consumers see nothing.

Other contracts depend only on `contracts/event-oracle-interface`. `contracts/arrival-escrow` is a worked example: a sender locks tokens for someone ("pay the courier if the 14:04 arrives within 10 minutes") and `release` pays them or refunds the sender from the oracle's final outcome. It is about 100 lines and imports nothing from the oracle itself.

The interface follows the shape of SEP-40 (`outcome(event) -> Option<EventData>`, `decimals()`). A train's arrival is not a price, so the 2026 price oracles do not fit. The interface keeps the same read-and-check-staleness style instead.

## The market and its pool

`contracts/market` lists a market on an oracle event: "will this train arrive 5 minutes or more after its scheduled time?" People back "late" or "on time" in USDC at a price fixed when they stake. The pool is the other side of every stake.

- **Price.** Each route has a punctuality record in the contract that updates whenever one of its markets settles. The price of "late" is `(late + 1) / (total + 2)` plus the pool's margin, between 2% and 98%. Records can be seeded from published history.
- **Exposure cap.** A stake that would let the pool lose more than `cap_bps` of its value on one market is refused.
- **Liquidity.** Providers deposit for shares and withdraw at the pool's value. Anything an open market could still owe stays in the pool.
- **Settlement.** `settle` reads the oracle through the interface crate only, and pays every winner in the same call. A cancelled train refunds every stake. A full market (50 positions) settles in one transaction; a test measures it against testnet's limits.

## For agents

`packages/mcp` is an MCP server (stdio). An agent can list markets, read one market with each reporter's read and the refusals logged on chain, read the pool, get the prices a route would list at, and back a market. `back` runs on testnet only, signs with a key the operator supplies, and caps a stake at 1 USDC.

`packages/oracle-api` answers "did this train run late?" from the oracle contract, for 0.01 testnet USDC a call, paid over x402. A bad request or an unknown event is never charged. Each package README shows how to run it.

## How to run

Needs Node 22+, pnpm, and Rust with the `wasm32v1-none` target. The site needs no environment variables to read the board.

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173. Contract tests: `cargo test`. Everything else: `pnpm test`.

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
| `market` (pool: 5% margin, 10% cap per market) | `CB3UFFLOOYUNLLBOVWPAP6VEBDOKZDKBBM34BZPYMY75NX6B674N3OI3` |
| Pool: LP deposits 10 USDC | [`6d0e44a1...e95b`](https://stellar.expert/explorer/testnet/tx/6d0e44a106135adcb5a7ea43c0e20e37c44118d15adae922e70e1c114870e95b) |
| Check market listed (not a real train) | [`3558d919...8429`](https://stellar.expert/explorer/testnet/tx/3558d919dc1bbd2fcd57bff6b9e602be6ae1b579e5b9c6138648543a3c2d8429) |
| Backed late: 1 USDC at 0.525, pays 1.9047619 | [`bf8dde37...2d96`](https://stellar.expert/explorer/testnet/tx/bf8dde375264991d11d5b74dbacff2f1efb8abc7cf5eb5feebe44f9001592d96) |
| Reporters agree (372 s and 365 s late) | [`7e85e161...4533`](https://stellar.expert/explorer/testnet/tx/7e85e161791243dd2ad8337a1335547f45c8782b1a708bc6f16991436eb94533) |
| Settled late, winner paid in the same call | [`16543492...740a`](https://stellar.expert/explorer/testnet/tx/16543492dda68e014f72b2a21ec3939e0180028b3488cb99a8e6e3c775dd740a) |
| `arrival-escrow` (example oracle consumer) | `CBZ3B2Z5XINTNRHCEZZF7KLV3PYPUXVQKTIVLFTIV6KFYJPD77UMPDXC` |
| Escrow: 0.1 USDC locked on a check event | [`69b82e6d...6beb0`](https://stellar.expert/explorer/testnet/tx/69b82e6d1314748215e9d265e724712610e2528ec373bd09ca4f28200cf6beb0) |
| Escrow: released to the recipient (240 s and 250 s, within 600 s) | [`3a778c07...99e2`](https://stellar.expert/explorer/testnet/tx/3a778c0789aee4cf7c7e99bdfc2da31b23d85bf639515c1898f1b4a0544099e2) |
| x402: an agent pays 0.01 USDC for one oracle read | [`f6963461...9909`](https://stellar.expert/explorer/testnet/tx/f696346135d63542453e559c4c13e734b2017573383196d8de84a6622f209909) |
| First `hello` invoke | [`f0f0effa...c364`](https://stellar.expert/explorer/testnet/tx/f0f0effa9fbec1c6a3759dd259ebb75c37f97fdc73566580885d9b6c1e26c364) |

## What was built during the hackathon

Everything in this repository, starting 21 Dec 2026. The commit history shows each step.

## Licence

MIT. Rail data: Powered by National Rail Enquiries. Unofficial demo, not endorsed by National Rail.
