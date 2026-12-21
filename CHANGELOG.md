# Changelog

## Unreleased

- Soroban workspace, `hello` contract deployed to testnet, web page calling it, tests and CI.
- `escrow` contract: holds testnet USDC and pays it out, admin only. Deployed to testnet, 5 USDC deposited and 2 paid out.
- `event-oracle` contract and `event-oracle-interface` crate: two-reporter agreement, freshness guard, refusals recorded on chain, dispute window. 16 tests. Deployed to testnet and driven through agree, disagree, stale and future reads.
- `market` contract: pool as counterparty, record-based prices, per-market cap, LP shares, settlement pays winners in one call, cancelled trains refund. 21 tests including random play for solvency and a full market against network limits. Deployed to testnet; one check market went from stake to payout.
- `arrival-escrow`: example consumer of the oracle through the interface crate only (pay on arrival within a delay, refund otherwise). 5 tests. Deployed to testnet; one deal locked and released.
