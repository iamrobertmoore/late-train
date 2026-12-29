/**
 * The transactions behind finished deposits and backed trains, written down once. The RPC forgets events after
 * about a week, and reading a week of them takes a while, so `scripts/build-receipts.ts` keeps what it finds in
 * a file and the pages read that first. Every entry is a transaction hash anyone can open.
 * Pure: no network, no DOM.
 */
import type { Side } from "./model";

export interface DealTxs {
  lock?: { hash: string; at: number };
  release?: { hash: string; at: number; to: string };
}

/** Two reads the oracle turned down for being too far apart, and the transaction that did it. */
export interface RefusedPair {
  hash: string;
  at: number;
  /** Seconds late, as each reporter read it. */
  reads: { reporter: string; value: number }[];
}

export interface MarketReceipt {
  listed?: string;
  settled?: { hash: string; at: number; poolResult: bigint };
  backed: { hash: string; at: number; who: string; side: Side; stake: bigint; payout: bigint }[];
}

export interface Receipts {
  version: 1;
  contracts: { escrow: string; escrowV1: string; market: string; oracle: string };
  /** When it was written, unix seconds. */
  asOf: number;
  /** The ledger it covers up to: anything after comes from the chain. */
  ledger: number;
  deals: Record<string, DealTxs>;
  /** Markets somebody backed. */
  markets: Record<string, MarketReceipt>;
  /** By oracle event (hex): the last disagreement on a train a deposit was riding on. */
  refused: Record<string, RefusedPair>;
  /** By oracle event (hex): the market that names the train a deposit is riding on. */
  trains?: Record<string, number>;
}

const big = (_: string, v: unknown) => (typeof v === "bigint" ? { $n: v.toString() } : v);
const unbig = (_: string, v: unknown) => {
  const n = v !== null && typeof v === "object" ? (v as { $n?: unknown }).$n : undefined;
  return typeof n === "string" ? BigInt(n) : v;
};

export const encodeReceipts = (r: Receipts): string => JSON.stringify(r, big) + "\n";

/** The file's contents, or undefined when it is not one of ours for these contracts. */
export function decodeReceipts(text: string, contracts: Receipts["contracts"]): Receipts | undefined {
  try {
    const r = JSON.parse(text, unbig) as Receipts;
    const same = (Object.keys(contracts) as (keyof Receipts["contracts"])[]).every((k) => r.contracts[k] === contracts[k]);
    return r.version === 1 && same && r.ledger > 0 && !!r.deals && !!r.markets && !!r.refused ? r : undefined;
  } catch {
    return undefined;
  }
}

/** `next` on top of `prev`: what was found before is never dropped because the chain's events have since expired. */
export function mergeReceipts(prev: Receipts | undefined, next: Receipts): Receipts {
  if (!prev) return next;
  const deals = { ...prev.deals };
  for (const [id, d] of Object.entries(next.deals)) deals[id] = { ...deals[id], ...d };
  const markets = { ...prev.markets };
  for (const [id, m] of Object.entries(next.markets)) {
    const old = markets[id];
    const fresh = m.backed.filter((b) => !old?.backed.some((o) => o.hash === b.hash));
    markets[id] = { ...old, ...m, backed: [...(old?.backed ?? []), ...fresh].sort((a, b) => a.at - b.at) };
  }
  return { ...next, deals, markets, refused: { ...prev.refused, ...next.refused }, trains: { ...prev.trains, ...next.trains } };
}
