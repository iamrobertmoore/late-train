# The market and its pool

Back to the [README](../README.md).

`contracts/market` lists a market on an oracle event: "will this train arrive 5 minutes or more after its scheduled time?" People back "late" or "on time" in USDC at a price fixed when they stake. The pool is the other side of every stake.

![The board on the morning of 26 Dec 2026: the 07:42 into Clapham Junction from Gatwick Airport has arrived ten minutes late. Its row changes to Late: paid $0.44. Prices have since moved from the board to each train's own page](img/backed-late-pays.gif)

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
- **Known limit: no minimum for a new provider.** `deposit` prices shares on what the pool holds and has no argument for the fewest shares you'd accept. In a pool that is almost empty, someone could send it USDC directly just before your deposit and leave you with fewer shares than you expected. The live pool isn't empty, and a version for real money would need that argument.
