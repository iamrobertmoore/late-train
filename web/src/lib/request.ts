/**
 * A deposit request: a link a venue sends, with everything filled in but the train. It can say which station
 * the train must reach and by when, so a train to somewhere else is never offered. It lives in the part of
 * the address after the #, so no server sees it, and nothing is on chain until the payer locks a deal.
 * Pure: no network, no DOM.
 */
import { DEFAULT_MINUTES, checkAmount, checkMinutes, checkRecipient, type Check, type DealRecord } from "./escrow";
import { dayLabel, fromLondon, londonDate, usd, usdcExact } from "./format";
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

const query = (r: DepositRequest) => new URLSearchParams({ for: r.what, to: r.to, amount: usdcExact(r.amount), within: String(r.minutes), ...(r.at ? { at: r.at } : {}), ...(r.by ? { by: r.by } : {}), ...(r.on ? { on: r.on } : {}) });

/** "#/pay?for=Table+for+two&to=C...&amount=0.20&within=10&at=ECR&by=19:30&on=2026-12-30" */
export const requestHash = (r: DepositRequest): string => `#/pay?${query(r)}`;

/** The page of the deposit left for a request. It carries the request, so the page can say which booking it is for. */
export const bookedHash = (id: number, r: DepositRequest): string => `#/pay/${id}?${query(r)}`;

/** Why the signed-in account cannot answer a request, or nothing. The request has no boxes to say it under. */
export function requestProblem(r: Pick<DepositRequest, "to" | "amount">, account?: { address?: string; usdc?: bigint }): string | undefined {
  if (account?.address === r.to) return "This link pays the account you are signed in with. Open it in another browser, or send it to whoever is travelling.";
  if (account?.usdc !== undefined && r.amount > account.usdc) return `This link asks for ${usd(r.amount)} and your account holds ${usd(account.usdc)} of test money. Ask for a link for less.`;
  return undefined;
}

/**
 * Where a deposit falls short of the request its link names. The words in a link can be changed by whoever sends it, so
 * they are set against what the contract holds. Empty when the deposit is what was asked for, or better.
 */
export function shortfalls(r: DepositRequest, d: Pick<DealRecord, "recipient" | "amount" | "maxDelay">, train?: { toCrs?: string; dueAt: number; lockedAt: number }): string[] {
  const out: string[] = [];
  if (d.recipient !== r.to) out.push("It pays a different account from the one in the request.");
  if (d.amount < r.amount) out.push(`It holds ${usd(d.amount)}, and the request was for ${usd(r.amount)}.`);
  if (d.maxDelay < r.minutes * 60) out.push(`It goes back after ${Math.floor(d.maxDelay / 60)} min late, and the request was for ${r.minutes}.`);
  if (train && wanted(r) && !fits(r, train, train.lockedAt)) out.push(`The request was for a train ${wanted(r)}.`);
  return out;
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
