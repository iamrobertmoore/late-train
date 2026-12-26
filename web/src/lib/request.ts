/**
 * A deposit request: a link a venue sends, with everything filled in but the train. It can say which station
 * the train must reach and by when, so a train to somewhere else is never offered. It lives in the part of
 * the address after the #, so no server sees it, and nothing is on chain until the payer locks a deal.
 * Pure: no network, no DOM.
 */
import { DEFAULT_MINUTES, checkAmount, checkMinutes, checkRecipient, type Check } from "./escrow";
import { usdcExact } from "./format";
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

const minutesOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/**
 * Whether a train fits what the venue asked for. Times carry no date, so "by" reaches back twelve hours:
 * a table at 00:30 takes the 23:50, and one at 19:30 does not take the 07:42 of the morning after.
 */
export function fits(r: Pick<DepositRequest, "at" | "by">, train: { toCrs?: string; due: string }): boolean {
  if (r.at !== undefined && train.toCrs !== r.at) return false;
  return r.by === undefined || (minutesOf(r.by) - minutesOf(train.due) + 1440) % 1440 < 720;
}

/** "arriving at East Croydon by 19:30", or nothing when the link leaves both open. */
export function wanted(r: Pick<DepositRequest, "at" | "by">): string {
  const at = r.at === undefined ? "" : ` at ${STATIONS[r.at] ?? r.at}`;
  return at || r.by ? `arriving${at}${r.by ? ` by ${r.by}` : ""}` : "";
}

/** "#/pay?for=Table+for+two&to=C...&amount=0.20&within=10&at=ECR&by=19:30" */
export function requestHash(r: DepositRequest): string {
  return `#/pay?${new URLSearchParams({ for: r.what, to: r.to, amount: usdcExact(r.amount), within: String(r.minutes), ...(r.at ? { at: r.at } : {}), ...(r.by ? { by: r.by } : {}) })}`;
}

/** Reads a request back, or undefined when any part of it is missing or wrong. */
export function parseRequest(q: URLSearchParams): DepositRequest | undefined {
  const to = checkRecipient(q.get("to") ?? "");
  const amount = checkAmount(q.get("amount") ?? "");
  const minutes = checkMinutes(q.get("within") ?? String(DEFAULT_MINUTES));
  const what = checkWhat(q.get("for") ?? "");
  const at = q.get("at") ?? undefined;
  const by = q.get("by") ?? undefined;
  if (!to.ok || !amount.ok || !minutes.ok || !what.ok) return undefined;
  if ((at !== undefined && !Object.hasOwn(STATIONS, at)) || (by !== undefined && !CLOCK.test(by))) return undefined;
  return { to: to.value, amount: amount.value, minutes: minutes.value, what: what.value, ...(at ? { at } : {}), ...(by ? { by } : {}) };
}
