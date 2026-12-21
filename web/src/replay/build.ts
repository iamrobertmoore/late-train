/**
 * Builds the replay of an evening from what was recorded: the chain's own record of each market and
 * oracle event, the keeper's log of what each source said, and the minute-by-minute reads of a few
 * trains. Pure: scripts/build-replay.ts does the reading and writing. No runtime imports, so Node can
 * run it straight from the script.
 */
import type { ReplayBack, ReplayData, ReplayDeal, ReplayMarket, ReplayReport, ReplayWatched, WatchPoint } from "./types";

/** One contract event as scripts/fetch-replay-chain.ts saves it: bigints as strings, bytes as hex. */
export interface LoggedEvent {
  at: string;
  ledger: number;
  tx: string;
  topic: unknown[];
  value: unknown;
}

export interface ChainSnapshot {
  market: string;
  oracle: string;
  config: { max_age: string; tolerance: string };
  reporters: string[];
  markets: Record<string, ChainMarket>;
  oracleEvents: Record<string, ChainOracleEvent>;
  marketLog: LoggedEvent[];
  oracleLog: LoggedEvent[];
  /** Arrival-escrow deals by id, when the snapshot read them. */
  deals?: Record<string, ChainDeal>;
}

export interface ChainDeal {
  amount: string;
  event: string;
  max_delay: string;
  released: boolean;
}

/** A deal release as the keeper logged it: when, and the transaction. */
export interface Release {
  deal: number;
  at: number;
  tx: string;
}

export interface ChainMarket {
  closes_at: string;
  event: string;
  label: string;
  late_after: string;
  outcome?: string | null;
  price_late_bps: string;
  price_on_bps: string;
  route: string;
  status: string[];
}

export interface ChainOracleEvent {
  decided_at: string;
  dispute_window: string;
  not_before: string;
  subject: string;
  value: string;
}

/** The keeper's saved state: what it read from each source for each market. */
export interface KeeperState {
  markets: Record<string, { trainid?: string; tx?: { reports?: { hash: string; read?: string }[] } }>;
}

/** One line of a recording's polls.jsonl. */
export interface Poll {
  ts: string;
  source: string;
  parsed?: { found?: boolean; trainid?: string; std?: string | null; sta?: string | null; eta?: string | null; atd?: string | null; ata?: string | null };
}

export interface Recording {
  meta: { rid: string; headcode: string; operator: string; origin: string; destination: string; std: string; sta: string };
  polls: Poll[];
}

export interface BuildInput {
  recordedOn: string;
  chain: ChainSnapshot;
  keeper?: KeeperState;
  recordings?: Recording[];
  /** CRS to station name, for the recorded trains. */
  names?: Record<string, string>;
  /**
   * Only the trains listed at or after `from` and settled at or before `to` (unix seconds): one stretch of a
   * long evening, so the replay stays short enough to watch whole.
   */
  window?: { from: number; to: number };
  /** Deal releases from the keeper's log, for the deals on these trains. */
  releases?: Release[];
  /** How long before the first listing the replay starts, seconds (default 300; 0 starts on the first listing). */
  leadIn?: number;
  /** How long after the last settlement the replay holds, seconds. */
  tail?: number;
}

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const num = (v: unknown) => Number(v as string);

/**
 * A Darwin time ("2026-12-21T16:13:00.5999999") is UK local time. The fraction is dropped.
 * In winter UK time is UTC; in summer it is an hour ahead, which `offset` (seconds) corrects.
 */
export function darwinTime(text: string | null | undefined, offset = 0): number | undefined {
  if (!text) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/.exec(text);
  return m ? unix(`${m[1]}Z`) - offset : undefined;
}

function sideOf(v: unknown): "late" | "ontime" {
  const tag = Array.isArray(v) ? v[0] : v;
  return tag === "OnTime" ? "ontime" : "late";
}

/** "marketplace: arrived 16:07:11 (+1m11s)" -> source and what it said. */
function splitRead(read: string | undefined): { source?: string; said?: string } {
  if (!read) return {};
  const i = read.indexOf(": ");
  return i > 0 ? { source: read.slice(0, i), said: read.slice(i + 2) } : { said: read };
}

