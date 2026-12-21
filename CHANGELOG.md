# Changelog

## Unreleased

- Soroban workspace, `hello` contract deployed to testnet, web page calling it, tests and CI.
- `escrow` contract: holds testnet USDC and pays it out, admin only. Deployed to testnet, 5 USDC deposited and 2 paid out.
- `event-oracle` contract and `event-oracle-interface` crate: two-reporter agreement, freshness guard, refusals recorded on chain, dispute window. 16 tests. Deployed to testnet and driven through agree, disagree, stale and future reads.
- `market` contract: pool as counterparty, record-based prices, per-market cap, LP shares, settlement pays winners in one call, cancelled trains refund. 21 tests including random play for solvency and a full market against network limits. Deployed to testnet; one check market went from stake to payout.
- `packages/rail-feed`: reads UK train arrivals from two independent sources behind one interface (`upcomingArrivals`, `arrival`): the Rail Data Marketplace staff board and the public Huxley 2 relay. Delay in seconds from Darwin's scheduled and actual times through Europe/London, midnight and clock changes handled; cancellations and trains terminated short told apart. Tests from trains recorded on 21 Dec 2026.
- `packages/keeper`: `pnpm keeper open | report --as a|b | settle | tick | loop | scan | rebuild | status | back`. Opens markets on real trains, each reporter reads only its own source, settles from the oracle. Retries on transient RPC faults without ever double-sending; state rebuildable from chain.
