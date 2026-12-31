# keeper

The keeper runs Late Train's markets on testnet. It opens markets on real UK trains, sends
each train's arrival to the oracle from two reporters, and settles markets once the oracle's
outcome is final.

The train data comes from `packages/rail-feed`. Each reporter has its own key and its own source:

- **Reporter A reads Darwin**, National Rail's live feed, through Rail Data Marketplace, "Live
  Departure Board - Staff Version" (needs a key).
- **Reporter B reads TRUST**, Network Rail's own train movement system, when the `TRUST_*`
  settings below are all present. TRUST is a separate system and does not pass through Darwin.
  The two do share trackside signalling data further up.

B has a backup: the public Huxley 2 relay of Darwin at `national-rail-api.davwheat.dev` (no key,
run by someone else on other servers). B reads the relay instead of TRUST when TRUST cannot be
read (for example no message for two minutes), or when TRUST still has no arrival or
cancellation 15 minutes after the train was due. With any `TRUST_*` setting missing, B reads only
the relay.

**When B falls back to the relay, both reads come from the same data, Darwin.** Two matching reads
then guard against a broken key, server or parser, but not against Darwin being wrong. The log
names the source of every read sent, and `keeper sources` lists it for every settled market.
Until 22 Dec 2026 (11:13 UTC) B read only the relay.

The oracle writes an outcome only when both reads are fresh and agree.

## Run it

Needs Node 24 (it runs the TypeScript directly) and pnpm.

```sh
pnpm install
pnpm build:clients
export RDM_BOARD_URL=... RDM_BOARD_KEY=...   # Darwin, for reporter A
pnpm keeper scan        # what open would pick now, opens nothing
pnpm keeper tick        # everything the loop does, once
pnpm keeper loop        # tick every 60 s until stopped
```

To leave it running: `nohup node packages/keeper/src/cli.ts loop >> .keeper/loop.log 2>&1 &`.
It prints its PID on the first line of the log. Stop it with `kill <pid>`: it finishes the
tick in progress first. Even a hard stop is safe: a listing it had signed is found again by
its hash on the next run, and everything else is on chain or in the state file.

## Commands

