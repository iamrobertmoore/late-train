/**
 * Reads the record from testnet: every market on both market contracts, the oracle event behind each,
 * every arrival-escrow deal, and the settlement transactions the RPC still holds. No server, no keeper state.
 *
 * About a hundred markets would be a hundred simulations, so the markets, events and deals are read as
 * contract storage instead, up to 200 entries per `getLedgerEntries` call, and decoded with the generated
 * clients' own contract specs. Settled markets and decided events never change, so they are read once and
 * kept; a refresh reads only what was still open, plus any new market.
 */
import { Client as MarketClient } from "market-client";
import { Address, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import type { DealRecord } from "../lib/escrow";
import type { MarketRecord, OracleRecord } from "../lib/model";
import { aggregateRecord, type ContractTag, type RecordMarket, type RecordSummary, type SettleTx } from "../lib/record";
import { escrow, eventBytes, toDealRecord } from "./escrow";
import archive from "./settle-archive.json";
import { oracle, readOracleConfig, toMarketRecord, toOracleRecord } from "./reads";

const server = new rpc.Server(TESTNET.rpcUrl);

export const MARKET_CONTRACTS: Record<ContractTag, string> = { v2: CONTRACTS.market, v1: CONTRACTS.marketV1 };
const clients: Record<ContractTag, MarketClient> = {
  v2: new MarketClient({ contractId: CONTRACTS.market, ...TESTNET }),
  v1: new MarketClient({ contractId: CONTRACTS.marketV1, ...TESTNET }),
};

/** A ledger shortly before market v1 was deployed (21 Dec 2026): no event of ours is older. */
const FROM_LEDGER = 6_360_000;
/** The RPC answers at most 200 keys per `getLedgerEntries`. */
const BATCH = 200;
/** How many deal ids to ask for at a time; the escrow has no count, so reading stops at the first gap. */
const DEAL_PROBE = 50;

const udt = (name: string) => xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name }));
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: "u64" });
const hexBytes = (hex: string) => xdr.ScVal.scvBytes(eventBytes(hex));

function storageKey(contract: string, key: xdr.ScVal): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent() }),
  );
}

/** The stored value for each key, in order; undefined where nothing is stored. */
async function readEntries(keys: xdr.LedgerKey[]): Promise<(xdr.ScVal | undefined)[]> {
  const found = new Map<string, xdr.ScVal>();
  for (let i = 0; i < keys.length; i += BATCH) {
    const r = await server.getLedgerEntries(...keys.slice(i, i + BATCH));
    for (const e of r.entries) found.set(e.key.toXDR("base64"), e.val.contractData().val());
  }
  return keys.map((k) => found.get(k.toXDR("base64")));
}

export interface RecordData {
  summary: RecordSummary;
  /** When this read finished, unix seconds. */
  readAt: number;
  /** The oldest ledger the RPC still holds events for: settle links reach back only this far. */
  eventsFrom?: number;
}

const markets = new Map<string, RecordMarket>();
const events = new Map<string, OracleRecord>();
const deals = new Map<number, DealRecord>();
// Settle transactions the keeper recorded, for rows older than the RPC's event window. Live events override them.
const settleTx = new Map<string, SettleTx>(Object.entries(archive as Record<string, string>).map(([k, hash]) => [k, { hash }]));
let tolerance: number | undefined;
let cursor: string | undefined;
let eventsFrom: number | undefined;
let last: RecordData | undefined;
let running: Promise<RecordData> | undefined;

const settled = (m: MarketRecord) => m.status !== "Open";
const decided = (e: OracleRecord) => e.status === "Final";

async function readMarkets(tag: ContractTag): Promise<void> {
  const count = Number((await clients[tag].market_count()).result);
  const ids = Array.from({ length: count }, (_, i) => i).filter((i) => {
    const known = markets.get(`${tag}:${i}`);
    return !known || !settled(known.market);
  });
  const vals = await readEntries(ids.map((i) => storageKey(MARKET_CONTRACTS[tag], xdr.ScVal.scvVec([sym("Market"), u64(i)]))));
  vals.forEach((v, n) => {
    if (!v) return;
    const id = ids[n]!;
    markets.set(`${tag}:${id}`, { contract: tag, market: toMarketRecord(id, clients[tag].spec.scValToNative(v, udt("Market"))) });
  });
}

async function readDeals(): Promise<void> {
  for (let from = 0; from < 100_000; from += DEAL_PROBE) {
    const ids = Array.from({ length: DEAL_PROBE }, (_, i) => from + i).filter((i) => !deals.get(i)?.released);
    const vals = ids.length ? await readEntries(ids.map((i) => storageKey(CONTRACTS.escrow, xdr.ScVal.scvVec([sym("Deal"), u64(i)])))) : [];
    let gap = false;
    vals.forEach((v, n) => {
      if (v) deals.set(ids[n]!, toDealRecord(ids[n]!, escrow.spec.scValToNative(v, udt("Deal"))));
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
  const vals = await readEntries(ids.map((h) => storageKey(CONTRACTS.oracle, xdr.ScVal.scvVec([sym("Event"), hexBytes(h)]))));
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
      eventsFrom = Math.max(FROM_LEDGER, health.oldestLedger + 1);
      r = await server.getEvents({ startLedger: eventsFrom, filters, limit: 200 });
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
  tolerance ??= (await readOracleConfig()).tolerance;
  await Promise.all([readMarkets("v2"), readMarkets("v1"), readDeals()]);
  await readEvents();
  // Links are a bonus: a missing or slow event read never holds the record up.
  await readSettles().catch(() => undefined);
  const summary = aggregateRecord({ markets: [...markets.values()], events, deals: [...deals.values()], settleTx, tolerance });
  last = { summary, readAt: Math.floor(Date.now() / 1000), ...(eventsFrom !== undefined ? { eventsFrom } : {}) };
  return last;
}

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
