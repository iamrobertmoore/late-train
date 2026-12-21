# Changelog

## Unreleased

- Soroban workspace, `hello` contract deployed to testnet, web page calling it, tests and CI.
- `escrow` contract: holds testnet USDC and pays it out, admin only. Deployed to testnet, 5 USDC deposited and 2 paid out.
- `event-oracle` contract and `event-oracle-interface` crate: two-reporter agreement, freshness guard, refusals recorded on chain, dispute window. 16 tests. Deployed to testnet and driven through agree, disagree, stale and future reads.
- `market` contract: pool as counterparty, record-based prices, per-market cap, LP shares, settlement pays winners in one call, cancelled trains refund. 21 tests including random play for solvency and a full market against network limits. Deployed to testnet; one check market went from stake to payout.
- `arrival-escrow`: example consumer of the oracle through the interface crate only (pay on arrival within a delay, refund otherwise). 5 tests. Deployed to testnet; one deal locked and released.
- `packages/mcp`: MCP server (stdio) so an AI agent can use the market: `list_markets`, `market` (oracle reads, agreement, refusals), `pool`, `oracle_outcome`, `quote`, and `back`, which signs with the operator's testnet key, refuses any other network and caps stakes at 1 USDC. 26 tests with a fake chain; a smoke run calls every read tool on testnet through the SDK client.
- `packages/oracle-api`: "did train X run late?" over HTTP, paid per call with x402 on Stellar testnet (0.01 USDC to the pool admin, x402.org facilitator). Unknown events and bad requests are never charged. Runs locally and as a Vercel function. 17 tests. First paid call settled on testnet: `f696346135d63542453e559c4c13e734b2017573383196d8de84a6622f209909`.
