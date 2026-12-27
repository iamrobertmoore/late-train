/**
 * Finds the transactions behind each market (listed, backed, settled) and the pool's
 * deposits and withdrawals, from the market contract's events via RPC `getEvents`.
 * The RPC keeps about a week of events and scans 10,000 ledgers per page, so a first read
 * walks forward page by page, then each poll continues from the cursor.
 */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import { sym, u64 } from "./ledger";
import type { Side } from "../lib/model";
import { loadReceipts } from "./receipts";

export interface BackedTx {
  hash: string;
  at: number;
  who: string;
  side: Side;
  stake: bigint;
  payout: bigint;
}

export interface TxIndex {
  listed: Map<number, string>;
  settled: Map<number, { hash: string; at: number; poolResult: bigint }>;
  backed: Map<number, BackedTx[]>;
  liquidity: { hash: string; at: number; who: string; amount: bigint; shares: bigint }[];
}

export function emptyIndex(): TxIndex {
  return { listed: new Map(), settled: new Map(), backed: new Map(), liquidity: [] };
}

export interface RawEvent {
  txHash: string;
  /** ISO time the ledger closed. */
  closedAt: string;
  topic: unknown[];
  value: unknown;
}

function sideOf(v: unknown): Side {
  const tag = Array.isArray(v) ? v[0] : v;
  return tag === "OnTime" ? "ontime" : "late";
}

/** Adds one decoded contract event to the index. Unknown events are ignored. */
export function indexEvent(ix: TxIndex, e: RawEvent): void {
  const [name, key] = e.topic;
  const at = Math.floor(Date.parse(e.closedAt) / 1000);
  const v = (e.value ?? {}) as Record<string, unknown>;
  switch (name) {
    case "listed":
      ix.listed.set(Number(key), e.txHash);
      break;
    case "settled":
      ix.settled.set(Number(key), { hash: e.txHash, at, poolResult: BigInt(v.pool_result as bigint) });
      break;
    case "backed": {
      const id = Number(key);
      const list = ix.backed.get(id) ?? [];
      if (!list.some((b) => b.hash === e.txHash)) {
        list.push({ hash: e.txHash, at, who: String(v.who), side: sideOf(v.side), stake: BigInt(v.stake as bigint), payout: BigInt(v.payout as bigint) });
      }
      ix.backed.set(id, list);
      break;
    }
    case "liquidity":
      if (!ix.liquidity.some((l) => l.hash === e.txHash)) {
        ix.liquidity.push({ hash: e.txHash, at, who: String(key), amount: BigInt(v.amount as bigint), shares: BigInt(v.shares as bigint) });
      }
      break;
  }
}

/** The ledger a `getEvents` cursor points at (the high 32 bits of its TOID). */
export function cursorLedger(cursor: string): number {
  const toid = cursor.split("-")[0] ?? "0";
  return Number(BigInt(toid) >> 32n);
}

const server = new rpc.Server(TESTNET.rpcUrl);
/** About as far back as the RPC keeps events. */
const WEEK_LEDGERS = 115_000;
/** The board shows trains from the last few hours; their links are in the last eight or so. */
const RECENT_LEDGERS = 6_000;
/** Matches any value in a topic filter. */
const ANY = Symbol("any");
type Topic = xdr.ScVal | typeof ANY;

function decode(e: rpc.Api.EventResponse): RawEvent {
  return {
    txHash: e.txHash,
    closedAt: e.ledgerClosedAt,
    topic: e.topic.map((t: xdr.ScVal) => scValToNative(t)),
    value: scValToNative(e.value),
  };
}

/** One filtered walk along the market contract's events. `sync()` reads whatever is new since the last call. */
class Walk {
  private cursor?: string;
  constructor(
    private readonly index: TxIndex,
    private readonly back: number,
    private readonly topics: Topic[][],
  ) {}

  private async page(): Promise<rpc.Api.GetEventsResponse> {
    const topics = this.topics.map((t) => t.map((v) => (v === ANY ? "*" : v.toXDR("base64"))));
    const filters = [{ type: "contract" as const, contractIds: [CONTRACTS.market], topics }];
    if (this.cursor) return server.getEvents({ cursor: this.cursor, filters, limit: 200 });
    const health = await server.getHealth();
    return server.getEvents({ startLedger: Math.max(health.oldestLedger + 1, health.latestLedger - this.back), filters, limit: 200 });
  }

  async sync(): Promise<void> {
    for (let i = 0; i < 40; i++) {
      const r = await this.page();
      for (const e of r.events) indexEvent(this.index, decode(e));
      this.cursor = r.cursor;
      // A full page may stop mid-window; otherwise the cursor marks how far the scan reached.
      if (r.events.length < 200 && cursorLedger(r.cursor) >= r.latestLedger - 1) return;
    }
  }
}

/** Everything the market contract did in the last week, for `scripts/build-receipts.ts`. */
export async function weekOfMarkets(): Promise<TxIndex> {
  const index = emptyIndex();
  await new Walk(index, WEEK_LEDGERS, ["listed", "backed", "settled"].map((name) => [sym(name), ANY])).sync();
  return index;
}

/**
 * Keeps a TxIndex up to date with what the open screen needs: always the last few hours, and, once a screen asks,
 * one market's whole life or the week's deposits and withdrawals. Reading every event would grow with every train.
 */
export class EventFeed {
  readonly index = emptyIndex();
  /** The week's deposits and withdrawals are in. */
  liquidityRead = false;
  private readonly recent: Walk;
  private readonly markets = new Map<number, Walk>();
  private liquidity?: Walk;
  private running?: Promise<void>;

  constructor() {
    this.recent = new Walk(this.index, RECENT_LEDGERS, ["listed", "backed", "settled"].map((name) => [sym(name), ANY]));
  }

  wantMarket(id: number): void {
    if (this.markets.has(id)) return;
    void this.useKept(id);
    this.markets.set(id, new Walk(this.index, WEEK_LEDGERS, ["listed", "backed", "settled"].map((name) => [sym(name), u64(id)])));
  }

  /** What was written down about a backed market, which outlives the RPC's week of events. */
  private async useKept(id: number): Promise<void> {
    const kept = (await loadReceipts())?.markets[id];
    if (!kept) return;
    if (kept.listed && !this.index.listed.has(id)) this.index.listed.set(id, kept.listed);
    if (kept.settled && !this.index.settled.has(id)) this.index.settled.set(id, kept.settled);
    const seen = this.index.backed.get(id) ?? [];
    this.index.backed.set(id, [...kept.backed.filter((k) => !seen.some((b) => b.hash === k.hash)), ...seen]);
  }

  wantLiquidity(): void {
    this.liquidity ??= new Walk(this.index, WEEK_LEDGERS, [[sym("liquidity"), ANY]]);
  }

  sync(): Promise<void> {
    this.running ??= this.walk().finally(() => (this.running = undefined));
    return this.running;
  }

  private async walk(): Promise<void> {
    const liquidity = this.liquidity;
    // A market's past is read once; from then on the recent walk has whatever happens to it.
    const past = [...this.markets].filter(([, w]) => !this.done.has(w));
    await Promise.all([
      this.recent.sync(),
      liquidity?.sync().then(() => void (this.liquidityRead = true)),
      ...past.map(([, w]) => w.sync().then(() => void this.done.add(w))),
    ]);
  }

  private readonly done = new Set<Walk>();
}
