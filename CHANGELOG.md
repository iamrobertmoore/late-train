# Changelog

## Unreleased

- Soroban workspace, `hello` contract deployed to testnet, web page calling it, tests and CI.
- `escrow` contract: holds testnet USDC and pays it out, admin only. Deployed to testnet, 5 USDC deposited and 2 paid out.
- `event-oracle` contract and `event-oracle-interface` crate: two-reporter agreement, freshness guard, refusals recorded on chain, dispute window. 16 tests. Deployed to testnet and driven through agree, disagree, stale and future reads.
