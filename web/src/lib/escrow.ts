/**
 * Pay on arrival: what the arrival escrow screens say and check. Pure: no network, no DOM.
 *
 * The arrival escrow holds testnet USDC for one train. Once the oracle's outcome is final,
 * anyone can release it: the recipient is paid if the train arrived within `max_delay`
 * seconds of its timetable, otherwise (late, or it did not run) the sender gets it back. If the
 * oracle has no final outcome by the deal's refund time, the sender gets it back then.
 */
import { StrKey } from "@stellar/stellar-sdk";
import { dayLabel, delay, hhmm, parseUsdc, shortId, usd } from "./format";
import { VOID, type OracleRecord } from "./model";
import { effectiveStatus } from "./oracle";

/** The longest "within N minutes" the form takes. */
export const MAX_MINUTES = 120;
export const DEFAULT_MINUTES = 10;
/** This long after its refund time the contract refunds an unreleased deal without asking the oracle. */
export const GRACE = 7 * 86_400;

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

/** One cent, in token units. */
const CENT = 100_000n;

/** An amount of testnet USDC, in token units: whole cents, from one up to the balance when known. */
export function checkAmount(text: string, balance?: bigint): Check<bigint> {
  const units = parseUsdc(text);
  if (units === null) return { ok: false, error: "Type an amount, for example 0.20." };
  if (units < CENT) return { ok: false, error: "The least you can leave is $0.01." };
  if (units % CENT !== 0n) return { ok: false, error: "Use whole cents, for example 0.20." };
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

/** How long after the due time a deal waits for the oracle before the payer can have the money back. */
export const REFUND_AFTER = 6 * 3600;

/** The contract's `max_delay`, in seconds. */
export const maxDelaySeconds = (minutes: number): bigint => BigInt(minutes * 60);

/** "18:36", or "18:36 on Wed 30 Dec" when that is not the day it is `now`. */
export function clock(at: number, now: number): string {
  return dayLabel(at) === dayLabel(now) ? hhmm(at) : `${hhmm(at)} on ${dayLabel(at)}`;
}

function within(seconds: number): string {
  if (seconds <= 0) return "no later than its timetable";
  const m = seconds / 60;
  return Number.isInteger(m) ? `within ${m} ${m === 1 ? "minute" : "minutes"} of its timetable` : `within ${seconds} seconds of its timetable`;
}

/** The train a practice deposit goes on: the soonest with five minutes left to sign in and lock, or the one open longest. */
export function practiceTrain<T extends { closesAt: number }>(rows: T[], now: number): T | undefined {
  const soonest = [...rows].sort((a, b) => a.closesAt - b.closesAt);
  return soonest.find((r) => r.closesAt - now >= 300) ?? soonest.at(-1);
}

export interface Terms {
  recipient: string;
  /** What to call the recipient, when this site knows them: "the practice venue". */
  name?: string;
  amount: bigint;
  /** Scheduled arrival, unix seconds. */
  dueAt: number;
  now: number;
  /** "Wolverhampton". */
  to: string;
  /** "Birmingham New Street". Two trains can reach one station in the same minute, so the line says where it starts. */
  from?: string;
  maxDelay: number;
  /** When an undecided deal refunds the payer, unix seconds. */
  refundAt: number;
}

/** The one line the form shows before anyone signs. */
export function termsLine(t: Terms): string {
  return `Pays ${t.name ?? shortId(t.recipient)} ${usd(t.amount)} if the ${hhmm(t.dueAt)} ${t.from ? `from ${t.from} ` : ""}to ${t.to}${dayLabel(t.dueAt) === dayLabel(t.now) ? "" : ` on ${dayLabel(t.dueAt)}`} arrives ${within(t.maxDelay)}. Otherwise you get it back. A cancelled train refunds you, and so does one with no result by ${clock(t.refundAt, t.now)}.`;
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
  /** When a deal with no final outcome refunds the sender, unix seconds. Absent on the first escrow. */
  refundAt?: number;
  released: boolean;
}

/** Circle's testnet USDC and this project's oracle. */
interface Ours {
  usdc: string;
  oracle: string;
}

/** Whether a deal is in testnet USDC and decided by this project's oracle, like every deal made on this site. */
export const isOurs = (d: Pick<DealRecord, "token" | "oracle">, ours: Ours): boolean => d.token === ours.usdc && d.oracle === ours.oracle;

/** When a deposit was locked, beside the two moments after which its payer could already have known the answer. */
export interface LockTiming {
  lockedAt?: number;
  /** When the train's market stopped taking money: two minutes before it was due, or once it was forecast late. */
  closedAt?: number;
  /** When the oracle settled the train, if it has. */
  decidedAt?: number;
}

/** A lock sent just before closing can land in a ledger just after it. */
const LOCK_GRACE = 30;

/**
 * What is wrong with a deal someone was sent a link to. Anyone can lock any token against any oracle, their
 * own included, and the contract does not ask whether the train is already in, so the page must say so before
 * the recipient relies on it. Empty when nothing is.
 */
export function dealWarnings(d: DealRecord, ours: Ours, dueAt?: number, t: LockTiming = {}): string[] {
  const out: string[] = [];
  if (d.token !== ours.usdc) out.push(`It holds another token (${shortId(d.token)}), not Circle's testnet USDC.`);
  if (d.oracle !== ours.oracle) out.push(`It asks another oracle (${shortId(d.oracle)}), which may answer to whoever made the deal.`);
  if (d.refundAt !== undefined && dueAt !== undefined && d.refundAt < dueAt + 3600) {
    out.push(`It refunds the payer from ${hhmm(d.refundAt)}, which leaves the oracle little or no time after the ${hhmm(dueAt)} is due.`);
  }
  if (t.lockedAt !== undefined) {
    if (t.decidedAt !== undefined && t.lockedAt >= t.decidedAt) out.push(`It was locked at ${hhmm(t.lockedAt)}, after the oracle had settled this train at ${hhmm(t.decidedAt)}. Whoever locked it could see the answer first.`);
    else if (t.closedAt !== undefined && t.lockedAt > t.closedAt + LOCK_GRACE) out.push(`It was locked at ${hhmm(t.lockedAt)}, after deposits on this train closed at ${hhmm(t.closedAt)}. By then it may have been known to be late.`);
  }
  return out;
}

/** The refund time of a practice deposit, this long after it is made. */
export const PRACTICE_REFUND = 7 * 86_400;

/**
 * Whether a deposit was made on a train already in, to see one finish at once. This site gives a real deposit six
 * hours after the train is due and a practice one seven days, so the contract's own record tells them apart. (The
 * order of events would not: a train that gets in early is decided before it is due.) They are never counted with
 * the deposits that waited for a train.
 */
export function isPractice(d: Pick<DealRecord, "refundAt">, ev: Pick<OracleRecord, "status" | "decidedAt"> | undefined): boolean {
  return d.refundAt !== undefined && ev?.status === "Final" && d.refundAt >= ev.decidedAt + 86_400;
}

/** The two trains to practise on: the last clearly late one and the last clearly on time, each already settled. */
export function finishedTrains<T extends { status: string; outcome?: bigint; closesAt: number; id: number }>(markets: Iterable<T>, limit = DEFAULT_MINUTES * 60): { late?: T; onTime?: T } {
  const done = [...markets].filter((m) => m.outcome !== undefined && (m.status === "SettledLate" || m.status === "SettledOnTime")).sort((a, b) => b.closesAt - a.closesAt || b.id - a.id);
  return { late: done.find((m) => m.outcome! > BigInt(limit)), onTime: done.find((m) => m.outcome! <= 60n) };
}

/** "3 h 30 min", "12 min". */
export function span(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const h = Math.floor(min / 60);
  return h === 0 ? `${min} min` : min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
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

/**
 * Who a released deal went to, as far as the oracle's event shows. An undecided event reads as
 * zero, so its value says nothing: the deal can only have been refunded. When the decision came
 * after the refund time the release may have come first, so only a refund either way is certain.
 */
export function releasedTo(d: DealRecord, ev: OracleRecord): "recipient" | "sender" | undefined {
  if (ev.status === "Open" || ev.status === "Disputed") return "sender";
  const payee = payeeFor(ev.value, d.maxDelay);
  return payee === "recipient" && d.refundAt !== undefined && ev.decidedAt >= d.refundAt ? undefined : payee;
}

/** "It arrived 4 min late, inside the 10 minute limit." */
export function outcomeWhy(value: bigint, maxDelay: number): string {
  if (value === VOID) return "The train did not run.";
  const inside = value <= BigInt(maxDelay);
  const limit = maxDelay <= 0 ? "the timetable" : `the ${maxDelay % 60 === 0 ? `${maxDelay / 60} minute` : `${maxDelay} second`} limit`;
  return `It arrived ${delay(Number(value))}, ${inside ? (maxDelay <= 0 ? "no later than" : "inside") : maxDelay <= 0 ? "later than" : "past"} ${limit}.`;
}

/** What the deal page says: from the deal, its oracle event and, once found, the address its release paid, at `now`. */
export function dealStatus(d: DealRecord, ev: OracleRecord | undefined, now: number, paidTo?: string): DealStatus {
  const status = ev ? effectiveStatus(ev, now) : "Open";
  const final = status === "Final" && ev !== undefined;
  const payee = final ? payeeFor(ev.value, d.maxDelay) : undefined;
  const why = final ? outcomeWhy(ev.value, d.maxDelay) : "";
  // With no final outcome by the refund time, the contract refunds the sender.
  const timedOut = !final && d.refundAt !== undefined && now >= d.refundAt;
  const noAnswer = timedOut ? `There was no agreed arrival time by ${hhmm(d.refundAt!)}.` : "";

  if (d.released) {
    const to = paidTo === d.recipient ? "recipient" : paidTo === d.sender ? "sender" : ev && releasedTo(d, ev);
    if (to === "sender" && payee === "recipient") {
      return { state: "refunded", title: "Refunded the payer", text: `The recipient had not been paid by ${hhmm(d.refundAt ?? now)}. The payer got ${usd(d.amount)} back.`, canRelease: false, payee: "sender" };
    }
    if (timedOut && ev) return { state: "refunded", title: "Refunded the payer", text: `${noAnswer} The payer got ${usd(d.amount)} back.`, canRelease: false, payee: "sender" };
    // Otherwise it was paid from a final outcome; without the event read, say only that it is done.
    if (!payee || !to) return { state: "paid", title: "Released", text: "The money has been paid out.", canRelease: false };
    return payee === "recipient"
      ? { state: "paid", title: "Paid the recipient", text: `${why} The recipient was paid ${usd(d.amount)}.`, canRelease: false, payee }
      : { state: "refunded", title: "Refunded the payer", text: `${why} The payer got ${usd(d.amount)} back.`, canRelease: false, payee };
  }
  if (d.refundAt !== undefined && now >= d.refundAt + GRACE) {
    return { state: "refund", title: "Ready to refund the payer", text: `Nobody released it within 7 days of its refund time, so it goes back. Anyone can release it now; it refunds the payer ${usd(d.amount)}.`, canRelease: true, payee: "sender" };
  }
  if (final) {
    return payee === "recipient"
      ? { state: "pay", title: "Ready to pay the recipient", text: `${why} Anyone can release it now; it pays the recipient ${usd(d.amount)}.`, canRelease: true, payee }
      : { state: "refund", title: "Ready to refund the payer", text: `${why} Anyone can release it now; it refunds the payer ${usd(d.amount)}.`, canRelease: true, payee };
  }
  if (timedOut) {
    return { state: "refund", title: "Ready to refund the payer", text: `${noAnswer} Anyone can release it now; it refunds the payer ${usd(d.amount)}.`, canRelease: true, payee: "sender" };
  }
  if (status === "Proposed") {
    return { state: "proposed", title: "Outcome proposed", text: "The arrival time is in. It becomes final if nobody questions it before its waiting time ends.", canRelease: false };
  }
  if (status === "Disputed") {
    return { state: "disputed", title: "Outcome disputed", text: "The arrival time has been questioned. The money stays locked until that is settled.", canRelease: false };
  }
  if (ev && ev.refusals > 0) {
    return {
      state: "waiting",
      title: "No answer yet: a check was refused",
      text:
        "One check of this train was too old, or the two were too far apart, so it did not count. Nothing is decided and the money stays locked." +
        (d.refundAt === undefined ? "" : ` If the checks never agree, the payer gets it back from ${hhmm(d.refundAt)}.`),
      canRelease: false,
    };
  }
  return {
    state: "waiting",
    title: "Waiting for the train",
    text:
      "The money is locked until the train is in and two separate checks agree on when it arrived." +
      (d.refundAt === undefined ? "" : ` With no result by ${hhmm(d.refundAt)}, the payer gets it back.`),
    canRelease: false,
  };
}
