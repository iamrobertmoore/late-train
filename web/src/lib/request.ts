/**
 * A deposit request: a link a venue sends, with everything filled in but the train. It can say which station
 * the train must reach and by when, so a train to somewhere else is never offered. It lives in the part of
 * the address after the #, so no server sees it, and nothing is on chain until the payer locks a deal.
 * Pure: no network, no DOM.
 */
import { DEFAULT_MINUTES, checkAmount, checkMinutes, checkRecipient, type Check } from "./escrow";
import { dayLabel, fromLondon, londonDate, usdcExact } from "./format";
import { STATIONS } from "./stations";

export interface DepositRequest {
  to: string;
  amount: bigint;
  minutes: number;
  /** What it is for, in the venue's words. */
  what: string;
  /** The station the train must arrive at, as a CRS code. Absent: any listed one. */
  at?: string;
  /** The latest scheduled arrival, "19:30", UK time. Absent: any. */
  by?: string;
  /** The day of the booking, "2026-12-30". Absent: the next time it is `by`, or any day. */
  on?: string;
}

export const MAX_WHAT = 40;

/** One line of plain text, short enough for a heading. */
export function checkWhat(text: string): Check<string> {
  const t = text.replace(/[\p{C}\s]+/gu, " ").trim();
  if (t === "") return { ok: false, error: "Say what it is for, for example Table for two." };
  if ([...t].length > MAX_WHAT) return { ok: false, error: `Keep it to ${MAX_WHAT} characters.` };
  return { ok: true, value: t };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

const DAY = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const dayParts = (day: string) => day.split("-").map(Number) as [number, number, number];

/** A day that exists: 31 February does not. */
function isDay(text: string): boolean {
  if (!DAY.test(text)) return false;
  const [y, m, d] = dayParts(text);
  const got = londonDate(fromLondon(y, m, d, 12, 0));
  return got.m === m && got.d === d;
}

/** The moment "by" means, UK time: on the day asked for, or the next time the clock says it. */
function deadline(by: string, on: string | undefined, now: number): number {
  const [h, min] = by.split(":").map(Number) as [number, number];
  if (on !== undefined) return fromLondon(...dayParts(on), h, min);
  const t = londonDate(now);
  const today = fromLondon(t.y, t.m, t.d, h, min);
  return today >= now ? today : today + 86_400;
}

/**
 * Whether a train fits what the venue asked for. "By" reaches back twelve hours from the booking: a table at 00:30
 * takes the 23:50 of the evening before, and one at 19:30 does not take the 07:12 of that morning.
 */
export function fits(r: Pick<DepositRequest, "at" | "by" | "on">, train: { toCrs?: string; dueAt: number }, now: number): boolean {
  if (r.at !== undefined && train.toCrs !== r.at) return false;
  if (r.by !== undefined) {
    const end = deadline(r.by, r.on, now);
    return train.dueAt <= end && train.dueAt > end - 12 * 3600;
  }
  if (r.on === undefined) return true;
  const t = londonDate(train.dueAt);
  const [y, m, d] = dayParts(r.on);
  return t.y === y && t.m === m && t.d === d;
}

/** "arriving at East Croydon by 19:30 on Wed 30 Dec", or nothing when the link leaves it all open. */
export function wanted(r: Pick<DepositRequest, "at" | "by" | "on">): string {
  const at = r.at === undefined ? "" : ` at ${STATIONS[r.at] ?? r.at}`;
  const on = r.on === undefined ? "" : ` on ${dayLabel(fromLondon(...dayParts(r.on), 12, 0))}`;
  return at || r.by || on ? `arriving${at}${r.by ? ` by ${r.by}` : ""}${on}` : "";
}

/** "#/pay?for=Table+for+two&to=C...&amount=0.20&within=10&at=ECR&by=19:30&on=2026-12-30" */
export function requestHash(r: DepositRequest): string {
  return `#/pay?${new URLSearchParams({ for: r.what, to: r.to, amount: usdcExact(r.amount), within: String(r.minutes), ...(r.at ? { at: r.at } : {}), ...(r.by ? { by: r.by } : {}), ...(r.on ? { on: r.on } : {}) })}`;
}

/** Reads a request back, or undefined when any part of it is missing or wrong. */
export function parseRequest(q: URLSearchParams): DepositRequest | undefined {
  const to = checkRecipient(q.get("to") ?? "");
  const amount = checkAmount(q.get("amount") ?? "");
  const minutes = checkMinutes(q.get("within") ?? String(DEFAULT_MINUTES));
  const what = checkWhat(q.get("for") ?? "");
  const at = q.get("at") ?? undefined;
  const by = q.get("by") ?? undefined;
  const on = q.get("on") ?? undefined;
  if (!to.ok || !amount.ok || !minutes.ok || !what.ok) return undefined;
  if ((at !== undefined && !Object.hasOwn(STATIONS, at)) || (by !== undefined && !CLOCK.test(by)) || (on !== undefined && !isDay(on))) return undefined;
  return { to: to.value, amount: amount.value, minutes: minutes.value, what: what.value, ...(at ? { at } : {}), ...(by ? { by } : {}), ...(on ? { on } : {}) };
}
