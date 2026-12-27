/** Formatting for prices, USDC amounts, times and delays. Pure functions, no DOM. */

export const BPS = 10_000n;
const UNIT = 10_000_000n; // testnet USDC has 7 decimals

/** Rounds a non-negative bigint ratio half up. */
function roundDiv(n: bigint, d: bigint): bigint {
  return (n * 2n + d) / (2n * d);
}

function withCommas(n: bigint): string {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * USDC token units to "$1,234.56", rounded half up to the cent. Negative values get a true minus sign.
 * Anything under a cent is shown exactly ("$0.001"), so real money never reads as "$0.00".
 */
export function usd(units: bigint, opts: { sign?: boolean } = {}): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const cents = roundDiv(abs, UNIT / 100n);
  const text = abs > 0n && abs < UNIT / 100n ? `$${usdcExact(abs)}` : `$${withCommas(cents / 100n)}.${(cents % 100n).toString().padStart(2, "0")}`;
  if (neg) return `\u2212${text}`;
  if (opts.sign && abs !== 0n) return `+${text}`;
  return text;
}

/** USDC token units to the exact decimal, trailing zeros trimmed: 19047619n -> "1.9047619". */
export function usdcExact(units: bigint): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const frac = (abs % UNIT).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${abs / UNIT}${frac ? `.${frac}` : ""}`;
}

/** Parses what a person typed ("1", "1.5", "$0.25") into token units, or null if it is not an amount. */
export function parseUsdc(text: string): bigint | null {
  const m = /^\s*\$?\s*(\d{0,9})(?:\.(\d{0,7}))?\s*$/.exec(text);
  if (!m || (m[1] === "" && (m[2] ?? "") === "")) return null;
  return BigInt(m[1] || "0") * UNIT + BigInt((m[2] ?? "").padEnd(7, "0"));
}

/** A price in basis points (per $1 paid out) to cents: 5250n -> "$0.53". */
export function price(bps: bigint): string {
  return usd((bps * UNIT) / BPS);
}

/** A price in basis points to the exact dollar figure: 5250n -> "$0.525". */
export function priceExact(bps: bigint): string {
  const whole = bps / BPS;
  const frac = (bps % BPS).toString().padStart(4, "0").replace(/0+$/, "");
  return `$${whole}.${frac.padEnd(2, "0")}`;
}

/** A price for the board's columns, always four places so the digits line up: 3340n -> "$0.3340". */
export function priceColumn(bps: bigint): string {
  return `$${bps / BPS}.${(bps % BPS).toString().padStart(4, "0")}`;
}

/** What a stake pays if its side wins, exactly as the contract computes it. */
export function payout(stake: bigint, priceBps: bigint): bigint {
  if (priceBps <= 0n) return 0n;
  return (stake * BPS) / priceBps;
}

const LONDON = "Europe/London";

function parts(unixSeconds: number, opts: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hourCycle: "h23", ...opts }).formatToParts(
    new Date(unixSeconds * 1000),
  )) {
    out[p.type] = p.value;
  }
  return out;
}

/** "14:04", UK time. */
export function hhmm(unixSeconds: number): string {
  const p = parts(unixSeconds, { hour: "2-digit", minute: "2-digit" });
  return `${p.hour}:${p.minute}`;
}

/** "14:04:31", UK time. */
export function hhmmss(unixSeconds: number): string {
  const p = parts(unixSeconds, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return `${p.hour}:${p.minute}:${p.second}`;
}

/** "Mon 21 Dec", UK date. */
export function dayLabel(unixSeconds: number): string {
  const p = parts(unixSeconds, { weekday: "short", day: "numeric", month: "short" });
  return `${p.weekday} ${p.day} ${p.month}`;
}

/** UK calendar date of a moment: { y, m, d }. */
export function londonDate(unixSeconds: number): { y: number; m: number; d: number; h: number; min: number } {
  const p = parts(unixSeconds, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute) };
}

/** The moment a UK wall-clock time happens, in unix seconds (handles GMT and BST). */
export function fromLondon(y: number, m: number, d: number, h: number, min: number): number {
  const guess = Date.UTC(y, m - 1, d, h, min) / 1000;
  const seen = londonDate(guess);
  const seenAsUtc = Date.UTC(seen.y, seen.m - 1, seen.d, seen.h, seen.min) / 1000;
  return guess - (seenAsUtc - guess);
}

/** A delay in seconds as people say it: 365 -> "6 min 5 s late", -40 -> "40 s early", 0 -> "on the minute". */
export function delay(seconds: number): string {
  if (seconds === 0) return "on the minute";
  const abs = Math.abs(seconds);
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  const text = m > 0 ? (s > 0 ? `${m} min ${s} s` : `${m} min`) : `${s} s`;
  return `${text} ${seconds > 0 ? "late" : "early"}`;
}

/** "12 s ago", "3 min ago", "2 h ago". */
export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ago`;
}

/** "GABC…K3A2". */
export function shortId(id: string, head = 4, tail = 4): string {
  return id.length <= head + tail + 1 ? id : `${id.slice(0, head)}…${id.slice(-tail)}`;
}

/** 1177 -> "1,177". */
export function count(n: number): string {
  return n.toLocaleString("en-GB");
}