| Command | What it does |
|---|---|
| `open [--max 6] [--later 8]` | Keeps up to `--max` markets taking stakes on trains due soon, and up to `--later` on trains due hours ahead (see "Trains hours ahead"). For the first, picks trains due 10 to 40 minutes from now at a fixed set of large stations (`--stations` to change it), one per route, none that join or divide, and only trains that both the marketplace and the relay know. For each: oracle `open` with subject `gb-rail:arr:<rid>:<CRS>`, `not_before` 15 minutes before the scheduled arrival and no dispute window; then, if the route has no record on the market contract yet, `seed_route` with its operator's published punctuality (see "Where prices start"); then market `list` with route `<origin>-<station>`, a label such as "16:15 Leicester from London St Pancras (Intl)", staking closing 2 minutes before the scheduled arrival, and "late" meaning 300 seconds or more. |
| `report --as a` / `--as b` | For every open market whose scheduled arrival has passed, reads that reporter's source only (for B, TRUST or its backup as above). If the train has arrived it reports the delay in seconds (actual minus scheduled arrival, negative when early); if it was cancelled or will not call there it reports VOID (`-170141183460469231731687303715884105728`, i128::MIN). `observed_at` is the time the source answered. A read already on chain with the same value is left until it nears the oracle's 180 s freshness limit, then refreshed. A train with no outcome 6 hours after its scheduled arrival is no longer read. |
| `open --dry-run [--max 6] [--later 8]` | Plans up to `--max` and `--later` trains as `open` would, whatever is already open: for each, the route's record, the seed it would send and the prices the listing would fix. The seed is simulated as the admin but nothing is sent and no state file is written. |
| `settle` | Settles every market whose oracle outcome is final. Winners are paid in the settle transaction. |
| `tick [--max 6] [--later 8]` | Once: close early, open, `report --as a`, `report --as b`, `settle`, release pay-on-arrival deals whose event is decided, then open later trains. A step that fails is logged and the rest go on. |
| `loop [--interval 60] [--max 6] [--later 8]` | `tick` every 60 seconds. |
| `scan [--max 6] [--later 8]` | Shows what `open` would pick now. Sends nothing. |
| `rebuild` | Rebuilds the state file from chain (`market_count`, `market(i)` and each market's oracle subject). |
| `status` | Lists the markets in the state file. |
| `stats [--json]` | Totals for the current market contract, read from chain only: markets listed, open, settled late, settled on time, void (the train did not run) and expired; total staked; reads the oracle refused across those events; and, of the decided events, how many had two identical reads and how many differed but stayed inside the oracle's tolerance. `--json` prints the same as JSON on stdout (log lines go to stderr). |
| `sources --out <file.csv> [--log <file>]` | Writes `contract,market,reporter_a,reporter_b` for every settled market: the feed behind the read that counted for each reporter, `darwin` (marketplace), `darwin-relay` (relay) or `trust`. It reads the state file (`KEEPER_STATE`), and the keeper's log for reads the file does not have. A market whose sources neither gives is left out and named; one refunded with no outcome has no read that counted and is only tallied. Prints the totals by reporter B's feed. Sends nothing. |
| `back <market> <late\|on-time> <usdc>` | Stakes testnet USDC on a market, from identity `treasury` (or `BACKER_SECRET`). For demos. |

## Environment

| Variable | Used for |
|---|---|
| `ADMIN_SECRET` | Opens oracle events, lists and settles markets (identity `deployer`). |
| `REPORTER_A_SECRET` | Reporter A (identity `reporter-a`). |
| `REPORTER_B_SECRET` | Reporter B (identity `reporter-b`). |
| `BACKER_SECRET` | `keeper back` only (identity `treasury`). |
| `RDM_BOARD_URL`, `RDM_BOARD_KEY` | Darwin through the marketplace: reporter A, finding trains, and early closing. The key is sent as the `x-apikey` header and never logged. |
| `TRUST_BROKER`, `TRUST_TOPIC`, `TRUST_GROUP`, `TRUST_USERNAME`, `TRUST_PASSWORD` | TRUST, for reporter B. All five or none: with any missing, B reads only the relay. One keeper at a time can read the feed with one subscription. |
| `RELAY_URL` | Reporter B's backup and the check before listing, if not the public relay. |
| `KEEPER_MAX_OPEN_XLM` | Opens no train while an oracle event costs more than this many XLM. Default 40. |
| `KEEPER_STATE` | State file path. Default `.keeper/testnet.json` (git-ignored). |
| `ST_BIN` | Optional. A Stellar CLI to ask for a secret that is not set, for example `stellar`. Without it a missing secret is an error. |

Secrets are read when a command needs them, from the variable or else from `ST_BIN`
(`stellar keys secret <identity>`). They are kept in memory only, never written to disk and
never printed. `.env.example` lists the names.

Contract ids and the RPC URL come from `deployments/testnet.json`.

## Trains hours ahead

A train due in 20 minutes is too soon to plan a deposit around, so the keeper also keeps up to
`--later` markets (8 unless told otherwise, 0 for none) on trains due 2 to 26 hours from now, so
someone can ask for a deposit the day before.

- **Counted apart.** `--max` counts open markets on trains due within 40 minutes, `--later` those
  due after that. A later train becomes a near one when it gets there. A route may have one
  market in each group, but one train never has two.
- **Spread out.** The 2 to 26 hours are cut into as many equal parts as markets wanted. The next
  train comes from the part with the fewest, then the station with the fewest, then it is the
  soonest.
- **Lunch and dinner at one station.** Four more places go to trains into East Croydon due 11:30 to
  14:30 or 17:00 to 21:00, today or tomorrow. A restaurant's link names a station and a time, and with
  26 stations sharing eight places there was often no train that fitted one.
- **Few feed calls.** It searches at most every 10 minutes and only when there is room: one
  station's board for each 90 minutes of the window, and at most three rounds of that (48 boards).
  When no train runs that far ahead, it logs nothing.
- **Same checks as any other train.** TRUST is not asked, as it only knows a train once it is
  activated, not long before it runs.
- **Last in each tick**, and stopped after a minute, so it holds up no report or settlement.

## Closing early

Prices are fixed at listing. When a train's own forecast then says it will be 3 minutes late or
more, or it is cancelled or has already arrived, the keeper calls `close` on its market: no new
stakes, while those already placed keep their price and settle as usual. It checks trains due
within the hour on every tick, and later ones every 10 minutes. A train already forecast 3 minutes
late is not listed at all.

## Where prices start

The market contract prices "late" from a route's own record, `(late + 1) / (total + 2)`
plus the pool's margin. A route with no record would list at 50/50 plus margin ($0.525 and
$0.525 for a stake that pays $1), whatever the train. So before a route's first listing the
keeper seeds its record (`seed_route`, admin only, once per route) with a small prior taken
from the operator's published punctuality.

