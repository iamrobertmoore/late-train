/** Every deposit on the escrow in use, with the oracle's answer for its train. Two or three ledger reads in all. */
import { CONTRACTS } from "../config";
import { isOurs, type DealRecord } from "../lib/escrow";
import type { MarketRecord, OracleRecord } from "../lib/model";
import { dealKey, toDealRecord } from "./escrow";
import { findMarkets } from "./find";
import { readEntries } from "./ledger";
import { readMarkets, readOracleEvents } from "./reads";
import { loadReceipts } from "./receipts";

/** The escrow keeps no count, so ids are asked for this many at a time until one is missing. */
const PROBE = 100;

export async function readDeposits(): Promise<DealRecord[]> {
  const out: DealRecord[] = [];
  for (let from = 0; ; from += PROBE) {
    const vals = await readEntries(Array.from({ length: PROBE }, (_, i) => dealKey(from + i)));
    vals.forEach((v, i) => v && out.push(toDealRecord(from + i, v)));
    if (vals.some((v) => !v)) return out.filter((d) => isOurs(d, CONTRACTS));
  }
}

export async function readAnswers(events: readonly string[]): Promise<Map<string, OracleRecord>> {
  const ids = [...new Set(events)];
  const got = await readOracleEvents(ids);
  return new Map(ids.flatMap((id, i) => (got[i] ? [[id, got[i]] as const] : [])));
}

/** The market naming each event's train: from the kept receipts where they say, else by searching the contract. */
export async function readTrains(events: readonly string[]): Promise<Map<string, MarketRecord>> {
  const kept = (await loadReceipts())?.trains ?? {};
  const known = events.flatMap((e) => (kept[e] === undefined ? [] : [kept[e]]));
  const out = new Map((known.length ? await readMarkets(known) : []).map((m) => [m.event, m]));
  const rest = events.filter((e) => !out.has(e));
  if (rest.length) for (const [e, m] of await findMarkets(rest)) out.set(e, m);
  return out;
}
