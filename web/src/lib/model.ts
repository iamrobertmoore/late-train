/** Maps what the contracts return into what the screens show. Pure: no network, no DOM. */
import { delay, fromLondon, hhmm, londonDate, usd } from "./format";
import { parseTrain, type Train } from "./label";

/** The oracle's "did not happen" value, i128::MIN. */
export const VOID = -(2n ** 127n);

export type Side = "late" | "ontime";
export type MarketStatus = "Open" | "SettledLate" | "SettledOnTime" | "Void";
export type OracleStatus = "Open" | "Proposed" | "Final" | "Disputed";

export interface PositionRecord {
  who: string;
  side: Side;
  stake: bigint;
  payout: bigint;
}

/** A market as the contract stores it, with plain JS types. */
export interface MarketRecord {
  id: number;
  event: string;
  route: string;
  label: string;
  closesAt: number;
  lateAfter: number;
  priceLate: bigint;
  priceOn: bigint;
  staked: bigint;
  paysIfLate: bigint;
  paysIfOn: bigint;
  positions: PositionRecord[];
  status: MarketStatus;
  outcome?: bigint;
}

export interface ReadRecord {
  reporter: string;
  value: bigint;
  observedAt: number;
}

export interface OracleRecord {
  subject: string;
  notBefore: number;
  disputeWindow: number;
  status: OracleStatus;
  reads: ReadRecord[];
  value: bigint;
  decidedAt: number;
  refusals: number;
}

export type RowState = "open" | "closed" | "late" | "ontime" | "void";

export interface Row {
  id: number;
  train: Train;
  /** Scheduled arrival, unix seconds. Falls back to the closing time when the label has no time. */
  dueAt: number;
  /** True when `dueAt` is the timetable's time, not the closing time. */
  dueKnown: boolean;
  /** When a settled train got in: due time plus recorded delay. The due time when there is no arrival. */
  arrivedAt: number;
  /** Arriving at or after this moment counts as late. */
  lateFrom: number;
  closesAt: number;
  state: RowState;
  priceLate: bigint;
  priceOn: bigint;
  expected: { text: string; tone: "late" | "plain" | "muted" };
  /** Reads the oracle turned down (stale, early or disagreeing) while this market waited. */
  refusals: number;
  /** For settled rows: "Late: paid $1.90" and what was paid. */
  result?: { text: string; paid: bigint };
  /** What the pool made (+) or paid (-) on this market, once settled. */
  poolResult?: bigint;
  staked: bigint;
  positions: number;
}

export function rowState(m: MarketRecord, now: number): RowState {
  switch (m.status) {
    case "SettledLate":
      return "late";
    case "SettledOnTime":
      return "ontime";
    case "Void":
      return "void";
    default:
      return now >= m.closesAt ? "closed" : "open";
  }
}

/** Scheduled arrival in unix seconds, from the label's time and the service date. */
export function dueAt(train: Train, closesAt: number): { at: number; known: boolean } {
  if (!train.due) return { at: closesAt, known: false };
  const [h, min] = train.due.split(":").map(Number) as [number, number];
  // A replay runs today on testnet; its service date is when it was recorded.
  if (train.date && !train.replay) {
    const [y, m, d] = train.date.split("-").map(Number) as [number, number, number];
    // The date is the day the service set off, so one due after midnight arrives the day after it.
    return { at: afterClosing(fromLondon(y, m, d, h, min), closesAt), known: true };
  }
  const c = londonDate(closesAt);
  return { at: afterClosing(fromLondon(c.y, c.m, c.d, h, min), closesAt), known: true };
}

/** Stakes close before a train is due, so a time long before the closing time is one day out. */
const afterClosing = (at: number, closesAt: number) => (at < closesAt - 12 * 3600 ? at + 24 * 3600 : at);

/** What a settled market paid its winners (or refunded, if void). */
export function paidOut(m: MarketRecord): bigint {
  if (m.status === "SettledLate") return m.paysIfLate;
  if (m.status === "SettledOnTime") return m.paysIfOn;
  if (m.status === "Void") return m.staked;
  return 0n;
}

/** The pool's result on a settled market: stakes taken in, less what it paid. Zero when void. */
export function poolResult(m: MarketRecord): bigint | undefined {
  if (m.status === "Open") return undefined;
  return m.staked - paidOut(m);
}

/** Void two ways: the oracle said the train did not run, or it never had a final answer and the market expired. */
export function didNotRun(m: Pick<MarketRecord, "status" | "outcome">): boolean {
  return m.status === "Void" && m.outcome === VOID;
}

export function resultText(m: MarketRecord): string | undefined {
  const paid = paidOut(m);
  switch (m.status) {
    case "SettledLate":
      return paid > 0n ? `Late: paid ${usd(paid)}` : "Late";
    case "SettledOnTime":
      return paid > 0n ? `On time: paid ${usd(paid)}` : "On time";
    case "Void":
      return `${didNotRun(m) ? "Cancelled" : "No result"}${paid > 0n ? `: refunded ${usd(paid)}` : ""}`;
    default:
      return undefined;
  }
}

function arrivalText(seconds: number, due: { at: number; known: boolean }): string {
  return due.known ? `Arr ${hhmm(due.at + seconds)}` : delay(seconds);
}