- **Source:** ORR (Office of Rail and Road) data portal, Table 3133 "Train punctuality at
  recorded station stops by operator", quarterly data to September 2026, published 10 December
  2026 ([page](https://dataportal.orr.gov.uk/statistics/performance/passenger-rail-performance/table-3133-train-punctuality-at-recorded-station-stops-by-operator/)).
  It gives, per operator, the share of recorded station stops reached within 59 seconds,
  within 3 minutes and within 15 minutes. It counts intermediate stops, which is what these
  markets measure, and uses the same thresholds for every operator. (PPM, Table 3113, counts
  the final destination only and uses 10 minutes for long distance operators, so it is
  recorded in the data file as a cross-check only.)
- **Late share:** a market's "late" is 5 minutes or more. The table has no 5 minute column, so
  the keeper takes a straight line between the 3 and 15 minute figures:
  `within5 = within3 + (within15 - within3) * 2/12`, late share `= 1 - within5`. Most delayed
  trains are only a little late, so the line slightly overstates the late share.
- **Period:** the moving annual average (four quarters to September 2026), to smooth out the
  season. Lumo (West Coast) started in May 2026 and has no annual figure, so its quarter is used.
- **Prior:** `late = round(lateShare * 20)` of `total = 20`. That is worth 20 trains, so a
  route's own settled markets take over quickly.
- **Operator:** Darwin's operator code first (for example `XC`, `LM`, `GR`; `TL`, `GN`, `SN` and
  `GX` are all Greater Thameslink Railway), then the operator name. An operator not in the
  table gets the Great Britain figure (14.0% 5+ minutes late, prior 3 of 20).

All of it is in [`data/operator-punctuality.json`](data/operator-punctuality.json): the table,
file URL, period and publication date, the method, and per operator the figures as published,
the late share and the prior. A few results (prior, then the price "late" and "on time" list at
with the 5% margin):

| Operator | 5+ min late | Prior | Late | On time |
|---|---|---|---|---|
| Merseyrail | 7.4% | 1 of 20 | $0.095 | $0.955 |
| Greater Thameslink Railway | 14.4% | 3 of 20 | $0.191 | $0.859 |
| East Midlands Railway | 21.9% | 4 of 20 | $0.238 | $0.811 |
| London North Eastern Railway | 28.3% | 6 of 20 | $0.334 | $0.716 |
| CrossCountry | 31.9% | 6 of 20 | $0.334 | $0.716 |
| Avanti West Coast | 39.7% | 8 of 20 | $0.429 | $0.621 |

A route that already has a record (every route listed before seeding existed) keeps it; the
contract allows a seed only before the first record.

## How the reads work

The marketplace subscription has departure boards only, and a board with calling points
stops at 10 trains. So the marketplace source reads a station's own departure board: every train that
calls there and goes on is listed with its scheduled, expected and actual arrival at that
station, to the second. That is why the keeper only opens markets on trains that continue
past the station. The relay looks a train up by its RID. TRUST is a stream of messages, so B
keeps the arrivals and cancellations at the watched stations as they come in, and matches a
train by the timetable UID inside its RID, or else by headcode, day, station and due time. TRUST
times are whole minutes.

One case needs care. A train terminated short at the station shows on that station's
departure board as cancelled, with no arrival time, though it did arrive. Reporter A then
checks the board at the train's origin, whose list of later stops says which it was.

The oracle refuses a read time later than the ledger's clock. Right after a read the latest
ledger can still be a few seconds behind, so the keeper simulates first and, if the
simulation says "from the future", waits a few seconds and tries again rather than send a
read that would be refused.

## Faults

Simulations and sends are retried with backoff on transient RPC faults (`-32004` preflight
queue full, timeouts, connection resets, `TRY_AGAIN_LATER`). A signed transaction is only
ever re-sent as the same envelope, which can land once, so a retry never lists a market
twice or doubles a report. If an oracle event was opened but its market listing never
confirmed, the next `open` checks the newest markets on chain and lists it only if it is
not there. A source that errors is logged and skipped for that tick; the other reporter
carries on.

Rail data: Powered by National Rail Enquiries.
