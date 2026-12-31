/**
 * The record so far, counted once and kept. A settled market never changes, so the browser need not read
 * thousands of them again: a daily job counts them from the contracts (`scripts/build-history.ts`) and the page
 * adds whatever has settled since. "Recount" on the record page skips this file and reads every market.
 * Pure: no network, no DOM.
 */
import type { ContractTag, Feeds, RecordRow, RecordSummary } from "./record";

/** Settled trains kept in the file for the table. The CSV beside it holds all of them. */
export const HISTORY_ROWS = 100;
/** Backed markets kept for the pool's table. */
export const HISTORY_BACKED = 20;

export interface History {
  version: 1;
  contracts: { v2: string; v1: string; oracle: string };
  /** When the count was made, unix seconds. */
  asOf: number;
  /** The ledger it was made at: settlements after it come from the chain. */
  ledger: number;
  /** Markets listed on each contract at that point: ids from here on are read live. */
  upTo: Record<ContractTag, number>;
  /** `tag:id` of the markets below `upTo` that had not settled, so are read live too. */
  pending: string[];
  /** Everything settled by then. Deals are always read live, so they are empty here. */
  summary: RecordSummary;
  /** Trains by the feed behind reporter B, where the keeper's log says. */
  feeds?: Feeds;
  /** When the last of those trains was due, unix seconds. The log is added by hand, so it can stop before the count does. */
  feedsTo?: number;
}

const big = (_: string, v: unknown) => (typeof v === "bigint" ? { $n: v.toString() } : v);
const unbig = (_: string, v: unknown) => {
  const n = v !== null && typeof v === "object" ? (v as { $n?: unknown }).$n : undefined;
  return typeof n === "string" ? BigInt(n) : v;
};

export function encodeHistory(h: History): string {
  return JSON.stringify(h, big) + "\n";
}

/** The file's contents, or undefined when it is not one of ours for these contracts. */
export function decodeHistory(text: string, contracts: History["contracts"]): History | undefined {
  try {
    const h = JSON.parse(text, unbig) as History;
    const same = h.contracts.v2 === contracts.v2 && h.contracts.v1 === contracts.v1 && h.contracts.oracle === contracts.oracle;
    const sound = h.version === 1 && same && h.ledger > 0 && Array.isArray(h.pending) && Array.isArray(h.summary.rows) && typeof h.summary.staked === "bigint" && typeof h.summary.stakedTrains === "number";
    return sound ? h : undefined;
  } catch {
    return undefined;
  }
}

/** Which market ids to read from the chain when `h` covers the rest; all of them without it. */
export function liveIds(h: History | undefined, tag: ContractTag, count: number): number[] {
  const from = h ? Math.min(h.upTo[tag], count) : 0;
  const waiting = (h?.pending ?? []).filter((k) => k.startsWith(`${tag}:`)).map((k) => Number(k.slice(tag.length + 1)));
  return [...waiting, ...Array.from({ length: count - from }, (_, i) => from + i)];
}

const byDue = (a: RecordRow, b: RecordRow) => b.dueAt - a.dueAt || (a.key < b.key ? 1 : -1);

/** The record so far plus what settled since. `live` must hold only markets that `h` left to the chain. */
export function mergeRecord(h: History, live: RecordSummary): RecordSummary {
  const a = h.summary;
  const gaps = [a.oracle.maxGap, live.oracle.maxGap].filter((g): g is number => g !== null);
  return {
    listed: a.listed + live.listed,
    checks: a.checks + live.checks,
    open: live.open,
    late: a.late + live.late,
    onTime: a.onTime + live.onTime,
    void: a.void + live.void,
    expired: a.expired + live.expired,
    trains: a.trains + live.trains,
    stakedTrains: a.stakedTrains + live.stakedTrains,
    byContract: { v2: a.byContract.v2 + live.byContract.v2, v1: a.byContract.v1 + live.byContract.v1 },
    staked: a.staked + live.staked,
    paid: a.paid + live.paid,
    refunded: a.refunded + live.refunded,
    oracle: {
      reads: a.oracle.reads + live.oracle.reads,
      refusals: a.oracle.refusals + live.oracle.refusals,
      eventsWithRefusals: a.oracle.eventsWithRefusals + live.oracle.eventsWithRefusals,
      decided: a.oracle.decided + live.oracle.decided,
      identical: a.oracle.identical + live.oracle.identical,
      withinTolerance: a.oracle.withinTolerance + live.oracle.withinTolerance,
      tolerance: live.oracle.tolerance,
      maxGap: gaps.length ? Math.max(...gaps) : null,
    },
    deals: live.deals,
    pool: {
      settled: a.pool.settled + live.pool.settled,
      backed: a.pool.backed + live.pool.backed,
      result: a.pool.result + live.pool.result,
      rows: [...live.pool.rows, ...a.pool.rows].sort((x, y) => y.id - x.id),
    },
    rows: [...live.rows, ...a.rows].sort(byDue),
  };
}
