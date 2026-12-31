// Pure choices: which trains to open, what to call them, and what a read means on chain.
import { londonHhmm, type ArrivalRead, type Candidate } from 'rail-feed';
import { OPEN_DEFAULTS, VOID } from './config.ts';

export const routeOf = (c: Pick<Candidate, 'fromCrs' | 'destCrs'>) => `${c.fromCrs}-${c.destCrs}`;

/** "16:03 Birmingham New Street from Bromsgrove". */
export const labelOf = (c: Pick<Candidate, 'sta' | 'destName' | 'fromName'>) => `${londonHhmm(c.sta)} ${tidy(c.destName)} from ${tidy(c.fromName)}`;

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

export interface PickOptions {
  max: number;
  now: number;
  minMinutes?: number;
  maxMinutes?: number;
  /** Routes and RIDs that already have a market still open. */
  takenRoutes?: Set<string>;
  takenRids?: Set<string>;
}

/**
 * Up to `max` trains, at most one per route, never one that joins, divides, ends at the
 * station, is already cancelled or is already forecast late. Spread across stations: the soonest train at each
 * station first, then the next, and so on.
 */
export function pickTrains(cands: Candidate[], o: PickOptions): Candidate[] {
  const lo = o.now + (o.minMinutes ?? OPEN_DEFAULTS.minMinutes) * 60;
  const hi = o.now + (o.maxMinutes ?? OPEN_DEFAULTS.maxMinutes) * 60;
  const routes = new Set(o.takenRoutes ?? []);
  const rids = new Set(o.takenRids ?? []);
  const ok = cands
    .filter((c) => suits(c, lo, hi))
    .sort((a, b) => a.sta - b.sta || a.rid.localeCompare(b.rid));
  const byStation = new Map<string, Candidate[]>();
  for (const c of ok) {
    if (!byStation.has(c.destCrs)) byStation.set(c.destCrs, []);
    byStation.get(c.destCrs)!.push(c);
  }
  const out: Candidate[] = [];
  const queues = [...byStation.values()];
  while (out.length < o.max && queues.some((q) => q.length)) {
    for (const q of queues) {
      while (q.length) {
        const c = q.shift()!;
        if (rids.has(c.rid) || routes.has(routeOf(c))) continue;
        rids.add(c.rid);
        routes.add(routeOf(c));
        out.push(c);
        break;
      }
      if (out.length >= o.max) break;
    }
  }
  return out;
}

/** A train a market can be opened on: due between `lo` and `hi`, running as planned, and going on in one piece. */
const suits = (c: Candidate, lo: number, hi: number) =>
  !c.dividing && !c.cancelled && !c.terminates && c.sta >= lo && c.sta <= hi && c.fromCrs !== c.destCrs && !forecastLate(c);

/** Cuts a long window into equal pieces of at most `piece` minutes, as one board covers two hours at most. */
export function spans(minMinutes: number, maxMinutes: number, piece = 90): [number, number][] {
  const n = Math.max(0, Math.ceil((maxMinutes - minMinutes) / piece));
  const edge = (i: number) => Math.round(minMinutes + ((maxMinutes - minMinutes) * i) / n);
  return Array.from({ length: n }, (_, i) => [edge(i), edge(i + 1)]);
}

const LONDON = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Whether someone off this train could be sitting down to lunch or dinner: due 11:30 to 14:30 or 17:00 to 21:00, UK time. */
export function atMealtime(sta: number): boolean {
  const [h, m] = LONDON.format(sta * 1000).split(':').map(Number);
  const min = h * 60 + m;
  return (min >= 690 && min <= 870) || (min >= 1020 && min <= 1260);
}

export interface LaterOptions {
  now: number;
  minMinutes: number;
  maxMinutes: number;
  /** How many later trains are wanted in all: the window is cut into this many equal parts. */
  want: number;
  takenRids?: Set<string>;
}

/**
 * The next train to open hours ahead, given the later ones already `held`, or null. It comes from the part of
 * the window with the fewest held, then the station with the fewest, then it is the soonest. One per route.
 */
