/**
 * The record: what every market contract and the oracle hold, added up, so a stranger can check how many
 * real trains were settled with no one touching them. Mirrors `aggregateStats` in packages/keeper/src/stats.ts,
 * across both market contracts, plus the arrival escrow's deals. Pure: no network, no DOM.
 */
import type { DealRecord } from "./escrow";
import { count } from "./format";
import { isPractice, payeeFor, releasedTo } from "./escrow";
import { isCheck, parseTrain } from "./label";
import { dueAt, paidOut, VOID, type MarketRecord, type OracleRecord } from "./model";

/** Which market contract a market lives on: v2 (`market` in deployments) or v1 (`marketV1`). */
export type ContractTag = "v2" | "v1";

export interface RecordMarket {
  contract: ContractTag;
  market: MarketRecord;
}

export interface SettleTx {
  hash: string;
  /** Ledger close time, when read from an event; absent for rows from the archive. */
  at?: number;
}

export interface RecordInput {
  markets: RecordMarket[];
  /** Oracle events by event id, hex. */
  events: Map<string, OracleRecord>;
  deals: DealRecord[];
  /** Settlement transactions by `${contract}:${id}`, where the RPC still holds the event. */
  settleTx: Map<string, SettleTx>;
  /** The oracle's tolerance, seconds. */
  tolerance: number;
}

export type RecordState = "late" | "ontime" | "void" | "expired";

export interface RecordRow {
  key: string;
  contract: ContractTag;
  id: number;
  dueAt: number;
  to: string;
  from: string;
  state: RecordState;
  /** Seconds late at the destination (negative is early); absent when void or expired. */
  outcome?: number;
  staked: bigint;
  paid: bigint;
  settleTx?: SettleTx;
}

export interface RecordSummary {
  /** Every market on both contracts, check markets included. */
  listed: number;
  /** Labelled tests of the contracts, not trains. */
  checks: number;
  open: number;
  late: number;
  onTime: number;
  /** The oracle said the train did not run: stakes refunded. */
  void: number;
  /** No outcome 6 hours after closing: stakes refunded. */
  expired: number;
  /** Real trains with a settled market, each arrival counted once. */
  trains: number;
  /** Trains someone had put money on. */
  stakedTrains: number;
  /** Trains settled on each contract. */
  byContract: Record<ContractTag, number>;
  staked: bigint;
  /** Paid to the side that won. */
  paid: bigint;
  /** Handed back on void and expired markets. */
  refunded: bigint;
  oracle: {
    /** Reporter reads stored on chain across these events. */
    reads: number;
    /** Reads the oracle refused (stale, early, from the future, or the two disagreed). */
    refusals: number;
    eventsWithRefusals: number;
    decided: number;
    identical: number;
    withinTolerance: number;
    tolerance: number;
    /** Largest gap between two reads of a decided arrival, seconds. */
    maxGap: number | null;
  };
  deals: {
    total: number;
    paid: number;
    refunded: number;
    /** Not released yet. */
    waiting: number;
    /** Made on a train already in, to see one finish. In none of the numbers above, nor in `rows`. */
    practice: number;
    /** USDC paid to recipients. */
    paidAmount: bigint;
    /** Each deal, latest first. */
    rows: DealRow[];
  };
  /** The pool's side of it: market v2 only, where the pool is. */
  pool: {
    settled: number;
    /** Settled markets someone backed. */
    backed: number;
    /** Stakes in, less payouts, over every settled market. */
    result: bigint;
    /** The backed ones, newest listing first. */
    rows: RecordRow[];
  };
  /** Every settled train, latest due first. */
  rows: RecordRow[];
}

function stateOf(m: MarketRecord): RecordState | undefined {
  switch (m.status) {
    case "SettledLate":
      return "late";
    case "SettledOnTime":
      return "ontime";
    case "Void":
      // `settle` on a VOID outcome records it; `expire` leaves the outcome empty.
      return m.outcome !== undefined && m.outcome === VOID ? "void" : "expired";
    default:
      return undefined;
  }
}