export function expectedText(
  m: MarketRecord,
  due: { at: number; known: boolean },
  now: number,
  oracle?: OracleRecord,
): Row["expected"] {
  if (m.status === "Void") return didNotRun(m) ? { text: "Cancelled", tone: "late" } : { text: "Not confirmed", tone: "muted" };
  if (m.outcome !== undefined && m.status !== "Open") {
    const s = Number(m.outcome);
    return { text: arrivalText(s, due), tone: s >= m.lateAfter ? "late" : "plain" };
  }
  const reads = oracle?.reads.filter((r) => r.value !== VOID) ?? [];
  if (oracle?.reads.some((r) => r.value === VOID)) return { text: "Cancelled?", tone: "late" };
  if (reads.length > 0) {
    const s = Number(reads.reduce((lo, r) => (r.value < lo ? r.value : lo), reads[0]!.value));
    return { text: arrivalText(s, due), tone: s >= m.lateAfter ? "late" : "plain" };
  }
  return { text: now < due.at ? "No read yet" : "Checking the feed", tone: "muted" };
}

export function toRow(m: MarketRecord, now: number, oracle?: OracleRecord): Row {
  const train = parseTrain(m.label, m.route, oracle?.subject);
  const due = dueAt(train, m.closesAt);
  const text = resultText(m);
  return {
    id: m.id,
    train,
    dueAt: due.at,
    dueKnown: due.known,
    arrivedAt: due.at + (m.status === "SettledLate" || m.status === "SettledOnTime" ? Number(m.outcome ?? 0n) : 0),
    lateFrom: due.at + m.lateAfter,
    closesAt: m.closesAt,
    state: rowState(m, now),
    priceLate: m.priceLate,
    priceOn: m.priceOn,
    expected: expectedText(m, due, now, oracle),
    refusals: oracle?.refusals ?? 0,
    result: text === undefined ? undefined : { text, paid: paidOut(m) },
    poolResult: poolResult(m),
    staked: m.staked,
    positions: m.positions.length,
  };
}

export function isSettled(r: Row): boolean {
  return r.state === "late" || r.state === "ontime" || r.state === "void";
}

/** Open markets due soonest first; settled ones by arrival, latest first, so a very late train shows its result. */
export function boardRows(rows: Row[]): { open: Row[]; settled: Row[] } {
  const open = rows.filter((r) => !isSettled(r)).sort((a, b) => a.dueAt - b.dueAt || a.id - b.id);
  const settled = rows.filter(isSettled).sort((a, b) => b.arrivedAt - a.arrivedAt || b.id - a.id);
  return { open, settled };
}

/** The keeper closes stakes two minutes before a train is due, or earlier when its live forecast moves. */
export const closedEarly = (r: Pick<Row, "dueKnown" | "dueAt" | "closesAt">): boolean => r.dueKnown && r.dueAt - r.closesAt > 180;

/** Trains due further off than this are listed apart, under "Later". */
export const LATER_AFTER = 60 * 60;
/** A closed train still without an answer this long after it was due is only counted, not shown. */
export const STUCK_AFTER = 45 * 60;

/**
 * The live board's unsettled rows: the ones to back, soonest first, those hours off, then the closed ones
 * still waiting, latest first. `stuck` is how many have waited so long they would only push the rest down.
 */
export function splitOpen(open: Row[], now: number): { backable: Row[]; later: Row[]; waiting: Row[]; stuck: number } {
  const taking = open.filter((r) => r.state === "open");
  const closed = open.filter((r) => r.state !== "open").reverse();
  const waiting = closed.filter((r) => now - r.dueAt < STUCK_AFTER);
  return {
    backable: taking.filter((r) => r.dueAt - now <= LATER_AFTER),
    later: taking.filter((r) => r.dueAt - now > LATER_AFTER),
    waiting,
    stuck: closed.length - waiting.length,
  };
}

/** When the board can expect new trains, in words, for the empty state. */
export function nextListingHint(now: number): string {
  const t = londonDate(now);
  if (t.m === 12 && t.d === 25) return "No UK trains run on Christmas Day. The next ones are expected on Sat 26 Dec, when a few services run.";
  const minutes = t.h * 60 + t.min;
  if (minutes >= 30 && minutes < 5 * 60) return "UK trains mostly stop overnight. The next ones are expected from about 05:00 UK time.";
  return "Trains are listed a few minutes before they are due, while UK trains are running. Check back shortly.";
}

/** What the pool allows on one market: its value and the share of it one market may risk. */
export interface PoolLimit {
  value: bigint;
  capBps: bigint;
}

/** Would the contract refuse this stake as more than the pool may lose on one market? Mirrors `back` in contracts/market. */
export function overCap(m: Pick<MarketRecord, "staked" | "paysIfLate" | "paysIfOn">, side: Side, pays: bigint, stake: bigint, pool: PoolLimit): boolean {
  const late = m.paysIfLate + (side === "late" ? pays : 0n);
  const on = m.paysIfOn + (side === "ontime" ? pays : 0n);
  const staked = m.staked + stake;
  const worst = [late, on, staked].reduce((a, b) => (a > b ? a : b));
  return worst - staked > (pool.value * pool.capBps) / 10_000n;
}
