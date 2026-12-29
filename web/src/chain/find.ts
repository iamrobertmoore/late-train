/**
 * The market that names an oracle event's train. A deposit stores only the event, and the board keeps only recent
 * markets, so an older deposit's page looks its train up here.
 */
import type { MarketRecord } from "../lib/model";
import { BATCH } from "./ledger";
import { marketCount, readMarkets } from "./reads";
import { loadReceipts } from "./receipts";

/** These events' markets, read newest first until each is found or there are no more to read. */
export async function findMarkets(events: readonly string[]): Promise<Map<string, MarketRecord>> {
  const want = new Set(events);
  const out = new Map<string, MarketRecord>();
  for (let end = want.size ? await marketCount() : 0; end > 0 && out.size < want.size; end -= BATCH) {
    const from = Math.max(0, end - BATCH);
    for (const m of await readMarkets(Array.from({ length: end - from }, (_, i) => from + i))) if (want.has(m.event)) out.set(m.event, m);
  }
  return out;
}

/** One event's market: the one the kept receipts point to, checked against the contract, or a search. */
export async function findMarket(event: string): Promise<MarketRecord | null> {
  const id = (await loadReceipts())?.trains?.[event];
  const [kept] = id === undefined ? [] : await readMarkets([id]);
  return kept?.event === event ? kept : ((await findMarkets([event])).get(event) ?? null);
}