export function pickLater(cands: Candidate[], held: Pick<Candidate, 'sta' | 'fromCrs' | 'destCrs'>[], o: LaterOptions): Candidate | null {
  const lo = o.now + o.minMinutes * 60;
  const hi = o.now + o.maxMinutes * 60;
  // A held train that has come nearer than the window counts in its first part.
  const part = (sta: number) => Math.min(o.want - 1, Math.max(0, Math.floor(((sta - lo) / (hi - lo)) * o.want)));
  const routes = new Set(held.map(routeOf));
  const inPart = (c: Candidate) => held.filter((h) => part(h.sta) === part(c.sta)).length;
  const atStation = (c: Candidate) => held.filter((h) => h.destCrs === c.destCrs).length;
  const ok = cands.filter((c) => suits(c, lo, hi) && !o.takenRids?.has(c.rid) && !routes.has(routeOf(c)));
  return ok.sort((a, b) => inPart(a) - inPart(b) || atStation(a) - atStation(b) || a.sta - b.sta || a.rid.localeCompare(b.rid))[0] ?? null;
}

/** Whether the feed already expects this train late enough that its history no longer prices it. */
export const forecastLate = (c: Pick<Candidate, 'sta' | 'eta'>) => c.eta !== undefined && c.eta - c.sta >= OPEN_DEFAULTS.forecastLateSeconds;

/**
 * Why a train's price is out of date before its due time, or null while it still holds. The market fixed the
 * price at listing; after any of these, someone watching the train would know more than the price does.
 */
export function whyClose(read: ArrivalRead, sta: number): string | null {
  if (read.state === 'arrived') return 'already arrived';
  if (read.state === 'did-not-happen') return read.reason;
  if (forecastLate({ sta, eta: read.eta })) return `forecast ${fmtDelay(read.eta! - sta)}`;
  return null;
}

/** The value a reporter sends for a read, or null when there is nothing to report yet. */
export function valueOf(read: ArrivalRead): bigint | null {
  if (read.state === 'arrived') return BigInt(read.delaySeconds);
  if (read.state === 'did-not-happen') return VOID;
  return null;
}

export function describeRead(read: ArrivalRead): string {
  if (read.state === 'arrived') return `arrived ${read.ataLocal.slice(11)} (${fmtDelay(read.delaySeconds)})`;
  if (read.state === 'did-not-happen') return `did not happen: ${read.reason}`;
  return `pending: ${read.reason}`;
}

export const fmtDelay = (s: number) => {
  const sign = s < 0 ? '-' : '+';
  const a = Math.abs(s);
  return `${sign}${Math.floor(a / 60)}m${String(a % 60).padStart(2, '0')}s`;
};

export const fmtValue = (v: bigint) => (v === VOID ? 'VOID' : `${v}s`);

export interface OwnRead {
  value: bigint;
  observedAt: number;
}

/**
 * Whether to send a fresh read now. A read already on chain with the same value is left
 * alone until it is close to `maxAge` (the other reporter may still be on its way), then
 * refreshed so it stays usable for agreement.
 */
export function shouldReport(value: bigint, own: OwnRead | undefined, now: number, maxAge: number, refreshMargin = 75): boolean {
  if (!own) return true;
  if (own.value !== value) return true;
  return now - own.observedAt >= maxAge - refreshMargin;
}

/** Parse a USDC amount such as "0.2" into token units (7 decimals). */
export function parseUsdc(s: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(s.trim());
  if (!m) throw new Error(`not a USDC amount: ${s}`);
  return BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? '').padEnd(7, '0'));
}

export const fmtUsdc = (u: bigint) => {
  const neg = u < 0n;
  const a = neg ? -u : u;
  const frac = String(a % 10_000_000n).padStart(7, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / 10_000_000n}${frac ? `.${frac}` : ''}`;
};

/**
 * The oracle refused this pair because the two reads disagree, and this reporter's feed still says the same.
 * Sending it again would only be refused again, so it waits until its own feed, or the other reporter, says something new.
 */
export function repeatsRefused(reports: { by: string; value: string; result: string }[], who: string, value: bigint): boolean {
  if (reports.at(-1)?.result !== 'RefusedDisagree') return false;
  return reports.filter((r) => r.by === who).at(-1)?.value === String(value);
}
