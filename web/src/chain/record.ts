/**
 * Reads the record from testnet: the markets on both market contracts, the oracle event behind each,
 * every arrival-escrow deal, and the settlement transactions the RPC still holds.
 *
 * Markets, events and deals are read as contract storage, up to 200 entries per `getLedgerEntries` call, and
 * decoded with the generated clients' own contract specs. Settled markets never change, so those already in the
 * daily count (`lib/history.ts`) are not read again: the page reads what has been listed since. `recount()`
 * drops the daily count and reads every market from the contracts.
 */
import { Client as MarketClient } from "market-client";
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import { isOurs, type DealRecord } from "../lib/escrow";
import type { MarketRecord, OracleRecord } from "../lib/model";
import { decodeHistory, liveIds, mergeRecord, type History } from "../lib/history";
import { aggregateRecord, type ContractTag, type Feeds, type RecordMarket, type RecordSummary, type SettleTx } from "../lib/record";
import { dealKey, toDealRecord } from "./escrow";
import { eventBytes, readEntries, storageKey, sym, u64, udt } from "./ledger";
import { oracle, readOracleConfig, toMarketRecord, toOracleRecord } from "./reads";

const server = new rpc.Server(TESTNET.rpcUrl);

export const MARKET_CONTRACTS: Record<ContractTag, string> = { v2: CONTRACTS.market, v1: CONTRACTS.marketV1 };
const clients: Record<ContractTag, MarketClient> = {
  v2: new MarketClient({ contractId: CONTRACTS.market, ...TESTNET }),
  v1: new MarketClient({ contractId: CONTRACTS.marketV1, ...TESTNET }),
};

/** A ledger shortly before market v1 was deployed (21 Dec 2026): no event of ours is older. */
const FROM_LEDGER = 6_360_000;
/** How many deal ids to ask for at a time; the escrow has no count, so reading stops at the first gap. */
const DEAL_PROBE = 50;

const hexBytes = (hex: string) => xdr.ScVal.scvBytes(eventBytes(hex));

export interface RecordData {
  summary: RecordSummary;
  /** When this read finished, unix seconds. */
  readAt: number;
  /** The daily count this builds on. Absent after a recount: then every number came from the contracts just now. */
  countedTo?: number;
  /** Which feed reporter B read for the trains in the daily count. */
  feeds?: Feeds;
  /** Trains in the daily count, which are the lines of its CSV. */
  countedTrains?: number;
  /** Every settled train as a CSV, from the same daily count. */
  csv?: string;
}

/** The copy this build shipped with, and the branch the daily job writes to. */
const SHIPPED = "/";
const DAILY = "https://raw.githubusercontent.com/iamrobertmoore/late-train/data/";
/** Past this age the shipped copy is worth replacing. */
const DAY = 26 * 3600;
let history: History | undefined;
let csv: string | undefined;
let wanted = true;

async function historyAt(base: string): Promise<History | undefined> {
  const res = await fetch(`${base}history.json`, { signal: AbortSignal.timeout(4000) }).catch(() => undefined);
  if (!res?.ok) return undefined;
  return decodeHistory(await res.text().catch(() => ""), { v2: CONTRACTS.market, v1: CONTRACTS.marketV1, oracle: CONTRACTS.oracle });
}

async function loadHistory(): Promise<void> {
  const shipped = await historyAt(SHIPPED);
  const daily = !shipped || Date.now() / 1000 - shipped.asOf > DAY ? await historyAt(DAILY) : undefined;
  const newer = daily && (!shipped || daily.ledger > shipped.ledger);
  history = newer ? daily : shipped;
  csv = history && `${newer ? DAILY : SHIPPED}record.csv`;
}

const markets = new Map<string, RecordMarket>();
const events = new Map<string, OracleRecord>();
const deals = new Map<number, DealRecord>();
const settleTx = new Map<string, SettleTx>();
let tolerance: number | undefined;
let cursor: string | undefined;
let last: RecordData | undefined;
let running: Promise<RecordData> | undefined;

const settled = (m: MarketRecord) => m.status !== "Open";
const decided = (e: OracleRecord) => e.status === "Final";

async function readMarkets(tag: ContractTag): Promise<void> {
  const count = Number((await clients[tag].market_count()).result);
  const ids = liveIds(history, tag, count).filter((i) => {
    const known = markets.get(`${tag}:${i}`);
    return !known || !settled(known.market);
  });
  const vals = await readEntries(ids.map((i) => storageKey(MARKET_CONTRACTS[tag], "Market", u64(i))));
  vals.forEach((v, n) => {
    if (!v) return;
    const id = ids[n]!;
    markets.set(`${tag}:${id}`, { contract: tag, market: toMarketRecord(id, clients[tag].spec.scValToNative(v, udt("Market"))) });
  });
}

