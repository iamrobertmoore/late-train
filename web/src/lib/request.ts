/**
 * A deposit request: a link a venue sends, with everything filled in but the train. It lives in the part of
 * the address after the #, so no server sees it, and nothing is on chain until the payer locks a deal.
 * Pure: no network, no DOM.
 */
import { DEFAULT_MINUTES, checkAmount, checkMinutes, checkRecipient, type Check } from "./escrow";
import { usdcExact } from "./format";

export interface DepositRequest {
  to: string;
  amount: bigint;
  minutes: number;
  /** What it is for, in the venue's words. */
  what: string;
}

export const MAX_WHAT = 40;

/** One line of plain text, short enough for a heading. */
export function checkWhat(text: string): Check<string> {
  const t = text.replace(/[\p{C}\s]+/gu, " ").trim();
  if (t === "") return { ok: false, error: "Say what it is for, for example Table for two." };
  if ([...t].length > MAX_WHAT) return { ok: false, error: `Keep it to ${MAX_WHAT} characters.` };
  return { ok: true, value: t };
}

/** "#/pay?for=Table+for+two&to=C...&amount=0.20&within=10" */
export function requestHash(r: DepositRequest): string {
  return `#/pay?${new URLSearchParams({ for: r.what, to: r.to, amount: usdcExact(r.amount), within: String(r.minutes) })}`;
}

/** Reads a request back, or undefined when any part of it is missing or wrong. */
export function parseRequest(q: URLSearchParams): DepositRequest | undefined {
  const to = checkRecipient(q.get("to") ?? "");
  const amount = checkAmount(q.get("amount") ?? "");
  const minutes = checkMinutes(q.get("within") ?? String(DEFAULT_MINUTES));
  const what = checkWhat(q.get("for") ?? "");
  if (!to.ok || !amount.ok || !minutes.ok || !what.ok) return undefined;
  return { to: to.value, amount: amount.value, minutes: minutes.value, what: what.value };
}
