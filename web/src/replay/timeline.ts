/**
 * What the board showed at a moment of a recorded evening. Pure: the player feeds it a time and the
 * screens render the result with the same code that renders live markets.
 */
import type { TxIndex } from "../chain/events";
import { hhmm } from "../lib/format";
import type { MarketRecord, OracleRecord, PositionRecord } from "../lib/model";
import type { ReplayData, ReplayMarket, ReplayWatched } from "./types";

/** Speeds the controls offer. */
export const SPEEDS = [1, 20, 60] as const;
export const DEFAULT_SPEED = 20;

/** Every market on the replay has a route that marks it as a replay, so no screen can mistake it for a live one. */
export const ROUTE_PREFIX = "replay:";

export interface Clock {
  /** Replay time, unix seconds. */
  t: number;
  speed: number;
  paused: boolean;
}

/** Moves the clock on by `realMs` of wall time, stopping at the end. */
export function advance(c: Clock, realMs: number, end: number): Clock {
  if (c.paused || realMs <= 0) return c;
  const t = Math.min(end, c.t + (realMs / 1000) * c.speed);
  return { ...c, t, paused: t >= end ? true : c.paused };
}

/** How long the whole replay takes at a speed, in wall seconds. */
export function runtime(data: Pick<ReplayData, "start" | "end">, speed: number): number {
  return (data.end - data.start) / speed;
}

/** "16:05" or "16:05:30" UK time on the recorded day, clamped to the replay. */
export function parseAt(data: Pick<ReplayData, "start" | "end">, text: string | null | undefined): number | undefined {
  const m = /^([01]\d|2[0-3]):?([0-5]\d)(?::?([0-5]\d))?$/.exec(text ?? "");
  if (!m) return undefined;
  const day = Math.floor(data.start / 86400) * 86400;
  // The recorded day is in winter, when UK time is UTC.
  const t = day + Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
  return Math.max(data.start, Math.min(data.end, t));
}

export function marketAt(m: ReplayMarket, t: number): MarketRecord | undefined {
  if (t < m.listedAt) return undefined;
  const positions: PositionRecord[] = m.backs
    .filter((b) => b.at <= t)
    .map((b) => ({ who: b.who, side: b.side, stake: BigInt(b.stake), payout: BigInt(b.payout) }));
  const sum = (ps: PositionRecord[]) => ps.reduce((a, p) => a + p.payout, 0n);
  const settled = t >= m.settledAt;
  return {
    id: m.id,
    event: m.event,
    route: `${ROUTE_PREFIX}${m.route}`,
    label: m.label,
    closesAt: m.closesAt,
    lateAfter: m.lateAfter,
    priceLate: BigInt(m.priceLate),
    priceOn: BigInt(m.priceOn),
    staked: positions.reduce((a, p) => a + p.stake, 0n),
    paysIfLate: sum(positions.filter((p) => p.side === "late")),
    paysIfOn: sum(positions.filter((p) => p.side === "ontime")),
    positions,
    status: settled ? m.status : "Open",
    outcome: settled ? BigInt(m.outcome) : undefined,
  };
}

export function oracleAt(m: ReplayMarket, t: number): OracleRecord {
  const decided = t >= m.decidedAt;
  return {
    subject: m.subject,
    notBefore: m.notBefore,
    disputeWindow: m.disputeWindow,
    // The oracle stores a decision as Proposed; with no dispute window it reads as Final at once.
    status: decided ? (m.disputeWindow === 0 ? "Final" : "Proposed") : "Open",
    reads: m.reports.filter((r) => r.at <= t).map((r) => ({ reporter: r.reporter, value: BigInt(r.value), observedAt: r.observedAt })),
    value: decided ? BigInt(m.value) : 0n,
    decidedAt: decided ? m.decidedAt : 0,
    refusals: m.refusals.filter((at) => at <= t).length,
  };
}

