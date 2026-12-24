# late-train-mcp

An MCP server that lets an AI agent use the Late Train market on Stellar testnet. It can list markets, read the oracle's reads and refusals, check the pool, look up a train's final outcome, quote a route, and back a side with a small testnet stake.

Every read is a contract simulation, so nothing is signed. Only `back` sends a transaction.

## Tools

| Tool | What it returns |
|---|---|
| `list_markets` | Markets, newest first: label, route, status, closing time, price of "late" and "on time", what 1 USDC pays out on each side, amount staked, outcome once settled. `open_only` and `limit` filter it. |
| `market` | One market with its oracle event: each reporter's read, whether the fresh reads agree right now, the refusals recorded on chain (stale, future, early, disagreeing) and the final outcome. |
| `pool` | Pool value, what open markets hold back, LP shares, margin, per-market loss cap. Give `address` to see one provider's shares. |
| `oracle_outcome` | The final outcome of one event, by `subject` (`gb-rail:arr:<rid>:<CRS>`) or `event_id` (hex SHA-256 of the subject): seconds late, or that the train didn't run. |
| `quote` | The prices a new market on a route would list at, and the route's punctuality record. |
| `back` | Stakes testnet USDC on `late` or `on_time`. `dry_run: true` simulates and shows the payout without sending. |

## Limits on `back`

- Testnet only. If the network passphrase isn't testnet's, `back` refuses before it reads the key.
- At most 1 USDC per call. The cap is in code, not in the environment.
- It checks that the market is open, the stake meets the contract's minimum and the account holds enough USDC, then simulates before it signs.
- The key comes from `LATE_TRAIN_SECRET`. It's never logged, and it's scrubbed from any error the tool returns.

## Run it

```sh
pnpm install
pnpm --filter late-train-mcp... build
node packages/mcp/dist/index.js        # stdio; logs go to stderr
```

Smoke test against testnet (spawns the server and calls every read tool through the SDK client):

```sh
pnpm --filter late-train-mcp smoke
```

Unit tests, with a fake chain: `pnpm --filter late-train-mcp test`.

## Environment

| Variable | Default | Use |
|---|---|---|
| `LATE_TRAIN_SECRET` | unset | Testnet secret key `back` signs with. Without it, `back` refuses and the read tools still work. |
| `LATE_TRAIN_RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban RPC |
| `LATE_TRAIN_MARKET_ID` | `CAOBLTO4...TWVF` | Market contract |
| `LATE_TRAIN_ORACLE_ID` | `CC72VZUD...WNRV` | Event oracle contract |
| `LATE_TRAIN_USDC_ID` | `CBIELTK6...DAMA` | Testnet USDC (7 decimals) |
| `LATE_TRAIN_NETWORK_PASSPHRASE` | testnet | Anything else turns `back` off |

## Client config

Claude Desktop, Claude Code or any MCP client that runs stdio servers:

```json
{
  "mcpServers": {
    "late-train": {
      "command": "node",
      "args": ["/absolute/path/to/repo/packages/mcp/dist/index.js"],
      "env": { "LATE_TRAIN_SECRET": "S...your testnet key..." }
    }
  }
}
```

Leave `env` out for a read-only agent. With the Stellar CLI you can make a funded testnet key with `stellar keys generate my-agent --network testnet --fund` and read it back with `stellar keys secret my-agent`. To stake, it also needs a USDC trustline (`stellar tx new change-trust --line USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) and some testnet USDC.