/** A deal on the record page. `to` and `value` are there once the oracle's outcome is final. */
export interface DealRow {
  id: number;
  amount: bigint;
  state: "paid" | "refunded" | "waiting";
  /** The station the deal was about. */
  to?: string;
  /** The oracle's outcome: seconds late, or VOID for a train that did not run. */
  value?: bigint;
  /** The most seconds late the deal allowed. */
  limit?: number;
}

/** The newest deal that ended `state` because of what its train did, not because time ran out. */
export function lastDeal(s: Pick<RecordSummary, "deals">, state: "paid" | "refunded"): Required<DealRow> | undefined {
  return s.deals.rows.find((d): d is Required<DealRow> => d.state === state && d.to !== undefined && d.value !== undefined);
}

/** "East Croydon, 6 min late on a 5 min limit", "Leeds, cancelled". */
export function dealStory(d: Pick<Required<DealRow>, "to" | "value"> & Pick<DealRow, "limit">): string {
  if (d.value === VOID) return `${d.to}, cancelled`;
  const min = Math.floor(Math.abs(Number(d.value)) / 60);
  if (min === 0) return `${d.to}, on time`;
  const limit = d.limit !== undefined && d.limit >= 60 && d.value > 0n ? ` on a ${Math.floor(d.limit / 60)} min limit` : "";
  return `${d.to}, ${min} min ${d.value > 0n ? "late" : "early"}${limit}`;
}