async function readDeals(): Promise<void> {
  for (let from = 0; from < 100_000; from += DEAL_PROBE) {
    const ids = Array.from({ length: DEAL_PROBE }, (_, i) => from + i).filter((i) => !deals.get(i)?.released);
    const vals = ids.length ? await readEntries(ids.map(dealKey)) : [];
    let gap = false;
    vals.forEach((v, n) => {
      if (v) deals.set(ids[n]!, toDealRecord(ids[n]!, v));
      else gap = true;
    });
    if (gap) return;
  }
}

async function readEvents(): Promise<void> {
  const want = new Set<string>();
  for (const r of markets.values()) want.add(r.market.event);
  for (const d of deals.values()) want.add(d.event);
  const ids = [...want].filter((h) => !events.has(h) || !decided(events.get(h)!));
  const vals = await readEntries(ids.map((h) => storageKey(CONTRACTS.oracle, "Event", hexBytes(h))));
  vals.forEach((v, n) => {
    if (v) events.set(ids[n]!, toOracleRecord(oracle.spec.scValToNative(v, udt("Event"))));
  });
}

/** The `settled` events of both market contracts, as far back as the RPC keeps them, then onward from the cursor. */
async function readSettles(): Promise<void> {
  const filters = [{ type: "contract" as const, contractIds: [CONTRACTS.market, CONTRACTS.marketV1], topics: [[sym("settled").toXDR("base64"), "*"]] }];
  const tagOf = (id: string): ContractTag => (id === CONTRACTS.marketV1 ? "v1" : "v2");
  for (let i = 0; i < 40; i++) {
    let r: rpc.Api.GetEventsResponse;
    if (cursor) r = await server.getEvents({ cursor, filters, limit: 200 });
    else {
      const health = await server.getHealth();
      const from = Math.max(history?.ledger ?? FROM_LEDGER, health.oldestLedger + 1);
      r = await server.getEvents({ startLedger: from, filters, limit: 200 });
    }
    for (const e of r.events) {
      const id = Number(e.topic[1] ? (scValToNative(e.topic[1]) as bigint) : -1);
      const contract = String(e.contractId?.contractId() ?? e.contractId ?? "");
      settleTx.set(`${tagOf(contract)}:${id}`, { hash: e.txHash, at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000) });
    }
    cursor = r.cursor;
    const reached = Number(BigInt(r.cursor.split("-")[0] ?? "0") >> 32n);
    if (r.events.length < 200 && reached >= r.latestLedger - 1) return;
  }
}

async function read(): Promise<RecordData> {
  if (wanted && !history) await loadHistory();
  tolerance ??= (await readOracleConfig()).tolerance;
  await Promise.all([readMarkets("v2"), readMarkets("v1"), readDeals()]);
  await readEvents();
  // Links are a bonus: a missing or slow event read never holds the record up.
  await readSettles().catch(() => undefined);
  const live = aggregateRecord({ markets: [...markets.values()], events, deals: [...deals.values()].filter((d) => isOurs(d, CONTRACTS)), settleTx, tolerance });
  last = {
    summary: history ? mergeRecord(history, live) : live,
    readAt: Math.floor(Date.now() / 1000),
    ...(history ? { countedTo: history.asOf, countedTrains: history.summary.trains, ...(history.feeds ? { feeds: history.feeds } : {}) } : {}),
    ...(csv ? { csv } : {}),
  };
  return last;
}

/** Reads every market from the contracts, ignoring the daily count. The answer should not change. */
export async function recount(): Promise<RecordData> {
  await running?.catch(() => undefined);
  // The daily count's transaction links are kept: the RPC forgets events after about a week.
  for (const r of history?.summary.rows ?? []) if (r.settleTx && !settleTx.has(r.key)) settleTx.set(r.key, r.settleTx);
  wanted = false;
  history = undefined;
  cursor = undefined;
  return loadRecord(0);
}

/** What `scripts/build-history.ts` writes down: everything read, before any merging. */
export const readings = { markets, events, settleTx };

/** The record, read again when the last read is older than `maxAgeMs`. Calls in flight are shared. */
export function loadRecord(maxAgeMs = 60_000): Promise<RecordData> {
  if (last && Date.now() / 1000 - last.readAt < maxAgeMs / 1000) return Promise.resolve(last);
  running ??= read().finally(() => (running = undefined));
  return running;
}

/** The last record read, if any, without reading. */
export function cachedRecord(): RecordData | undefined {
  return last;
}
