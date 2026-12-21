// Darwin gives times as UK local wall-clock strings with no offset ("2026-12-21T15:57:00").
// These helpers turn them into Unix seconds and back, through Europe/London, so the same
// code is right in GMT and in BST.

const LONDON = 'Europe/London';
const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: LONDON,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function wallOf(epochSec: number): Wall {
  const p: Record<string, number> = {};
  for (const x of parts.formatToParts(new Date(epochSec * 1000))) {
    if (x.type !== 'literal') p[x.type] = Number(x.value);
  }
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** A Darwin time string, or null for Darwin's "not set" values (missing, empty, year 0001). */
export function darwinTime(s: unknown): string | null {
  if (typeof s !== 'string' || s.length < 16 || s.startsWith('0001')) return null;
  return s;
}

/** Unix seconds for a UK local wall-clock time such as "2026-12-21T15:57:00". */
export function londonToEpoch(local: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(local);
  if (!m) throw new Error(`not a Darwin time: ${local}`);
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0));
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s) / 1000;
  // London is UTC or UTC+1. Try both offsets and keep the one that round-trips.
  for (const off of [0, 3600]) {
    const t = asUtc - off;
    const w = wallOf(t);
    if (w.y === y && w.mo === mo && w.d === d && w.h === h && w.mi === mi) return t;
  }
  // A wall time inside the spring-forward gap does not exist; treat it as GMT.
  return asUtc;
}

/** UK local wall-clock "YYYYMMDDTHHMMSS", the time format of the staff board URLs. */
export function boardTime(epochSec: number): string {
  const w = wallOf(Math.floor(epochSec));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${w.y}${p(w.mo)}${p(w.d)}T${p(w.h)}${p(w.mi)}${p(w.s)}`;
}

/** "HH:MM" in UK local time. */
export function londonHhmm(epochSec: number): string {
  const w = wallOf(Math.floor(epochSec));
  return `${String(w.h).padStart(2, '0')}:${String(w.mi).padStart(2, '0')}`;
}

/**
 * Seconds from the scheduled arrival to the actual one (negative when early).
 * Darwin times carry a date, but a service that runs past midnight can be given the
 * wrong one by a client that only kept the clock time. A gap of more than 12 hours is
 * read as the other side of midnight.
 */
export function delaySeconds(sta: string, ata: string): number {
  let d = londonToEpoch(ata) - londonToEpoch(sta);
  const DAY = 86_400;
  while (d > DAY / 2) d -= DAY;
  while (d < -DAY / 2) d += DAY;
  return d;
}
