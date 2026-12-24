// A small local record of the markets this keeper opened: what train each one is about and
// every transaction it sent. It can always be rebuilt from chain (`keeper rebuild`).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type Reporter = 'a' | 'b';

export interface ReportTx {
  by: Reporter;
  hash: string;
  value: string;
  observedAt: number;
  result: string;
  read: string;
}

export interface MarketRecord {
  market: number;
  /** Oracle event id, hex. */
  event: string;
  subject: string;
  rid: string;
  trainid?: string;
  fromCrs: string;
  destCrs: string;
  /** Scheduled arrival at `destCrs`, Unix seconds. */
  sta: number;
  staLocal?: string;
  closesAt: number;
  notBefore: number;
  label: string;
  route: string;
  /** open: waiting for reads; decided: oracle final; settled/void: market paid out or refunded. */
  status: 'open' | 'decided' | 'settled-late' | 'settled-on-time' | 'void';
  outcome?: string;
  tx: { open?: string; list?: string; close?: string; reports: ReportTx[]; settle?: string; backs?: { hash: string; who: string; side: string; stake: string }[] };
  notes?: string[];
}

export interface State {
  oracle: string;
  market: string;
  markets: Record<string, MarketRecord>;
  /** First pay-on-arrival deal id not yet known to be released. */
  escrowFrom?: number;
  /** Events opened on the oracle whose market listing has not been confirmed yet. */
  pending: Record<string, { subject: string; openTx?: string; listTx?: string; listSignedAt?: number; candidate: unknown }>;
}

export const subjectFor = (rid: string, destCrs: string) => `gb-rail:arr:${rid}:${destCrs}`;

export function parseSubject(subject: string): { rid: string; destCrs: string } | null {
  const m = /^gb-rail:arr:(\d+):([A-Z]{3})$/.exec(subject);
  return m ? { rid: m[1], destCrs: m[2] } : null;
}

/** The oracle's event id: SHA-256 of the subject. */
export const eventIdOf = (subject: string): Buffer => createHash('sha256').update(subject, 'utf8').digest();

export function emptyState(oracle: string, market: string): State {
  return { oracle, market, markets: {}, pending: {} };
}

export function loadState(path: string, oracle: string, market: string): State | null {
  if (!existsSync(path)) return null;
  const s = JSON.parse(readFileSync(path, 'utf8')) as State;
  if (s.oracle !== oracle || s.market !== market) throw new Error(`state file ${path} is for other contracts; move it or run "keeper rebuild"`);
  s.pending ??= {};
  return s;
}

export function saveState(path: string, s: State): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, path);
}

export const openRecords = (s: State) => Object.values(s.markets).filter((m) => m.status === 'open' || m.status === 'decided');
