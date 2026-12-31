/** One account's deposits: the ones left for it, and the ones it left. Pure: no network, no DOM. */
import { dealStatus, isPractice, type DealRecord, type DealState } from "./escrow";
import type { OracleRecord } from "./model";

export interface DepositRow {
  id: number;
  event: string;
  amount: bigint;
  maxDelay: number;
  state: DealState;
  /** "Paid to the venue", "Waiting for the train". */
  title: string;
  practice: boolean;
}

export interface Deposits {
  /** Left for this account, newest first: what a venue reads. */
  toYou: DepositRow[];
  /** Left by this account, newest first. */
  byYou: DepositRow[];
  /** Still locked for this account, in token units. */
  held: bigint;
  /** Already paid to it. */
  paid: bigint;
}

export function depositsOf(address: string, deals: Iterable<DealRecord>, events: ReadonlyMap<string, OracleRecord>, now: number): Deposits {
  const out: Deposits = { toYou: [], byYou: [], held: 0n, paid: 0n };
  for (const d of [...deals].sort((a, b) => b.id - a.id)) {
    if (d.recipient !== address && d.sender !== address) continue;
    const ev = events.get(d.event);
    const st = dealStatus(d, ev, now);
    const row = { id: d.id, event: d.event, amount: d.amount, maxDelay: d.maxDelay, state: st.state, title: st.title, practice: isPractice(d, ev) };
    if (d.sender === address) out.byYou.push(row);
    if (d.recipient !== address) continue;
    out.toYou.push(row);
    if (st.state === "paid" && st.payee === "recipient") out.paid += d.amount;
    if (!d.released && st.payee !== "sender") out.held += d.amount;
  }
  return out;
}
