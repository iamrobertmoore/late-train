# late-train-oracle-api

A small HTTP API that answers one question from the Late Train oracle on Stellar testnet: did this train run late? Each answer costs 0.01 testnet USDC, paid per call with [x402](https://developers.stellar.org/docs/build/agentic-payments/x402). There's no account and no API key. An agent with a Stellar key and some USDC can pay and read in one round trip.

It uses the official `@x402/stellar`, `@x402/core` and `@x402/express` packages and the public x402.org facilitator, which supports `stellar:testnet` and pays the settlement fee. The payment goes to the market's pool admin, `GA4JS4B2H6U4YUKZTBWASVI3MQC3DJQT5RKUMYFLP47TCRPIXQZAGMBW`.

## First paid call (testnet, 21 Dec 2026)

| What | ID |
|---|---|
| Payer (new agent key, funded with 0.3 USDC) | `GCOJGGZJIUQJT66X2UQRLYDNPO6OQU5H6FTT6IB72HK5YVX7WXOPXOKF` |
| 0.01 USDC paid for the check market's outcome, settled by the facilitator | [`f6963461...9909`](https://stellar.expert/explorer/testnet/tx/f696346135d63542453e559c4c13e734b2017573383196d8de84a6622f209909) |
| Same key asking about an event the oracle doesn't know: 404, not charged | balance unchanged at 0.29 USDC |

## The API

`GET /v1/late?subject=gb-rail:arr:<rid>:<CRS>` or `GET /v1/late?event=<64 hex>` (the event id is the SHA-256 of the subject). Optional `late_after` sets the line in seconds; the default is 300, the same five minutes the markets use.

Without payment it answers `402 Payment Required` with a `PAYMENT-REQUIRED` header: scheme `exact`, network `stellar:testnet`, amount `100000` (0.01 USDC at 7 decimals), asset testnet USDC. The client signs a Soroban auth entry for that transfer and retries with a `PAYMENT-SIGNATURE` header. Once paid:

```json
{
  "subject": "check:market:2026-12-21:1",
  "event_id": "af55862dfc8f11837bd9fa724ea1e960fa8405243caad1da6a6a1022b036dc69",
  "status": "Final",
  "final": true,
  "delay_seconds": 365,
  "cancelled": false,
  "late": true,
  "late_after_seconds": 300,
  "final_at": "2026-12-21T15:30:22.000Z",
  "answer": "arrived 365 s after schedule: late by the 300 s line",
  "reads": 2,
  "refusals": 0,
  "oracle": "CC72VZUDWJ4PSHMB6JQK4GPFKFJNFFM6YJ32QQXQJMK44GK5OU3ZWNRV",
  "network": "stellar:testnet"
}
```

The `PAYMENT-RESPONSE` header carries the settlement transaction hash.

You only pay for an answer. A malformed query gets a 400 before any payment is asked for. An unknown event (404) or a failed oracle read (502) is never settled, so the signed payment lapses unspent. `GET /` and `GET /health` are free.

## Run it locally

```sh
pnpm install
pnpm --filter late-train-oracle-api... build
node packages/oracle-api/dist/server.js     # http://localhost:4021
```

Pay for one answer with the client script. It reads the key from the environment and never prints it:

```sh
AGENT_SECRET="$(stellar keys secret agent-demo)" \
  node packages/oracle-api/dist/pay.js "check:market:2026-12-21:1"
```

The paying key needs a USDC trustline and a little testnet USDC. It doesn't need XLM for fees, because the facilitator pays them.

Tests (fake facilitator, fake oracle): `pnpm --filter late-train-oracle-api test`.

## Environment

| Variable | Default | Use |
|---|---|---|
| `PAY_TO` | pool admin above | Who is paid |
| `PRICE` | `$0.01` | Price per answer, in USDC |
| `FACILITATOR_URL` | `https://x402.org/facilitator` | Any x402 v2 facilitator that supports `stellar:testnet` |
| `ORACLE_ID` | `CC72VZUD...WNRV` | Event oracle contract |
| `RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban RPC |
| `X402_DISABLED` | unset | `1` serves answers free, for local development |
| `PORT` | `4021` | Local server only |
| `AGENT_SECRET`, `API_URL` | | For `pay.js`: the payer's testnet key, and the API's base URL |

## On Vercel

`api/index.js` exports the same Express app as a function, and `vercel.json` rewrites every path to it. Set the project's root directory to `packages/oracle-api`; the build runs from the workspace root so the oracle client builds first.
