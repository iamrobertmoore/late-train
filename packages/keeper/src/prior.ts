// Where a new route's price starts: the operator's published punctuality, as a small prior
// record seeded into the market contract before the route's first listing.
// Source and method: data/operator-punctuality.json.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Punctuality {
  recordedStops: number | null;
  within59s: number | null;
  within3min: number | null;
  within15min: number | null;
}

export interface OperatorPunctuality {
  /** The operator's name in the ORR table. */
  name: string;
  darwinCodes?: string[];
  darwinNames?: string[];
  quarter: Punctuality;
  annual: Punctuality;
  basis: 'annual' | 'quarter';
  /** Share of station stops reached 5 or more minutes late, 0 to 1. */
  lateShare: number;
  prior: { late: number; total: number };
}

export interface PunctualityTable {
  source: Record<string, unknown>;
  method: Record<string, string>;
  national: OperatorPunctuality;
  operators: OperatorPunctuality[];
}

export const DATA_PATH = fileURLToPath(new URL('../data/operator-punctuality.json', import.meta.url));

/** How many settled trains the prior is worth. */
export const PRIOR_TOTAL = 20;

export function loadPunctuality(path = DATA_PATH): PunctualityTable {
  return JSON.parse(readFileSync(path, 'utf8')) as PunctualityTable;
}

/**
 * Share arriving 5+ minutes late, from the percentages within 3 and within 15 minutes:
 * within 5 is read off a straight line between them (5 is 2/12 of the way from 3 to 15).
 */
export function lateShareFrom(within3: number, within15: number): number {
  const within5 = within3 + ((within15 - within3) * (5 - 3)) / (15 - 3);
  return Math.round((1 - within5 / 100) * 10_000) / 10_000;
}

export function priorFrom(lateShare: number, total = PRIOR_TOTAL): { late: number; total: number } {
  return { late: Math.round(lateShare * total), total };
}

const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();

export type OperatorMatch = { entry: OperatorPunctuality; by: 'code' | 'name' | 'national' };

/** The table entry for a Darwin operator: by code, then by name, else the national figure. */
export function operatorFor(t: PunctualityTable, train: { operatorCode?: string; operator?: string }): OperatorMatch {
  const code = (train.operatorCode ?? '').trim().toUpperCase();
  if (code) {
    const e = t.operators.find((o) => o.darwinCodes?.includes(code));
    if (e) return { entry: e, by: 'code' };
  }
  const name = norm(train.operator ?? '');
  if (name) {
    const e = t.operators.find((o) => norm(o.name) === name || o.darwinNames?.some((n) => norm(n) === name));
    if (e) return { entry: e, by: 'name' };
  }
  return { entry: t.national, by: 'national' };
}

export interface RouteStats {
  late: number;
  total: number;
}

export type SeedPlan = { seed: true; late: number; total: number } | { seed: false; reason: string };

/** Seed only a route with no record on the contract (the contract allows it once). */
export function seedPlan(stats: RouteStats, prior: { late: number; total: number }): SeedPlan {
  if (stats.total > 0 || stats.late > 0) return { seed: false, reason: `route has a record (${stats.late} late of ${stats.total})` };
  if (prior.total <= 0 || prior.late < 0 || prior.late > prior.total) return { seed: false, reason: 'no usable prior' };
  return { seed: true, late: prior.late, total: prior.total };
}

const BPS = 10_000;
const MIN_PRICE = 200;
const MAX_PRICE = 9_800;

/** The market contract's `prices`: (late + 1) / (total + 2), plus the margin, clamped to [2%, 98%]. Basis points. */
export function pricesBps(st: RouteStats, marginBps: number): { late: number; onTime: number } {
  const pLate = Math.floor(((st.late + 1) * BPS) / (st.total + 2));
  const withMargin = (p: number) => Math.min(MAX_PRICE, Math.max(MIN_PRICE, Math.floor((p * (BPS + marginBps)) / BPS)));
  return { late: withMargin(pLate), onTime: withMargin(BPS - pLate) };
}

/** "$0.36" for 3600 bps (the price of a stake that pays $1). */
export const fmtPrice = (bps: number) => `$${(bps / BPS).toFixed(3).replace(/0$/, '')}`;