export function indexAt(data: ReplayData, t: number): TxIndex {
  const ix: TxIndex = { listed: new Map(), settled: new Map(), backed: new Map(), liquidity: [] };
  for (const m of data.markets) {
    if (t < m.listedAt) continue;
    ix.listed.set(m.id, m.listTx);
    if (t >= m.settledAt) ix.settled.set(m.id, { hash: m.settleTx, at: m.settledAt, poolResult: BigInt(m.poolResult) });
    const backs = m.backs.filter((b) => b.at <= t);
    if (backs.length) ix.backed.set(m.id, backs.map((b) => ({ hash: b.tx, at: b.at, who: b.who, side: b.side, stake: BigInt(b.stake), payout: BigInt(b.payout) })));
  }
  return ix;
}

export interface WatchedRow {
  key: string;
  watched: ReplayWatched;
  dueAt: number;
  arrived: boolean;
  /** Seconds late at the destination once it has arrived. */
  lateBy?: number;
  /** When the read that showed the arrival was made. */
  arrivedAt?: number;
  expected: { text: string; tone: "late" | "plain" | "muted" };
}

export function watchedAt(w: ReplayWatched, t: number, lateAfter = 300): WatchedRow | undefined {
  const seen = w.points.filter((p) => p.at <= t);
  const last = seen[seen.length - 1];
  if (!last) return undefined;
  const base = { key: `w${w.rid}`, watched: w, dueAt: w.sta };
  if (last.ata !== undefined) {
    const lateBy = last.ata - w.sta;
    const first = seen.find((p) => p.ata !== undefined)!;
    return { ...base, arrived: true, lateBy, arrivedAt: first.at, expected: { text: `Arr ${hhmm(last.ata)}`, tone: lateBy >= lateAfter ? "late" : "plain" } };
  }
  if (last.eta !== undefined) {
    return { ...base, arrived: false, expected: { text: `Exp ${hhmm(last.eta)}`, tone: last.eta - w.sta >= lateAfter ? "late" : "plain" } };
  }
  return { ...base, arrived: false, expected: { text: "No read yet", tone: "muted" } };
}

export interface Snapshot {
  t: number;
  markets: Map<number, MarketRecord>;
  oracle: Map<number, OracleRecord>;
  index: TxIndex;
  watched: WatchedRow[];
}

export function snapshotAt(data: ReplayData, t: number): Snapshot {
  const markets = new Map<number, MarketRecord>();
  const oracle = new Map<number, OracleRecord>();
  for (const m of data.markets) {
    const rec = marketAt(m, t);
    if (!rec) continue;
    markets.set(m.id, rec);
    oracle.set(m.id, oracleAt(m, t));
  }
  const watched = data.watched.map((w) => watchedAt(w, t)).filter((w): w is WatchedRow => w !== undefined);
  return { t, markets, oracle, index: indexAt(data, t), watched };
}

export type Moment =
  | { at: number; kind: "listed" | "closed" | "decided" | "settled"; market: number }
  | { at: number; kind: "backed"; market: number; tx: string }
  | { at: number; kind: "reported"; market: number; tx: string; reporter: string }
  | { at: number; kind: "watched"; rid: string };

/** Everything that happens during the replay, in order. Ties keep a market's own order: listed, backed, closed, reported, decided, settled. */
export function moments(data: ReplayData): Moment[] {
  const out: Moment[] = [];
  const rank = { listed: 0, backed: 1, closed: 2, reported: 3, decided: 4, settled: 5, watched: 6 } as const;
  for (const m of data.markets) {
    out.push({ at: m.listedAt, kind: "listed", market: m.id });
    for (const b of m.backs) out.push({ at: b.at, kind: "backed", market: m.id, tx: b.tx });
    out.push({ at: m.closesAt, kind: "closed", market: m.id });
    for (const r of m.reports) out.push({ at: r.at, kind: "reported", market: m.id, tx: r.tx, reporter: r.reporter });
    out.push({ at: m.decidedAt, kind: "decided", market: m.id });
    out.push({ at: m.settledAt, kind: "settled", market: m.id });
  }
  for (const w of data.watched) for (const p of w.points) if (p.at >= data.start) out.push({ at: p.at, kind: "watched", rid: w.rid });
  return out.sort((a, b) => a.at - b.at || rank[a.kind] - rank[b.kind]);
}