function months(d: string): string {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const name = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${day} ${name} ${y}`;
}

export function replayTitle(recordedOn: string): string {
  return `Replay of real trains recorded on ${months(recordedOn)}`;
}

function buildMarkets(input: BuildInput): { markets: ReplayMarket[]; left: ReplayData["left"] } {
  const { chain, keeper } = input;
  const said = new Map<string, { source?: string; said?: string }>();
  for (const k of Object.values(keeper?.markets ?? {})) for (const r of k.tx?.reports ?? []) said.set(r.hash, splitRead(r.read));

  const listed = new Map<number, LoggedEvent>();
  const settled = new Map<number, LoggedEvent>();
  const backed = new Map<number, LoggedEvent[]>();
  for (const e of chain.marketLog) {
    const id = num(e.topic[1]);
    if (e.topic[0] === "listed") listed.set(id, e);
    else if (e.topic[0] === "settled") settled.set(id, e);
    else if (e.topic[0] === "backed") backed.set(id, [...(backed.get(id) ?? []), e]);
  }
  const byEvent = (name: string) => {
    const out = new Map<string, LoggedEvent[]>();
    for (const e of chain.oracleLog) if (e.topic[0] === name) out.set(String(e.topic[1]), [...(out.get(String(e.topic[1])) ?? []), e]);
    return out;
  };
  const reported = byEvent("reported");
  const refused = byEvent("refused");
  const opened = byEvent("opened");

  const markets: ReplayMarket[] = [];
  const left: ReplayData["left"] = [];
  // One train listed twice (a restart mid-send on 21 Dec) shows once: the later listing wins.
  const lastForEvent = new Map<string, number>();
  for (const [key, m] of Object.entries(chain.markets)) { const k = `${m.event}|${m.label}`; lastForEvent.set(k, Math.max(lastForEvent.get(k) ?? -1, Number(key))); }
  for (const [key, m] of Object.entries(chain.markets)) {
    const id = Number(key);
    if (lastForEvent.get(`${m.event}|${m.label}`) !== id) {
      left.push({ id, why: "the same train listed again later" });
      continue;
    }
    const status = m.status[0];
    const ev = chain.oracleEvents[m.event];
    const list = listed.get(id);
    const settle = settled.get(id);
    if (/^check/i.test(m.label) || /^check/i.test(m.route)) {
      left.push({ id, why: "a check market, not a train" });
      continue;
    }
    if (!settle || !list || !ev || (status !== "SettledLate" && status !== "SettledOnTime" && status !== "Void")) {
      left.push({ id, why: "never settled on this contract" });
      continue;
    }
    if (input.window && (unix(list.at) < input.window.from || unix(settle.at) > input.window.to)) {
      left.push({ id, why: "outside the replayed stretch of the evening" });
      continue;
    }
    const reports: ReplayReport[] = (reported.get(m.event) ?? []).map((e) => {
      const v = e.value as { reporter: string; value: string; observed_at: string };
      return { at: unix(e.at), tx: e.tx, reporter: v.reporter, value: num(v.value), observedAt: num(v.observed_at), ...said.get(e.tx) };
    });
    const backs: ReplayBack[] = (backed.get(id) ?? []).map((e) => {
      const v = e.value as { who: string; side: unknown; stake: string; payout: string };
      return { at: unix(e.at), tx: e.tx, who: v.who, side: sideOf(v.side), stake: num(v.stake), payout: num(v.payout) };
    });
    const sv = settle.value as { outcome: string; pool_result: string };
    const headcode = keeper?.markets[key]?.trainid;
    markets.push({
      id,
      label: m.label,
      route: m.route,
      subject: ev.subject,
      event: m.event,
      ...(headcode ? { headcode } : {}),
      closesAt: num(m.closes_at),
      lateAfter: num(m.late_after),
      notBefore: num(ev.not_before),
      priceLate: num(m.price_late_bps),
      priceOn: num(m.price_on_bps),
      listedAt: unix(list.at),
      listTx: list.tx,
      ...(opened.get(m.event)?.[0] ? { openTx: opened.get(m.event)![0]!.tx } : {}),
      backs: backs.sort((a, b) => a.at - b.at),
      reports: reports.sort((a, b) => a.at - b.at),
      refusals: (refused.get(m.event) ?? []).map((e) => unix(e.at)).sort((a, b) => a - b),
      decidedAt: num(ev.decided_at),
      disputeWindow: num(ev.dispute_window),
      value: num(ev.value),
      settledAt: unix(settle.at),
      settleTx: settle.tx,
      status,
      outcome: num(sv.outcome),
      poolResult: num(sv.pool_result),
    });
  }
  markets.sort((a, b) => a.listedAt - b.listedAt || a.id - b.id);
  return { markets, left };
}

/** The reads that changed what the board would show, from the first source; the second is checked against it. */
export function watchPoints(polls: Poll[], from: number, to: number): { points: WatchPoint[]; agree: boolean } {
  const main = polls.filter((p) => p.source === "rdm-board" && p.parsed?.found);
  const second = polls.filter((p) => p.source === "hux-service" && p.parsed?.found);
  let agree = true;
  for (const p of main) {
    const t = unix(p.ts);
    const near = second.find((q) => Math.abs(unix(q.ts) - t) <= 30);
    if (near && (near.parsed!.eta ?? null) !== (p.parsed!.eta ?? null)) agree = false;
    if (near && (near.parsed!.ata ?? null) !== (p.parsed!.ata ?? null)) agree = false;
  }
  const points: WatchPoint[] = [];
  let last = "";
  for (const p of main) {
    const at = unix(p.ts);
    if (at > to) break;
    const pt: WatchPoint = { at };
    const eta = darwinTime(p.parsed!.eta);
    const atd = darwinTime(p.parsed!.atd);
    const ata = darwinTime(p.parsed!.ata);
    if (eta !== undefined && ata === undefined) pt.eta = eta;
    if (atd !== undefined) pt.atd = atd;
    if (ata !== undefined) pt.ata = ata;
    const sig = `${pt.eta}|${pt.atd}|${pt.ata}`;
    if (sig === last) continue;
    last = sig;
    // Keep the last read before the replay starts, so the row has something to show from the first frame.
    if (at <= from) points.splice(0, points.length, pt);
    else points.push(pt);
  }
  return { points, agree };
}

/** Deals on the replayed trains that were released, paying whoever the final outcome named. */
function buildDeals(input: BuildInput, markets: ReplayMarket[]): ReplayDeal[] {
  const out: ReplayDeal[] = [];
  for (const [key, d] of Object.entries(input.chain.deals ?? {})) {
    const id = Number(key);
    const m = markets.find((x) => x.event === d.event);
    const rel = input.releases?.find((r) => r.deal === id);
    if (!m || !d.released || !rel) continue;
    const maxDelay = num(d.max_delay);
    const inTime = m.status !== "Void" && m.value <= maxDelay;
    out.push({ id, market: m.id, amount: num(d.amount), maxDelay, payee: inTime ? "recipient" : "sender", releasedAt: rel.at, releaseTx: rel.tx });
  }
  return out.sort((a, b) => a.releasedAt - b.releasedAt);
}

function buildWatched(input: BuildInput, from: number, to: number): ReplayWatched[] {
  const names = input.names ?? {};
  return (input.recordings ?? [])
    .map((r) => {
      const { points, agree } = watchPoints(r.polls, from, to);
      return {
        rid: r.meta.rid,
        headcode: r.meta.headcode,
        operator: r.meta.operator,
        fromCrs: r.meta.origin,
        toCrs: r.meta.destination,
        from: names[r.meta.origin] ?? r.meta.origin,
        to: names[r.meta.destination] ?? r.meta.destination,
        std: darwinTime(r.meta.std)!,
        sta: darwinTime(r.meta.sta)!,
        points,
        agree,
        reads: r.polls.length,
      };
    })
    // A recorded train that arrived before the replay starts belongs to another stretch of the evening.
    .filter((w) => w.points.length > 0 && (w.points[w.points.length - 1]!.ata ?? to) > from)
    .sort((a, b) => a.sta - b.sta);
}

export function buildReplay(input: BuildInput): ReplayData {
  const { markets, left } = buildMarkets(input);
  if (markets.length === 0) throw new Error("no settled markets to replay");
  const lead = input.leadIn ?? 300;
  const tail = input.tail ?? 90;
  const first = Math.min(...markets.map((m) => m.listedAt));
  // With a lead-in the replay starts on a whole minute; without one, on the first listing, so the board is never empty.
  const start = lead > 0 ? Math.floor((first - lead) / 60) * 60 : first;
  const deals = buildDeals(input, markets);
  const end = Math.ceil((Math.max(...markets.map((m) => m.settledAt), ...deals.map((d) => d.releasedAt)) + tail) / 60) * 60;
  return {
    v: 1,
    recordedOn: input.recordedOn,
    title: replayTitle(input.recordedOn),
    start,
    end,
    market: input.chain.market,
    oracle: input.chain.oracle,
    reporters: input.chain.reporters,
    cfg: { maxAge: num(input.chain.config.max_age), tolerance: num(input.chain.config.tolerance) },
    markets,
    watched: buildWatched(input, start, end),
    ...(deals.length ? { deals } : {}),
    left,
  };
}
