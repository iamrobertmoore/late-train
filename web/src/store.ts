/** Everything the screens show, read from testnet and refreshed by polling. */
import { POLL_MS } from "./config";
import { EventFeed } from "./chain/events";
import { BATCH } from "./chain/ledger";
import { marketCount, readMarkets, readOracleConfig, readOracleEvents, readPool, type PoolState } from "./chain/reads";
import type { MarketRecord, OracleRecord } from "./lib/model";
import type { OracleConfig } from "./lib/oracle";

export interface State {
  markets: Map<number, MarketRecord>;
  oracle: Map<number, OracleRecord>;
  pool?: PoolState;
  oracleCfg?: OracleConfig;
  events: EventFeed;
  /** The week's deposits and withdrawals have been read, so an empty list means there were none. */
  eventsRead?: boolean;
  /** When the last full read finished, unix seconds. */
  updatedAt?: number;
  error?: string;
  /** The newest markets are in: enough for the board. */
  loaded: boolean;
  /** How many markets the contract has listed. */
  count?: number;
}

type Listener = (s: State) => void;

const events = new EventFeed();
export const state: State = { markets: new Map(), oracle: new Map(), events, loaded: false };

const listeners = new Set<Listener>();
let watched: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;
let again = false;

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of listeners) fn(state);
}

/** Asks the store to keep the oracle read fresh for one market (the open detail page). */
export function watch(id: number | undefined): void {
  watched = id;
  if (id !== undefined) events.wantMarket(id);
  if (id === undefined || state.oracle.has(id)) return;
  // A read already under way was asked before this market was on screen, so another follows it.
  if (polling) again = true;
  else void refresh();
}

const now = () => Math.floor(Date.now() / 1000);

/**
 * Markets whose oracle event is worth reading: open ones near or past their close, the one on screen, and one that has
 * settled since it was last read (`was`), because what the oracle said before that is out of date.
 */
export function needsOracle(m: Pick<MarketRecord, "status" | "closesAt">, was: MarketRecord["status"] | undefined, seen: boolean, onScreen: boolean, at: number): boolean {
  if (onScreen) return true;
  if (m.status !== "Open") return !seen || was === "Open";
  return at >= m.closesAt - 120;
}

/** Reads these markets, then the oracle's word on those that need it. */
async function readBatch(ids: number[]): Promise<void> {
  const found = await readMarkets(ids);
  const ask = found.filter((m) => needsOracle(m, state.markets.get(m.id)?.status, state.oracle.has(m.id), m.id === watched, now()));
  for (const m of found) state.markets.set(m.id, m);
  const answers = await readOracleEvents(ask.map((m) => m.event));
  answers.forEach((e, i) => e && state.oracle.set(ask[i]!.id, e));
}

/**
 * The keeper lists trains up to 26 hours ahead, and stakes go back 6 hours after a market closes, so nothing
 * listed long before that can still be open.
 */
const LIVE_FOR = 33 * 3600;

/** A batch, newest first, reaches back past everything that could still be open. */
export function reachesHistory(batch: Pick<MarketRecord, "status" | "closesAt">[], at: number): boolean {
  return batch.length > 0 && batch.every((m) => m.status !== "Open" && m.closesAt < at - LIVE_FOR);
}

/** Every id below this has settled and is history: the record counts it, the board does not read it. */
let floor = 0;

async function poll(): Promise<void> {
  const [count, pool, cfg] = await Promise.all([marketCount(), readPool(), state.oracleCfg ?? readOracleConfig()]);
  state.count = count;
  state.pool = pool;
  state.oracleCfg = cfg;
  // Newest first, with the market on screen, so the board never waits for older ones.
  const wanted = Array.from({ length: Math.max(0, count - floor) }, (_, i) => count - 1 - i).filter((i) => {
    const m = state.markets.get(i);
    return !m || m.status === "Open" || !state.oracle.has(i);
  });
  if (watched !== undefined && watched < count) wanted.unshift(watched);
  const ids = [...new Set(wanted)];
  await readBatch(ids.slice(0, BATCH));
  if (!state.loaded) {
    state.loaded = true;
    state.updatedAt = now();
    emit();
  }
  for (let from = BATCH; from < ids.length; from += BATCH) {
    const part = ids.slice(from, from + BATCH);
    await readBatch(part);
    if (reachesHistory(part.flatMap((i) => state.markets.get(i) ?? []), now())) {
      floor = Math.max(floor, part[0]! + 1);
      break;
    }
  }
}

export async function refresh(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    await poll();
    state.error = undefined;
    state.updatedAt = now();
    state.loaded = true;
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  } finally {
    polling = false;
    emit();
  }
  if (again) {
    again = false;
    void refresh();
  }
  // Transaction links fill in behind the board; they never hold it up.
  events.sync().then(() => {
    state.eventsRead = events.liquidityRead;
    emit();
  }, () => undefined);
}

export function start(): void {
  const loop = async () => {
    // A hidden tab stops polling, but it still loads once: a link opened in the background should not wait to be looked at.
    if (document.visibilityState === "visible" || !state.loaded) await refresh();
    timer = setTimeout(loop, POLL_MS);
  };
  if (timer === undefined) void loop();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });
}
