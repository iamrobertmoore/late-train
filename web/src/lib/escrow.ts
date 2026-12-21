/**
 * Pay on arrival: what the arrival escrow screens say and check. Pure: no network, no DOM.
 *
 * The arrival escrow holds testnet USDC for one train. Once the oracle's outcome is final,
 * anyone can release it: the recipient is paid if the train arrived within `max_delay`
 * seconds of its timetable, otherwise (late, or it did not run) the sender gets it back.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { delay, parseUsdc, shortId, usd } from "./format";
import { VOID, type OracleRecord } from "./model";
import { effectiveStatus } from "./oracle";

/** The longest "within N minutes" the form takes. */
export const MAX_MINUTES = 120;
export const DEFAULT_MINUTES = 10;

export type Check<T> = { ok: true; value: T } | { ok: false; error: string };

/** A Stellar address to pay: a G... account or a C... contract (a passkey account is one). */
export function checkRecipient(text: string, self?: string): Check<string> {
  const a = text.trim();
  if (a === "") return { ok: false, error: "Paste the Stellar address to pay, starting G or C." };
  if (/^M/.test(a)) return { ok: false, error: "Muxed (M...) addresses are not taken. Use the G address behind it." };
  if (/^S/.test(a)) return { ok: false, error: "That is a secret key. Never paste it anywhere; use the address that starts with G." };
  if (!StrKey.isValidEd25519PublicKey(a) && !StrKey.isValidContract(a)) {
    return { ok: false, error: "That is not a Stellar address. It should be 56 characters, starting G or C." };
  }
  if (self && a === self) return { ok: false, error: "That is your own account. Paste the address of who you are paying." };
  return { ok: true, value: a };
}

/** An amount of testnet USDC, in token units: above zero and no more than the balance, when known. */
export function checkAmount(text: string, balance?: bigint): Check<bigint> {
  const units = parseUsdc(text);
  if (units === null) return { ok: false, error: "Type an amount, for example 0.20." };
  if (units <= 0n) return { ok: false, error: "The amount must be more than $0.00." };
  if (balance !== undefined && units > balance) return { ok: false, error: `Your account holds ${usd(balance)}. Type that or less.` };
  return { ok: true, value: units };
}

/** "Within N minutes of its timetable": a whole number from 0 to MAX_MINUTES. */
export function checkMinutes(text: string): Check<number> {
  const t = text.trim();
  if (!/^\d{1,3}$/.test(t)) return { ok: false, error: `Type whole minutes, from 0 to ${MAX_MINUTES}.` };
  const n = Number(t);
  if (n > MAX_MINUTES) return { ok: false, error: `${MAX_MINUTES} minutes is the most this takes.` };
  return { ok: true, value: n };
}

/** The contract's `max_delay`, in seconds. */
export const maxDelaySeconds = (minutes: number): bigint => BigInt(minutes * 60);

function within(seconds: number): string {
  if (seconds <= 0) return "no later than its timetable";
  const m = seconds / 60;
  return Number.isInteger(m) ? `within ${m} ${m === 1 ? "minute" : "minutes"} of its timetable` : `within ${seconds} seconds of its timetable`;
}

export interface Terms {
  recipient: string;
  amount: bigint;
  /** "16:10", scheduled arrival, UK time. */
  due: string;
  /** "Wolverhampton". */
  to: string;
  maxDelay: number;
}

/** The one line the form shows before anyone signs. */
export function termsLine(t: Terms): string {
  return `Pays ${shortId(t.recipient)} ${usd(t.amount)} if the ${t.due} to ${t.to} arrives ${within(t.maxDelay)}. Otherwise you get it back. A cancelled train refunds you.`;
}

/** The deal as the contract stores it, with plain JS types. */
export interface DealRecord {
  id: number;
  sender: string;
  recipient: string;
  token: string;
  amount: bigint;
  oracle: string;
  /** Hex of the oracle event id. */
  event: string;
  maxDelay: number;
  released: boolean;
}

export type DealState = "waiting" | "proposed" | "disputed" | "pay" | "refund" | "paid" | "refunded";

export interface DealStatus {
  state: DealState;
  /** "Paid the recipient", "Waiting for the train". */
  title: string;
  text: string;
  /** True once the outcome is final and nothing has been released. */
  canRelease: boolean;
  /** Who the outcome pays (or paid), once it is final. */
  payee?: "recipient" | "sender";
}

/** Who a final outcome pays, exactly as `release` decides it. */
export function payeeFor(value: bigint, maxDelay: number): "recipient" | "sender" {
  return value !== VOID && value <= BigInt(maxDelay) ? "recipient" : "sender";
}

/** "It arrived 4 min late, inside the 10 minute limit." */
export function outcomeWhy(value: bigint, maxDelay: number): string {
  if (value === VOID) return "The train did not run.";
  const inside = value <= BigInt(maxDelay);
  const limit = maxDelay <= 0 ? "the timetable" : `the ${maxDelay % 60 === 0 ? `${maxDelay / 60} minute` : `${maxDelay} second`} limit`;
  return `It arrived ${delay(Number(value))}, ${inside ? (maxDelay <= 0 ? "no later than" : "inside") : maxDelay <= 0 ? "later than" : "past"} ${limit}.`;
}

/** What the deal page says: from the deal and its oracle event, at `now`. */
export function dealStatus(d: DealRecord, ev: OracleRecord | undefined, now: number): DealStatus {
  const status = ev ? effectiveStatus(ev, now) : "Open";
  const final = status === "Final" && ev !== undefined;
  const payee = final ? payeeFor(ev.value, d.maxDelay) : undefined;
  const why = final ? outcomeWhy(ev.value, d.maxDelay) : "";

  if (d.released) {
    // A released deal was paid from a final outcome; without the event read, say only that it is done.
    if (!payee) return { state: "paid", title: "Released", text: "The escrow has paid out.", canRelease: false };
    return payee === "recipient"
      ? { state: "paid", title: `Paid ${shortId(d.recipient)}`, text: `${why} The recipient was paid ${usd(d.amount)}.`, canRelease: false, payee }
      : { state: "refunded", title: `Refunded ${shortId(d.sender)}`, text: `${why} The sender got ${usd(d.amount)} back.`, canRelease: false, payee };
  }
  if (final) {
    return payee === "recipient"
      ? { state: "pay", title: `Ready to pay ${shortId(d.recipient)}`, text: `${why} Anyone can release it now; it pays the recipient ${usd(d.amount)}.`, canRelease: true, payee }
      : { state: "refund", title: `Ready to refund ${shortId(d.sender)}`, text: `${why} Anyone can release it now; it refunds the sender ${usd(d.amount)}.`, canRelease: true, payee };
  }
  if (status === "Proposed") {
    return { state: "proposed", title: "Outcome proposed", text: `The oracle has an outcome and it becomes final at the end of its dispute window.`, canRelease: false };
  }
  if (status === "Disputed") {
    return { state: "disputed", title: "Outcome disputed", text: "The oracle's outcome is frozen by a dispute. The escrow waits until the admin rules.", canRelease: false };
  }
  return {
    state: "waiting",
    title: "Waiting for the train",
    text: "The escrow holds the money until the oracle writes the arrival: both reporters must read the feed, fresh, and agree.",
    canRelease: false,
  };
}
