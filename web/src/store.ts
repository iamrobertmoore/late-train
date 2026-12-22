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
  /** The event feed has been read at least once, so an empty list means there is nothing. */
  eventsRead?: boolean;
  /** When the last full read finished, unix seconds. */
  updatedAt?: number;
  error?: string;
  /** The newest markets are in: enough for the board. */
  loaded: boolean;
  /** Every market is in: enough for totals. */
  complete: boolean;
}

type Listener = (s: State) => void;

const events = new EventFeed();
export const state: State = { markets: new Map(), oracle: new Map(), events, loaded: false, complete: false };

const listeners = new Set<Listener>();
let watched: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let polling = false;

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
  if (id !== undefined && !state.oracle.has(id)) void refresh();
}

const now = () => Math.floor(Date.now() / 1000);

/** Markets whose oracle event is worth reading: open ones near or past their close, and the watched one. */
function needsOracle(m: MarketRecord): boolean {
  if (m.id === watched) return true;
  if (m.status !== "Open") return !state.oracle.has(m.id);
  return now() >= m.closesAt - 120;
}

/** Reads these markets, then the oracle's word on those that need it. */
async function readBatch(ids: number[]): Promise<void> {
  const found = await readMarkets(ids);
  for (const m of found) state.markets.set(m.id, m);
  const ask = found.filter(needsOracle);
  const answers = await readOracleEvents(ask.map((m) => m.event));
  answers.forEach((e, i) => e && state.oracle.set(ask[i]!.id, e));
}

async function poll(): Promise<void> {
  const [count, pool, cfg] = await Promise.all([marketCount(), readPool(), state.oracleCfg ?? readOracleConfig()]);
  state.pool = pool;
  state.oracleCfg = cfg;
  // Newest first, with the market on screen, so the board never waits for history.
  const wanted = Array.from({ length: count }, (_, i) => count - 1 - i).filter((i) => {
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
  await readBatch(ids.slice(BATCH));
  state.complete = true;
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
  // Transaction links fill in behind the board; they never hold it up.
  events.sync().then(() => {
    state.eventsRead = true;
    emit();
  }, () => undefined);
}

export function start(): void {
  const loop = async () => {
    if (document.visibilityState === "visible") await refresh();
    timer = setTimeout(loop, POLL_MS);
  };
  if (timer === undefined) void loop();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });
}
