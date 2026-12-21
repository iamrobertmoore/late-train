/**
 * Finds the transactions behind each market (listed, backed, settled) and the pool's
 * deposits and withdrawals, from the market contract's events via RPC `getEvents`.
 * The RPC keeps about a week of events and scans 10,000 ledgers per page, so the first
 * read walks forward page by page from a week ago, then each poll continues from the cursor.
 */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { CONTRACTS, TESTNET } from "../config";
import type { Side } from "../lib/model";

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
const filters = [{ type: "contract" as const, contractIds: [CONTRACTS.market] }];
const WEEK_LEDGERS = 115_000;

function decode(e: rpc.Api.EventResponse): RawEvent {
  return {
    txHash: e.txHash,
    closedAt: e.ledgerClosedAt,
    topic: e.topic.map((t: xdr.ScVal) => scValToNative(t)),
    value: scValToNative(e.value),
  };
}

/** Keeps a TxIndex up to date. `sync()` reads whatever is new since the last call. */
export class EventFeed {
  readonly index = emptyIndex();
  private cursor?: string;
  private running?: Promise<void>;

  sync(): Promise<void> {
    this.running ??= this.walk().finally(() => (this.running = undefined));
    return this.running;
  }

  private async page(): Promise<rpc.Api.GetEventsResponse> {
    if (this.cursor) return server.getEvents({ cursor: this.cursor, filters, limit: 200 });
    const latest = (await server.getLatestLedger()).sequence;
    try {
      return await server.getEvents({ startLedger: latest - WEEK_LEDGERS, filters, limit: 200 });
    } catch {
      return server.getEvents({ startLedger: latest - 17_280, filters, limit: 200 });
    }
  }

  private async walk(): Promise<void> {
    for (let i = 0; i < 40; i++) {
      const r = await this.page();
      for (const e of r.events) indexEvent(this.index, decode(e));
      this.cursor = r.cursor;
      // A full page may stop mid-window; otherwise the cursor marks how far the scan reached.
      if (r.events.length < 200 && cursorLedger(r.cursor) >= r.latestLedger - 1) return;
    }
  }
}
