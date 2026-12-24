/** The shape of a recorded evening, as build.ts writes it and the replay plays it. All times are unix seconds. */

export interface ReplayReport {
  /** Ledger close time of the report transaction: when the read reached the chain. */
  at: number;
  tx: string;
  reporter: string;
  /** Seconds late at the destination (negative is early). */
  value: number;
  /** When the reporter read the source. */
  observedAt: number;
  /** What the source said, as the keeper logged it, e.g. "arrived 16:07:11 (+1m11s)". */
  said?: string;
  /** Which source the reporter read. */
  source?: string;
}

export interface ReplayBack {
  at: number;
  tx: string;
  who: string;
  side: "late" | "ontime";
  stake: number;
  payout: number;
}

export interface ReplayMarket {
  id: number;
  label: string;
  route: string;
  subject: string;
  event: string;
  headcode?: string;
  closesAt: number;
  lateAfter: number;
  notBefore: number;
  priceLate: number;
  priceOn: number;
  listedAt: number;
  listTx: string;
  openTx?: string;
  backs: ReplayBack[];
  reports: ReplayReport[];
  /** Ledger times of refused reports on this event. */
  refusals: number[];
  decidedAt: number;
  disputeWindow: number;
  value: number;
  settledAt: number;
  settleTx: string;
  status: "SettledLate" | "SettledOnTime" | "Void";
  outcome: number;
  poolResult: number;
}

/** A pay-on-arrival deal on one of the replayed trains, released during the replay. */
export interface ReplayDeal {
  id: number;
  /** The replayed market on the same oracle event. */
  market: number;
  amount: number;
  /** Pays the recipient if the delay is at most this many seconds. */
  maxDelay: number;
  /** Who the release paid, from the final outcome. */
  payee: "recipient" | "sender";
  releasedAt: number;
  releaseTx: string;
}

/** One read of a recorded train that changed what the board would show. */
export interface WatchPoint {
  at: number;
  /** Expected arrival, unix seconds, while the train runs. */
  eta?: number;
  atd?: number;
  ata?: number;
}

/** A real train read minute by minute from two sources. Not a market: nothing was listed for it. */
export interface ReplayWatched {
  rid: string;
  headcode: string;
  operator: string;
  fromCrs: string;
  toCrs: string;
  from: string;
  to: string;
  std: number;
  sta: number;
  points: WatchPoint[];
  /** Did the second source say the same thing in every cycle? */
  agree: boolean;
  reads: number;
}

export interface ReplayData {
  v: 1;
  /** "2026-12-21". */
  recordedOn: string;
  /** "Replay of real trains recorded on 21 Dec 2026". */
  title: string;
  start: number;
  end: number;
  market: string;
  oracle: string;
  reporters: string[];
  cfg: { maxAge: number; tolerance: number };
  markets: ReplayMarket[];
  watched: ReplayWatched[];
  /** Pay-on-arrival deals released on these trains. */
  deals?: ReplayDeal[];
  /** Markets on the contract left out of the replay, and why. */
  left: { id: number; why: string }[];
}