export function aggregateRecord(i: RecordInput): RecordSummary {
  const s: RecordSummary = {
    listed: i.markets.length,
    checks: 0,
    open: 0,
    late: 0,
    onTime: 0,
    void: 0,
    expired: 0,
    trains: 0,
    stakedTrains: 0,
    byContract: { v2: 0, v1: 0 },
    staked: 0n,
    paid: 0n,
    refunded: 0n,
    oracle: { reads: 0, refusals: 0, eventsWithRefusals: 0, decided: 0, identical: 0, withinTolerance: 0, tolerance: i.tolerance, maxGap: null },
    deals: { total: 0, paid: 0, refunded: 0, waiting: 0, practice: 0, paidAmount: 0n, rows: [] },
    pool: { settled: 0, backed: 0, result: 0n, rows: [] },
    rows: [],
  };

  // One train listed twice shows once: the later listing (v2 after v1, then the higher id) wins.
  const order = (r: RecordMarket) => (r.contract === "v2" ? 1e9 : 0) + r.market.id;
  const latest = new Map<string, RecordMarket>();
  const toRow = (r: RecordMarket, st: RecordState): RecordRow => {
    const m = r.market;
    const train = parseTrain(m.label, m.route, i.events.get(m.event)?.subject);
    const key = `${r.contract}:${m.id}`;
    return {
      key,
      contract: r.contract,
      id: m.id,
      dueAt: dueAt(train, m.closesAt).at,
      to: train.to ?? train.text,
      from: train.from ?? "",
      state: st,
      ...(st === "late" || st === "ontime" ? { outcome: Number(m.outcome) } : {}),
      staked: m.staked,
      paid: paidOut(m),
      ...(i.settleTx.has(key) ? { settleTx: i.settleTx.get(key)! } : {}),
    };
  };
  for (const r of i.markets) {
    const m = r.market;
    const st = stateOf(m);
    if (st && r.contract === "v2") {
      s.pool.settled++;
      s.pool.result += m.staked - paidOut(m);
      if (m.staked > 0n) {
        s.pool.backed++;
        s.pool.rows.push(toRow(r, st));
      }
    }
    if (isCheck(m.label, m.route)) {
      s.checks++;
      continue;
    }
    if (!st) {
      s.open++;
      continue;
    }
    const prev = latest.get(m.event);
    if (!prev || order(r) > order(prev)) latest.set(m.event, r);
  }

  for (const r of latest.values()) {
    const m = r.market;
    const st = stateOf(m)!;
    if (st === "late") s.late++;
    else if (st === "ontime") s.onTime++;
    else if (st === "void") s.void++;
    else s.expired++;
    s.trains++;
    // Settled trains only, each counted once, so these are the sums of the columns in record.csv.
    if (m.staked > 0n) s.stakedTrains++;
    s.staked += m.staked;
    if (st === "late" || st === "ontime") s.paid += paidOut(m);
    else s.refunded += paidOut(m);
    s.byContract[r.contract]++;
    s.rows.push(toRow(r, st));
  }
  s.pool.rows.sort((a, b) => b.id - a.id);
  s.rows.sort((a, b) => b.dueAt - a.dueAt || (a.key < b.key ? 1 : -1));

  // The oracle, once per event behind a market.
  const seen = new Set<string>();
  const o = s.oracle;
  let maxGap: bigint | null = null;
  for (const r of i.markets) {
    const hex = r.market.event;
    if (seen.has(hex)) continue;
    seen.add(hex);
    const ev = i.events.get(hex);
    if (!ev) continue;
    o.reads += ev.reads.length;
    o.refusals += ev.refusals;
    if (ev.refusals > 0) o.eventsWithRefusals++;
    if (ev.status !== "Final" && ev.status !== "Proposed") continue;
    o.decided++;
    const vals = ev.reads.map((x) => x.value);
    if (vals.length < 2) continue;
    if (vals.includes(VOID)) {
      if (vals.every((v) => v === VOID)) o.identical++;
      continue;
    }
    const lo = vals.reduce((a, b) => (b < a ? b : a));
    const hi = vals.reduce((a, b) => (b > a ? b : a));
    const gap = hi - lo;
    if (maxGap === null || gap > maxGap) maxGap = gap;
    if (gap === 0n) o.identical++;
    else if (gap <= BigInt(i.tolerance)) o.withinTolerance++;
  }
  o.maxGap = maxGap === null ? null : Number(maxGap);

  for (const d of i.deals) {
    const ev = i.events.get(d.event);
    if (isPractice(d, ev)) {
      s.deals.practice++;
      continue;
    }
    s.deals.total++;
    // Counted as paid only when the outcome proves it: a deal that ran out of time was refunded.
    const state = !d.released ? "waiting" : ev && releasedTo(d, ev) === "recipient" ? "paid" : "refunded";
    s.deals[state]++;
    if (state === "paid") s.deals.paidAmount += d.amount;
    const to = ev && parseTrain("", "", ev.subject).to;
    // A refund counts as the train's doing only when the outcome sends the money back.
    const told = ev?.status === "Final" && state !== "waiting" && payeeFor(ev.value, d.maxDelay) === (state === "paid" ? "recipient" : "sender");
    s.deals.rows.push({ id: d.id, amount: d.amount, state, ...(told && to ? { to, value: ev.value, limit: d.maxDelay } : {}) });
  }
  s.deals.rows.sort((a, b) => b.id - a.id);
  return s;
}

/** A delay as minutes and seconds: 373 -> "6:13 late", -43 -> "0:43 early", 0 -> "0:00 on time". */
export function minSec(seconds: number): string {
  const abs = Math.abs(seconds);
  const text = `${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
  return seconds === 0 ? `${text} on time` : `${text} ${seconds > 0 ? "late" : "early"}`;
}

/** Trains the oracle gave an arrival for. Refunded ones (did not run, or no answer in time) are not in it. */
export function decidedTrains(s: Pick<RecordSummary, "late" | "onTime">): number {
  return s.late + s.onTime;
}

/** Which feed was behind reporter B's read. Not on chain: it comes from the keeper's own log. */
export interface Feeds {
  /** Darwin and TRUST, two separate systems. */
  trust: number;
  /** Darwin both times, once through a public relay. */
  relay: number;
}

/** The one line on the board. */
export function recordStrip(s: Pick<RecordSummary, "late" | "onTime" | "deals">): string {
  const n = decidedTrains(s);
  const trains = `${count(n)} ${n === 1 ? "train" : "trains"} settled on testnet by the oracle`;
  const deals = `${s.deals.paid} ${s.deals.paid === 1 ? "deposit" : "deposits"} paid out, ${s.deals.refunded} sent back`;
  return `${trains}. ${deals}.`;
}
